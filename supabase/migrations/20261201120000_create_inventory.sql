-- ============================================================================
-- Inventory (stock for immediate boxes "Специални кутии")
-- Migration: 20261201120000_create_inventory
--
-- Categories, products, variants and an append-only movement ledger.
-- Variant quantity can only change through record_inventory_movement() and can
-- never go below zero. Also creates the public inventory-images bucket.
-- All staff access goes through server routes using the service role.
-- ============================================================================

-- ---------- inventory_categories ----------

CREATE TABLE inventory_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(btrim(name)) >= 1),
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_sized BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE inventory_categories IS 'Stock categories for immediate boxes';
COMMENT ON COLUMN inventory_categories.is_sized IS 'Garment-like category: products need garment_part, variants need size';

CREATE TRIGGER trigger_inventory_categories_updated_at
  BEFORE UPDATE ON inventory_categories FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- ---------- inventory_category_properties ----------

CREATE TABLE inventory_category_properties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES inventory_categories(id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (char_length(btrim(label)) >= 1),
  applies_to TEXT NOT NULL CHECK (applies_to IN ('product', 'variant')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE inventory_category_properties IS 'Staff-defined, display-only properties per category; values live in properties JSONB on products/variants keyed by property id';

CREATE INDEX idx_inventory_category_properties_category ON inventory_category_properties(category_id);

-- ---------- inventory_products ----------

CREATE TABLE inventory_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES inventory_categories(id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) >= 1),
  description TEXT,
  image_url TEXT,
  is_vegan BOOLEAN NOT NULL DEFAULT false,
  garment_part TEXT CHECK (garment_part IN ('top', 'bottom')),
  properties JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(properties) = 'object'),
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE inventory_products IS 'Stock products; each has one or more variants holding the quantity';

CREATE INDEX idx_inventory_products_category ON inventory_products(category_id);

CREATE TRIGGER trigger_inventory_products_updated_at
  BEFORE UPDATE ON inventory_products FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- ---------- inventory_variants ----------

CREATE TABLE inventory_variants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES inventory_products(id) ON DELETE RESTRICT,
  label TEXT NOT NULL DEFAULT '',
  colour_hex TEXT CHECK (colour_hex ~ '^#[0-9A-Fa-f]{6}$'),
  size TEXT,
  image_url TEXT,
  properties JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(properties) = 'object'),
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE inventory_variants IS 'Stock variants (flavour / colour / size). quantity changes only via record_inventory_movement()';
COMMENT ON COLUMN inventory_variants.label IS 'Flavour or colour name; may be empty for single-variant products';
COMMENT ON COLUMN inventory_variants.size IS 'Value from the options set sizes; only for products in sized categories';

CREATE INDEX idx_inventory_variants_product ON inventory_variants(product_id);

CREATE TRIGGER trigger_inventory_variants_updated_at
  BEFORE UPDATE ON inventory_variants FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Quantity guard: quantity may only change inside record_inventory_movement()
CREATE OR REPLACE FUNCTION guard_inventory_variant_quantity()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF COALESCE(current_setting('fitflow.inventory_movement', true), 'off') = 'on' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.quantity <> 0 THEN
      RAISE EXCEPTION 'inventory_variants.quantity can only be changed through record_inventory_movement';
    END IF;
  ELSIF NEW.quantity IS DISTINCT FROM OLD.quantity THEN
    RAISE EXCEPTION 'inventory_variants.quantity can only be changed through record_inventory_movement';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trigger_inventory_variants_quantity_guard
  BEFORE INSERT OR UPDATE ON inventory_variants FOR EACH ROW
  EXECUTE FUNCTION guard_inventory_variant_quantity();

-- ---------- inventory_movements (append-only ledger) ----------

CREATE TABLE inventory_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  variant_id UUID NOT NULL REFERENCES inventory_variants(id) ON DELETE RESTRICT,
  delta INTEGER NOT NULL CHECK (delta <> 0),
  quantity_after INTEGER NOT NULL CHECK (quantity_after >= 0),
  reason TEXT NOT NULL CHECK (reason IN ('restock', 'correction', 'write_off', 'order', 'assignment', 'cancellation')),
  note TEXT,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE inventory_movements IS 'Append-only stock ledger: who changed which variant quantity, why, and for which order';

CREATE INDEX idx_inventory_movements_variant ON inventory_movements(variant_id, created_at DESC);
CREATE INDEX idx_inventory_movements_order ON inventory_movements(order_id);

-- Rejects every UPDATE/DELETE except the ON DELETE SET NULL cascades
-- (an UPDATE that only sets order_id and/or created_by to NULL).
CREATE OR REPLACE FUNCTION prevent_inventory_movement_changes()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (NEW.order_id IS NULL OR NEW.order_id IS NOT DISTINCT FROM OLD.order_id)
     AND (NEW.created_by IS NULL OR NEW.created_by IS NOT DISTINCT FROM OLD.created_by)
     AND (NEW.id, NEW.variant_id, NEW.delta, NEW.quantity_after, NEW.reason, NEW.note, NEW.created_at)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.variant_id, OLD.delta, OLD.quantity_after, OLD.reason, OLD.note, OLD.created_at)
  THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'inventory_movements is append-only';
END;
$$;

CREATE TRIGGER trigger_inventory_movements_append_only
  BEFORE UPDATE OR DELETE ON inventory_movements FOR EACH ROW
  EXECUTE FUNCTION prevent_inventory_movement_changes();

-- ---------- record_inventory_movement ----------
-- The only way to change a variant's quantity. Takes the global inventory advisory
-- lock, locks the variant row, refuses to go below zero and writes the ledger row.
-- Does not commit; the advisory lock is re-entrant, so other functions that already
-- hold it can call this inside their own transaction.

CREATE OR REPLACE FUNCTION record_inventory_movement(
  p_variant_id UUID,
  p_delta INTEGER,
  p_reason TEXT,
  p_note TEXT,
  p_order_id UUID,
  p_actor UUID
) RETURNS inventory_movements
LANGUAGE plpgsql AS $$
DECLARE
  v_quantity INTEGER;
  v_new_qty INTEGER;
  v_row inventory_movements;
BEGIN
  -- Global inventory lock (transaction-level, re-entrant): serialises staff stock
  -- changes with reservation and capacity checks that take the same lock.
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  IF p_delta IS NULL OR p_delta = 0 THEN
    RAISE EXCEPTION 'Inventory movement delta must be a non-zero number';
  END IF;

  SELECT quantity INTO v_quantity
  FROM inventory_variants
  WHERE id = p_variant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inventory variant not found: %', p_variant_id;
  END IF;

  v_new_qty := v_quantity + p_delta;

  IF v_new_qty < 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INSUFFICIENT_STOCK:' || p_variant_id;
  END IF;

  PERFORM set_config('fitflow.inventory_movement', 'on', true);
  UPDATE inventory_variants SET quantity = v_new_qty WHERE id = p_variant_id;
  PERFORM set_config('fitflow.inventory_movement', 'off', true);

  INSERT INTO inventory_movements (variant_id, delta, quantity_after, reason, note, order_id, created_by)
  VALUES (p_variant_id, p_delta, v_new_qty, p_reason, p_note, p_order_id, p_actor)
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

COMMENT ON FUNCTION record_inventory_movement IS 'Only way to change inventory_variants.quantity. Raises INSUFFICIENT_STOCK:<variant id> when the result would be below zero.';

-- Server-side only (service role); not callable through the public API roles
REVOKE ALL ON FUNCTION record_inventory_movement(UUID, INTEGER, TEXT, TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION record_inventory_movement(UUID, INTEGER, TEXT, TEXT, UUID, UUID) TO service_role;

-- ---------- Row level security ----------

ALTER TABLE inventory_categories ENABLE ROW LEVEL SECURITY;
CREATE POLICY inventory_categories_service ON inventory_categories
  FOR ALL USING (auth.role() = 'service_role');

ALTER TABLE inventory_category_properties ENABLE ROW LEVEL SECURITY;
CREATE POLICY inventory_category_properties_service ON inventory_category_properties
  FOR ALL USING (auth.role() = 'service_role');

ALTER TABLE inventory_products ENABLE ROW LEVEL SECURITY;
CREATE POLICY inventory_products_service ON inventory_products
  FOR ALL USING (auth.role() = 'service_role');

ALTER TABLE inventory_variants ENABLE ROW LEVEL SECURITY;
CREATE POLICY inventory_variants_service ON inventory_variants
  FOR ALL USING (auth.role() = 'service_role');

ALTER TABLE inventory_movements ENABLE ROW LEVEL SECURITY;
CREATE POLICY inventory_movements_service ON inventory_movements
  FOR ALL USING (auth.role() = 'service_role');

-- ---------- Storage bucket: inventory-images ----------
-- Uploads go through a server route with the service role, so no staff
-- insert/update/delete policies are needed.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'inventory-images',
  'inventory-images',
  true,
  5242880, -- 5 MB
  ARRAY['image/jpeg', 'image/png', 'image/webp']
);

CREATE POLICY "inventory_images_public_read"
  ON storage.objects FOR SELECT TO anon
  USING (bucket_id = 'inventory-images');

CREATE POLICY "inventory_images_auth_read"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'inventory-images');

CREATE POLICY "inventory_images_service_role"
  ON storage.objects FOR ALL TO service_role
  USING (bucket_id = 'inventory-images')
  WITH CHECK (bucket_id = 'inventory-images');

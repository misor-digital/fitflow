-- ============================================================================
-- Inventory hardening
-- Migration: 20261201120500_harden_inventory
--
-- Follow-up to 20261201120000_create_inventory:
--  1. The database itself enforces "quantity changes only through
--     record_inventory_movement()" and "the ledger is append-only": direct
--     quantity writes, ledger writes and TRUNCATE are revoked from the API roles,
--     and the function runs as its owner (SECURITY DEFINER, fixed search_path).
--  2. Sized / non-sized rules (garment_part, size) are enforced by triggers that
--     lock the category row, so they cannot race with is_sized changes.
--  3. Movements get a monotonic sequence number, so history order does not depend
--     on now() (which is fixed per transaction).
-- ============================================================================

-- ---------- 3. Movement order ----------

ALTER TABLE inventory_movements ADD COLUMN seq BIGINT GENERATED ALWAYS AS IDENTITY;
COMMENT ON COLUMN inventory_movements.seq IS 'Monotonic write order (assigned while the inventory lock is held); use it, not created_at, to order history';

CREATE INDEX idx_inventory_movements_variant_seq ON inventory_movements(variant_id, seq DESC);

-- ---------- 1. record_inventory_movement runs with owner privileges ----------
-- Same behaviour as before. SECURITY DEFINER lets it write the ledger and the
-- variant quantity although API roles no longer can. Other SECURITY DEFINER
-- functions and triggers can call it; the advisory lock is re-entrant.

CREATE OR REPLACE FUNCTION record_inventory_movement(
  p_variant_id UUID,
  p_delta INTEGER,
  p_reason TEXT,
  p_note TEXT,
  p_order_id UUID,
  p_actor UUID
) RETURNS inventory_movements
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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

REVOKE ALL ON FUNCTION record_inventory_movement(UUID, INTEGER, TEXT, TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION record_inventory_movement(UUID, INTEGER, TEXT, TEXT, UUID, UUID) TO service_role;

-- ---------- 1. Table privileges ----------
-- API roles can read (subject to RLS) but not write the ledger, not write
-- variant quantity, and not TRUNCATE. The ON DELETE SET NULL actions on
-- inventory_movements run as the table owner and are unaffected.

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON
  inventory_categories, inventory_category_properties, inventory_products,
  inventory_variants, inventory_movements
FROM anon, authenticated;

REVOKE TRUNCATE ON
  inventory_categories, inventory_category_properties, inventory_products
FROM service_role;

-- Ledger: only record_inventory_movement() writes it
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON inventory_movements FROM service_role;

-- Variants: every column except quantity
REVOKE INSERT, UPDATE, TRUNCATE ON inventory_variants FROM service_role;
GRANT INSERT (id, product_id, label, colour_hex, size, image_url, properties, is_active, sort_order, created_at, updated_at),
      UPDATE (id, product_id, label, colour_hex, size, image_url, properties, is_active, sort_order, created_at, updated_at)
ON inventory_variants TO service_role;

-- ---------- 2. Sized / non-sized rules, race-free ----------
-- Triggers lock the category row (FOR SHARE) while checking; the category's
-- is_sized UPDATE takes a conflicting row lock first, so the two never interleave.

CREATE OR REPLACE FUNCTION check_inventory_product_category()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sized BOOLEAN;
BEGIN
  SELECT is_sized INTO v_sized
  FROM inventory_categories
  WHERE id = NEW.category_id
  FOR SHARE;

  IF NOT FOUND THEN
    RETURN NEW; -- the foreign key reports the missing category
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.category_id IS DISTINCT FROM OLD.category_id
     AND EXISTS (SELECT 1 FROM inventory_variants WHERE product_id = NEW.id) THEN
    RAISE EXCEPTION 'PRODUCT_HAS_VARIANTS';
  END IF;

  IF v_sized AND NEW.garment_part IS NULL THEN
    RAISE EXCEPTION 'GARMENT_PART_REQUIRED';
  END IF;
  IF NOT v_sized AND NEW.garment_part IS NOT NULL THEN
    RAISE EXCEPTION 'GARMENT_PART_NOT_ALLOWED';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trigger_inventory_products_category_check
  BEFORE INSERT OR UPDATE OF category_id, garment_part ON inventory_products FOR EACH ROW
  EXECUTE FUNCTION check_inventory_product_category();

CREATE OR REPLACE FUNCTION check_inventory_variant_size()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sized BOOLEAN;
BEGIN
  -- Lock the product too: its category cannot change while a variant is written
  SELECT c.is_sized INTO v_sized
  FROM inventory_products p
  JOIN inventory_categories c ON c.id = p.category_id
  WHERE p.id = NEW.product_id
  FOR SHARE OF p, c;

  IF NOT FOUND THEN
    RETURN NEW; -- the foreign key reports the missing product
  END IF;

  IF v_sized AND (NEW.size IS NULL OR btrim(NEW.size) = '') THEN
    RAISE EXCEPTION 'SIZE_REQUIRED';
  END IF;
  IF NOT v_sized AND NEW.size IS NOT NULL THEN
    RAISE EXCEPTION 'SIZE_NOT_ALLOWED';
  END IF;

  RETURN NEW;
END;
$$;

-- Not fired by quantity updates, so stock movements take no extra locks
CREATE TRIGGER trigger_inventory_variants_size_check
  BEFORE INSERT OR UPDATE OF product_id, size ON inventory_variants FOR EACH ROW
  EXECUTE FUNCTION check_inventory_variant_size();

CREATE OR REPLACE FUNCTION check_inventory_category_sized_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- The UPDATE already holds the category row lock, so no product can be added meanwhile
  IF NEW.is_sized IS DISTINCT FROM OLD.is_sized
     AND EXISTS (SELECT 1 FROM inventory_products WHERE category_id = OLD.id) THEN
    RAISE EXCEPTION 'CATEGORY_HAS_PRODUCTS';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trigger_inventory_categories_sized_check
  BEFORE UPDATE OF is_sized ON inventory_categories FOR EACH ROW
  EXECUTE FUNCTION check_inventory_category_sized_change();

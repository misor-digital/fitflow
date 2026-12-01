-- ============================================================================
-- Inventory privileges and immutability
-- Migration: 20261201121000_inventory_privileges
--
-- Follow-up to 20261201120500_harden_inventory:
--  1. Application roles get exactly the table privileges the app uses. Supabase's
--     default privileges grant everything (including TRIGGER, REFERENCES and
--     TRUNCATE) on new objects, so those are revoked explicitly here for the
--     inventory objects only; default privileges are not changed.
--  2. The movements identity sequence is not reachable by application roles, and
--     the append-only trigger also protects `seq`.
--  3. A product's category and a variant's product cannot change, so the
--     sized / non-sized checks always run against the row's final parent.
--  4. The trigger functions cannot be executed directly by application roles
--     (installed triggers do not need EXECUTE at fire time).
-- Later tables that reference inventory tables are created by migrations running
-- as the table owner (postgres), so application roles do not need REFERENCES.
-- ============================================================================

-- ---------- 2. Append-only trigger also protects seq ----------

CREATE OR REPLACE FUNCTION prevent_inventory_movement_changes()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  -- Only the ON DELETE SET NULL actions are allowed: an UPDATE that sets
  -- order_id and/or created_by to NULL and changes nothing else.
  IF TG_OP = 'UPDATE'
     AND (NEW.order_id IS NULL OR NEW.order_id IS NOT DISTINCT FROM OLD.order_id)
     AND (NEW.created_by IS NULL OR NEW.created_by IS NOT DISTINCT FROM OLD.created_by)
     AND (NEW.id, NEW.seq, NEW.variant_id, NEW.delta, NEW.quantity_after, NEW.reason, NEW.note, NEW.created_at)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.seq, OLD.variant_id, OLD.delta, OLD.quantity_after, OLD.reason, OLD.note, OLD.created_at)
  THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'inventory_movements is append-only';
END;
$$;

-- ---------- 3. Immutable parents ----------

CREATE OR REPLACE FUNCTION check_inventory_product_category()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sized BOOLEAN;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.category_id IS DISTINCT FROM OLD.category_id THEN
    RAISE EXCEPTION 'PRODUCT_CATEGORY_IMMUTABLE';
  END IF;

  SELECT is_sized INTO v_sized
  FROM inventory_categories
  WHERE id = NEW.category_id
  FOR SHARE;

  IF NOT FOUND THEN
    RETURN NEW; -- the foreign key reports the missing category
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

CREATE OR REPLACE FUNCTION check_inventory_variant_size()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sized BOOLEAN;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.product_id IS DISTINCT FROM OLD.product_id THEN
    RAISE EXCEPTION 'VARIANT_PRODUCT_IMMUTABLE';
  END IF;

  -- The product's category cannot change, so this join is stable; the share
  -- locks keep the category's is_sized from changing while the variant is written.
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

-- ---------- 1. Table privileges (inventory tables only) ----------

REVOKE ALL ON
  inventory_categories, inventory_category_properties, inventory_products,
  inventory_variants, inventory_movements
FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON
  inventory_categories, inventory_category_properties, inventory_products,
  inventory_variants, inventory_movements
TO service_role;

GRANT INSERT, UPDATE, DELETE ON
  inventory_categories, inventory_category_properties, inventory_products
TO service_role;

-- Variants: every column except quantity (quantity only changes through
-- record_inventory_movement). No DELETE: variants with history cannot be deleted
-- anyway, and nothing in the app deletes them.
GRANT INSERT (id, product_id, label, colour_hex, size, image_url, properties, is_active, sort_order, created_at, updated_at),
      UPDATE (id, product_id, label, colour_hex, size, image_url, properties, is_active, sort_order, created_at, updated_at)
ON inventory_variants TO service_role;

-- Movements: read only; rows are written by record_inventory_movement() alone.

-- ---------- 2. Identity sequence ----------

DO $$
DECLARE
  v_sequence TEXT := pg_get_serial_sequence('public.inventory_movements', 'seq');
BEGIN
  EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM PUBLIC, anon, authenticated, service_role', v_sequence);
END;
$$;

-- ---------- 4. Trigger functions are not callable by application roles ----------

REVOKE ALL ON FUNCTION guard_inventory_variant_quantity() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION prevent_inventory_movement_changes() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION check_inventory_product_category() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION check_inventory_variant_size() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION check_inventory_category_sized_change() FROM PUBLIC, anon, authenticated, service_role;

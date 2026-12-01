-- ============================================================================
-- Editions: return the committed state from the mutation functions
-- Migration: 20261201132000_editions_return_revision
--
-- save_edition and set_edition_active now return the edition (with slots and
-- product ids, the same shape as one element of get_editions_full) read INSIDE
-- the transaction that still holds the edition row lock. The caller therefore
-- gets the state and revision that its own write produced, never another
-- writer's revision paired with its own data.
--
-- The return types change (UUID / VOID -> JSONB), so the functions are dropped
-- and recreated, with the same arguments and grants.
-- ============================================================================

DROP FUNCTION IF EXISTS save_edition(UUID, JSONB, JSONB, UUID[], TIMESTAMPTZ);
DROP FUNCTION IF EXISTS set_edition_active(UUID, BOOLEAN, TIMESTAMPTZ);

-- ---------- save_edition ----------
-- Creates (p_id NULL) or updates an edition in one transaction.
-- Create: p_fields holds every field. Update: p_fields holds only the fields to
-- change; p_slots / p_product_ids are NULL to keep the stored ones, otherwise
-- they replace them. p_expected_updated_at, when given, must equal the edition's
-- current updated_at, otherwise STALE_EDITION is raised.
-- Returns the saved edition as JSON (see get_editions_full).

CREATE OR REPLACE FUNCTION save_edition(
  p_id UUID,
  p_fields JSONB,
  p_slots JSONB,
  p_product_ids UUID[],
  p_expected_updated_at TIMESTAMPTZ DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id UUID;
  v_current TIMESTAMPTZ;
  v_tiers TEXT[];
  v_replace_slots BOOLEAN := p_slots IS NOT NULL AND jsonb_typeof(p_slots) = 'array';
  v_result JSONB;
BEGIN
  IF p_id IS NULL THEN
    INSERT INTO editions (slug, name, intro, is_active, modes, tiers, delivery_working_days, preset, sort_order)
    VALUES (
      p_fields->>'slug',
      p_fields->>'name',
      p_fields->>'intro',
      COALESCE((p_fields->>'is_active')::boolean, false),
      ARRAY(SELECT jsonb_array_elements_text(p_fields->'modes')),
      ARRAY(SELECT jsonb_array_elements_text(p_fields->'tiers')),
      COALESCE((p_fields->>'delivery_working_days')::integer, 3),
      COALESCE(p_fields->>'preset', 'default'),
      COALESCE((p_fields->>'sort_order')::integer, 0)
    )
    RETURNING id INTO v_id;
  ELSE
    SELECT updated_at INTO v_current FROM editions WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'EDITION_NOT_FOUND';
    END IF;
    IF p_expected_updated_at IS NOT NULL AND v_current <> p_expected_updated_at THEN
      RAISE EXCEPTION 'STALE_EDITION';
    END IF;

    -- Fields that were not sent keep the value read under the lock above
    UPDATE editions SET
      slug = CASE WHEN p_fields ? 'slug' THEN p_fields->>'slug' ELSE slug END,
      name = CASE WHEN p_fields ? 'name' THEN p_fields->>'name' ELSE name END,
      intro = CASE WHEN p_fields ? 'intro' THEN p_fields->>'intro' ELSE intro END,
      is_active = CASE WHEN p_fields ? 'is_active' THEN (p_fields->>'is_active')::boolean ELSE is_active END,
      modes = CASE WHEN p_fields ? 'modes'
                   THEN ARRAY(SELECT jsonb_array_elements_text(p_fields->'modes')) ELSE modes END,
      tiers = CASE WHEN p_fields ? 'tiers'
                   THEN ARRAY(SELECT jsonb_array_elements_text(p_fields->'tiers')) ELSE tiers END,
      delivery_working_days = CASE WHEN p_fields ? 'delivery_working_days'
                   THEN (p_fields->>'delivery_working_days')::integer ELSE delivery_working_days END,
      preset = CASE WHEN p_fields ? 'preset' THEN p_fields->>'preset' ELSE preset END,
      sort_order = CASE WHEN p_fields ? 'sort_order'
                   THEN (p_fields->>'sort_order')::integer ELSE sort_order END
    WHERE id = p_id
    RETURNING id, tiers INTO v_id, v_tiers;

    IF v_replace_slots THEN
      DELETE FROM edition_slots WHERE edition_id = v_id;
    ELSE
      -- Kept slots of a tier that was just switched off go with it
      DELETE FROM edition_slots WHERE edition_id = v_id AND NOT (tier = ANY (v_tiers));
    END IF;

    IF p_product_ids IS NOT NULL THEN
      DELETE FROM edition_products WHERE edition_id = v_id;
    END IF;
  END IF;

  IF v_replace_slots THEN
    INSERT INTO edition_slots (edition_id, tier, category_id, quantity, sort_order)
    SELECT v_id, s.tier, s.category_id, s.quantity, COALESCE(s.sort_order, 0)
    FROM jsonb_to_recordset(p_slots)
      AS s(tier TEXT, category_id UUID, quantity INTEGER, sort_order INTEGER);
  END IF;

  IF p_product_ids IS NOT NULL AND cardinality(p_product_ids) > 0 THEN
    INSERT INTO edition_products (edition_id, product_id)
    SELECT DISTINCT v_id, pid FROM unnest(p_product_ids) AS pid;
  END IF;

  PERFORM check_edition_structure(v_id);

  -- Read back while the row lock is still held: this is exactly what was committed
  SELECT get_editions_full(v_id, NULL) -> 0 INTO v_result;
  RETURN v_result;
END;
$$;

COMMENT ON FUNCTION save_edition IS 'Creates or updates an edition with its slots and product limit list in one transaction; locks the edition row, rejects stale saves (STALE_EDITION), enforces the structure rules and returns the saved edition (JSON, as one element of get_editions_full) read under the lock';

REVOKE ALL ON FUNCTION save_edition(UUID, JSONB, JSONB, UUID[], TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION save_edition(UUID, JSONB, JSONB, UUID[], TIMESTAMPTZ) TO service_role;

-- ---------- set_edition_active ----------
-- Returns the edition (as save_edition does) read under the row lock.

CREATE OR REPLACE FUNCTION set_edition_active(
  p_id UUID,
  p_active BOOLEAN,
  p_expected_updated_at TIMESTAMPTZ DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_current TIMESTAMPTZ;
  v_result JSONB;
BEGIN
  SELECT updated_at INTO v_current FROM editions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'EDITION_NOT_FOUND';
  END IF;
  IF p_expected_updated_at IS NOT NULL AND v_current <> p_expected_updated_at THEN
    RAISE EXCEPTION 'STALE_EDITION';
  END IF;

  IF p_active THEN
    PERFORM check_edition_structure(p_id);
  END IF;

  UPDATE editions SET is_active = p_active WHERE id = p_id;

  SELECT get_editions_full(p_id, NULL) -> 0 INTO v_result;
  RETURN v_result;
END;
$$;

COMMENT ON FUNCTION set_edition_active IS 'Switches an edition on or off under the edition row lock; switching on needs a valid structure; returns the edition (JSON) read under the lock';

REVOKE ALL ON FUNCTION set_edition_active(UUID, BOOLEAN, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION set_edition_active(UUID, BOOLEAN, TIMESTAMPTZ) TO service_role;

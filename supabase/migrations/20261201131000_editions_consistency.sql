-- ============================================================================
-- Editions: consistency
-- Migration: 20261201131000_editions_consistency
--
-- 1. save_edition: locks the edition row, rejects a save based on an outdated
--    copy (STALE_EDITION), merges partial updates inside the transaction and
--    enforces the structure rules (every enabled tier has a slot, slots only for
--    enabled tiers, limit products inside the slot categories).
-- 2. set_edition_active: the same lock, stale check and structure rules for
--    switching an edition on or off.
-- 3. get_editions_full: reads editions with slots (category name, sized flag,
--    category active flag) and product ids in ONE statement, so a read never
--    mixes two saves.
--
-- Whether a slot's category is still active is deliberately not enforced here:
-- a category can be switched off in the inventory admin at any later time, so
-- the storefront must treat a tier with an inactive slot category as unavailable.
-- ============================================================================

DROP FUNCTION IF EXISTS save_edition(UUID, JSONB, JSONB, UUID[]);

-- ---------- check_edition_structure ----------
-- Raises when the edition's stored structure breaks a rule. Called inside the
-- transaction that already holds the edition row lock.

CREATE OR REPLACE FUNCTION check_edition_structure(p_edition_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tiers TEXT[];
  v_tier TEXT;
BEGIN
  SELECT tiers INTO v_tiers FROM editions WHERE id = p_edition_id;

  IF EXISTS (
    SELECT 1 FROM edition_slots WHERE edition_id = p_edition_id AND NOT (tier = ANY (v_tiers))
  ) THEN
    RAISE EXCEPTION 'SLOT_TIER_NOT_ENABLED';
  END IF;

  FOREACH v_tier IN ARRAY v_tiers LOOP
    IF NOT EXISTS (SELECT 1 FROM edition_slots WHERE edition_id = p_edition_id AND tier = v_tier) THEN
      RAISE EXCEPTION 'TIER_WITHOUT_SLOTS:%', v_tier;
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1
    FROM edition_products ep
    JOIN inventory_products p ON p.id = ep.product_id
    WHERE ep.edition_id = p_edition_id
      AND p.category_id NOT IN (SELECT category_id FROM edition_slots WHERE edition_id = p_edition_id)
  ) THEN
    RAISE EXCEPTION 'PRODUCT_NOT_IN_SLOT_CATEGORIES';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION check_edition_structure(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION check_edition_structure(UUID) TO service_role;

-- ---------- save_edition ----------
-- Creates (p_id NULL) or updates an edition in one transaction.
-- Create: p_fields holds every field. Update: p_fields holds only the fields to
-- change; p_slots / p_product_ids are NULL to keep the stored ones, otherwise
-- they replace them. p_expected_updated_at, when given, must equal the edition's
-- current updated_at, otherwise STALE_EDITION is raised.

CREATE OR REPLACE FUNCTION save_edition(
  p_id UUID,
  p_fields JSONB,
  p_slots JSONB,
  p_product_ids UUID[],
  p_expected_updated_at TIMESTAMPTZ DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id UUID;
  v_current TIMESTAMPTZ;
  v_tiers TEXT[];
  v_replace_slots BOOLEAN := p_slots IS NOT NULL AND jsonb_typeof(p_slots) = 'array';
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

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION save_edition IS 'Creates or updates an edition with its slots and product limit list in one transaction; locks the edition row, rejects stale saves (STALE_EDITION) and enforces the structure rules';

REVOKE ALL ON FUNCTION save_edition(UUID, JSONB, JSONB, UUID[], TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION save_edition(UUID, JSONB, JSONB, UUID[], TIMESTAMPTZ) TO service_role;

-- ---------- set_edition_active ----------

CREATE OR REPLACE FUNCTION set_edition_active(
  p_id UUID,
  p_active BOOLEAN,
  p_expected_updated_at TIMESTAMPTZ DEFAULT NULL
) RETURNS VOID
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_current TIMESTAMPTZ;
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
END;
$$;

COMMENT ON FUNCTION set_edition_active IS 'Switches an edition on or off under the edition row lock; switching on needs a valid structure';

REVOKE ALL ON FUNCTION set_edition_active(UUID, BOOLEAN, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION set_edition_active(UUID, BOOLEAN, TIMESTAMPTZ) TO service_role;

-- ---------- get_editions_full ----------
-- One statement, one snapshot: editions with their slots and product ids.
-- Filter by id or by slug; with neither, returns every edition. Result is a
-- JSON array ordered by sort_order, name, id. Slots are ordered by tier
-- (standard first), sort_order, id; product ids by id.

CREATE OR REPLACE FUNCTION get_editions_full(p_id UUID DEFAULT NULL, p_slug TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    jsonb_agg(
      to_jsonb(e) || jsonb_build_object(
        'slots', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', s.id,
              'edition_id', s.edition_id,
              'tier', s.tier,
              'category_id', s.category_id,
              'quantity', s.quantity,
              'sort_order', s.sort_order,
              'category_name', c.name,
              'is_sized', c.is_sized,
              'category_is_active', c.is_active
            )
            ORDER BY CASE s.tier WHEN 'standard' THEN 0 ELSE 1 END, s.sort_order, s.id
          )
          FROM edition_slots s
          JOIN inventory_categories c ON c.id = s.category_id
          WHERE s.edition_id = e.id
        ), '[]'::jsonb),
        'product_ids', COALESCE((
          SELECT jsonb_agg(ep.product_id ORDER BY ep.product_id)
          FROM edition_products ep
          WHERE ep.edition_id = e.id
        ), '[]'::jsonb)
      )
      ORDER BY e.sort_order, e.name, e.id
    ),
    '[]'::jsonb
  )
  FROM editions e
  WHERE (p_id IS NULL OR e.id = p_id)
    AND (p_slug IS NULL OR e.slug = p_slug);
$$;

COMMENT ON FUNCTION get_editions_full IS 'Editions with slots (category name, is_sized, category_is_active) and product ids read in one statement; filter by id or slug, none = all';

REVOKE ALL ON FUNCTION get_editions_full(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION get_editions_full(UUID, TEXT) TO service_role;

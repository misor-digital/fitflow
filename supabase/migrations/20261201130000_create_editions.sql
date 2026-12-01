-- ============================================================================
-- Editions ("Специални кутии")
-- Migration: 20261201130000_create_editions
--
-- An edition is the data behind one special box page: slug, name, intro,
-- on/off switch, modes, tiers, slot structure per tier (category + count),
-- delivery promise in working days, an optional product limit list, a style
-- preset name and a display order.
-- All staff access goes through server routes using the service role.
-- ============================================================================

-- ---------- editions ----------

CREATE TABLE editions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name TEXT NOT NULL CHECK (char_length(btrim(name)) >= 1),
  intro TEXT,
  is_active BOOLEAN NOT NULL DEFAULT false,
  modes TEXT[] NOT NULL CHECK (cardinality(modes) >= 1 AND modes <@ ARRAY['self_pick', 'staff_pick']),
  tiers TEXT[] NOT NULL CHECK (cardinality(tiers) >= 1 AND tiers <@ ARRAY['standard', 'premium']),
  delivery_working_days INTEGER NOT NULL DEFAULT 3 CHECK (delivery_working_days BETWEEN 1 AND 15),
  preset TEXT NOT NULL DEFAULT 'default',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE editions IS 'Special boxes ("Специални кутии"): one row per box page, shipped on its own (not with a monthly cycle)';
COMMENT ON COLUMN editions.modes IS 'Ways to order: self_pick (Избери сам) and/or staff_pick (Остави избора на нас)';
COMMENT ON COLUMN editions.tiers IS 'Box tiers offered: standard and/or premium (prices come from onetime-standard / onetime-premium)';
COMMENT ON COLUMN editions.delivery_working_days IS 'Arrival deadline in Bulgarian working days after the order date';
COMMENT ON COLUMN editions.preset IS 'Style preset name; validated in code against the preset registry, not here';

CREATE TRIGGER trigger_editions_updated_at
  BEFORE UPDATE ON editions FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- ---------- edition_slots ----------

CREATE TABLE edition_slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id UUID NOT NULL REFERENCES editions(id) ON DELETE CASCADE,
  tier TEXT NOT NULL CHECK (tier IN ('standard', 'premium')),
  category_id UUID NOT NULL REFERENCES inventory_categories(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (edition_id, tier, category_id)
);
COMMENT ON TABLE edition_slots IS 'Box structure per tier: how many items from which category, e.g. 4 x snacks';

CREATE INDEX idx_edition_slots_category ON edition_slots(category_id);

-- ---------- edition_products ----------

CREATE TABLE edition_products (
  edition_id UUID NOT NULL REFERENCES editions(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES inventory_products(id) ON DELETE CASCADE,
  PRIMARY KEY (edition_id, product_id)
);
COMMENT ON TABLE edition_products IS 'Optional limit list: when an edition has rows here only these products can go in the box; none = every active product in the slot categories';

CREATE INDEX idx_edition_products_product ON edition_products(product_id);

-- ---------- Row level security ----------

ALTER TABLE editions ENABLE ROW LEVEL SECURITY;
CREATE POLICY editions_service ON editions
  FOR ALL USING (auth.role() = 'service_role');

ALTER TABLE edition_slots ENABLE ROW LEVEL SECURITY;
CREATE POLICY edition_slots_service ON edition_slots
  FOR ALL USING (auth.role() = 'service_role');

ALTER TABLE edition_products ENABLE ROW LEVEL SECURITY;
CREATE POLICY edition_products_service ON edition_products
  FOR ALL USING (auth.role() = 'service_role');

-- ---------- save_edition ----------
-- Creates (p_id NULL) or updates an edition and replaces its slots and product
-- list in one transaction, so a failed save never leaves a half-written edition.
-- p_fields holds slug, name, intro, is_active, modes, tiers, delivery_working_days,
-- preset and sort_order; p_slots is an array of { tier, category_id, quantity, sort_order }.
-- The application validates first and gives friendly messages; the checks here
-- (and the table constraints) are the real guarantee.

CREATE OR REPLACE FUNCTION save_edition(
  p_id UUID,
  p_fields JSONB,
  p_slots JSONB,
  p_product_ids UUID[]
) RETURNS UUID
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id UUID;
  v_modes TEXT[];
  v_tiers TEXT[];
BEGIN
  v_modes := ARRAY(SELECT jsonb_array_elements_text(p_fields->'modes'));
  v_tiers := ARRAY(SELECT jsonb_array_elements_text(p_fields->'tiers'));

  IF p_id IS NULL THEN
    INSERT INTO editions (slug, name, intro, is_active, modes, tiers, delivery_working_days, preset, sort_order)
    VALUES (
      p_fields->>'slug',
      p_fields->>'name',
      p_fields->>'intro',
      COALESCE((p_fields->>'is_active')::boolean, false),
      v_modes,
      v_tiers,
      COALESCE((p_fields->>'delivery_working_days')::integer, 3),
      COALESCE(p_fields->>'preset', 'default'),
      COALESCE((p_fields->>'sort_order')::integer, 0)
    )
    RETURNING id INTO v_id;
  ELSE
    UPDATE editions SET
      slug = p_fields->>'slug',
      name = p_fields->>'name',
      intro = p_fields->>'intro',
      is_active = COALESCE((p_fields->>'is_active')::boolean, false),
      modes = v_modes,
      tiers = v_tiers,
      delivery_working_days = COALESCE((p_fields->>'delivery_working_days')::integer, 3),
      preset = COALESCE(p_fields->>'preset', 'default'),
      sort_order = COALESCE((p_fields->>'sort_order')::integer, 0)
    WHERE id = p_id
    RETURNING id INTO v_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'EDITION_NOT_FOUND';
    END IF;

    DELETE FROM edition_slots WHERE edition_id = v_id;
    DELETE FROM edition_products WHERE edition_id = v_id;
  END IF;

  INSERT INTO edition_slots (edition_id, tier, category_id, quantity, sort_order)
  SELECT v_id, s.tier, s.category_id, s.quantity, COALESCE(s.sort_order, 0)
  FROM jsonb_to_recordset(COALESCE(p_slots, '[]'::jsonb))
    AS s(tier TEXT, category_id UUID, quantity INTEGER, sort_order INTEGER);

  IF EXISTS (SELECT 1 FROM edition_slots WHERE edition_id = v_id AND NOT (tier = ANY (v_tiers))) THEN
    RAISE EXCEPTION 'SLOT_TIER_NOT_ENABLED';
  END IF;

  IF p_product_ids IS NOT NULL AND cardinality(p_product_ids) > 0 THEN
    INSERT INTO edition_products (edition_id, product_id)
    SELECT DISTINCT v_id, pid FROM unnest(p_product_ids) AS pid;

    IF EXISTS (
      SELECT 1
      FROM edition_products ep
      JOIN inventory_products p ON p.id = ep.product_id
      WHERE ep.edition_id = v_id
        AND p.category_id NOT IN (SELECT category_id FROM edition_slots WHERE edition_id = v_id)
    ) THEN
      RAISE EXCEPTION 'PRODUCT_NOT_IN_SLOT_CATEGORIES';
    END IF;
  END IF;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION save_edition IS 'Creates or updates an edition together with its slots and product limit list in one transaction';

REVOKE ALL ON FUNCTION save_edition(UUID, JSONB, JSONB, UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION save_edition(UUID, JSONB, JSONB, UUID[]) TO service_role;

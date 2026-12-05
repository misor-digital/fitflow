-- ============================================================================
-- Edition messages ("Съобщения към клиента")
-- Migration: 20261205130000_create_edition_messages
--
-- Notices staff attach to a special box, each shown only for chosen tiers and
-- ways of ordering, in the places staff tick: the edition page, the checkout
-- and/or the order confirmation email. Example: "Възможна замяна на размер до
-- 05.01.2027." for the premium box.
--
-- Messages are saved by their own function. It locks the edition row (so a save
-- cannot interleave with an edition save) but does NOT update it: editions.updated_at
-- stays as it is, so customers in the middle of a checkout are not refused with
-- EDITION_CHANGED because a notice was edited. Concurrent message saves: the last wins.
-- All access goes through server routes using the service role.
-- ============================================================================

-- ---------- edition_messages ----------

CREATE TABLE edition_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id UUID NOT NULL REFERENCES editions(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 1000),
  tiers TEXT[] NOT NULL CHECK (cardinality(tiers) >= 1 AND tiers <@ ARRAY['standard', 'premium']),
  modes TEXT[] NOT NULL CHECK (cardinality(modes) >= 1 AND modes <@ ARRAY['self_pick', 'staff_pick']),
  show_on_page BOOLEAN NOT NULL DEFAULT false,
  show_in_checkout BOOLEAN NOT NULL DEFAULT false,
  show_in_email BOOLEAN NOT NULL DEFAULT false,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (show_on_page OR show_in_checkout OR show_in_email)
);
COMMENT ON TABLE edition_messages IS 'Customer notices of a special box, each for chosen tiers and ways of ordering, shown on the edition page, at checkout and/or in the confirmation email';

CREATE INDEX idx_edition_messages_edition ON edition_messages(edition_id, sort_order);

ALTER TABLE edition_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY edition_messages_service ON edition_messages
  FOR ALL USING (auth.role() = 'service_role');

-- ---------- save_edition_messages ----------
-- Replaces every message of an edition (sort_order = position in p_messages, an
-- array of { body, tiers, modes, show_on_page, show_in_checkout, show_in_email }).
-- Raises EDITION_NOT_FOUND or TOO_MANY_MESSAGES (more than 10). Returns the saved
-- messages as a JSON array in order. Never updates the edition row.

CREATE OR REPLACE FUNCTION save_edition_messages(p_edition_id UUID, p_messages JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_result JSONB;
BEGIN
  PERFORM 1 FROM editions WHERE id = p_edition_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'EDITION_NOT_FOUND';
  END IF;

  IF p_messages IS NULL OR jsonb_typeof(p_messages) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_MESSAGES';
  END IF;
  IF jsonb_array_length(p_messages) > 10 THEN
    RAISE EXCEPTION 'TOO_MANY_MESSAGES';
  END IF;

  DELETE FROM edition_messages WHERE edition_id = p_edition_id;

  INSERT INTO edition_messages (
    edition_id, body, tiers, modes, show_on_page, show_in_checkout, show_in_email, sort_order
  )
  SELECT
    p_edition_id,
    btrim(m.value->>'body'),
    ARRAY(SELECT jsonb_array_elements_text(m.value->'tiers')),
    ARRAY(SELECT jsonb_array_elements_text(m.value->'modes')),
    COALESCE((m.value->>'show_on_page')::boolean, false),
    COALESCE((m.value->>'show_in_checkout')::boolean, false),
    COALESCE((m.value->>'show_in_email')::boolean, false),
    (m.ordinality - 1)::integer
  FROM jsonb_array_elements(p_messages) WITH ORDINALITY AS m(value, ordinality);

  SELECT COALESCE(jsonb_agg(to_jsonb(em) ORDER BY em.sort_order, em.id), '[]'::jsonb)
  INTO v_result
  FROM edition_messages em
  WHERE em.edition_id = p_edition_id;
  RETURN v_result;
END;
$$;

COMMENT ON FUNCTION save_edition_messages IS 'Replaces the customer messages of an edition under the edition row lock without changing the edition (updated_at stays); raises EDITION_NOT_FOUND or TOO_MANY_MESSAGES; returns the saved messages (JSON array)';

REVOKE ALL ON FUNCTION save_edition_messages(UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION save_edition_messages(UUID, JSONB) TO service_role;

-- ---------- get_editions_full ----------
-- Same as before, plus `messages` per edition (ordered by sort_order, id).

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
        ), '[]'::jsonb),
        'messages', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', m.id,
              'body', m.body,
              'tiers', m.tiers,
              'modes', m.modes,
              'show_on_page', m.show_on_page,
              'show_in_checkout', m.show_in_checkout,
              'show_in_email', m.show_in_email
            )
            ORDER BY m.sort_order, m.id
          )
          FROM edition_messages m
          WHERE m.edition_id = e.id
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

COMMENT ON FUNCTION get_editions_full IS 'Editions with slots (category name, is_sized, category_is_active), product ids and customer messages read in one statement; filter by id or slug, none = all';

REVOKE ALL ON FUNCTION get_editions_full(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION get_editions_full(UUID, TEXT) TO service_role;

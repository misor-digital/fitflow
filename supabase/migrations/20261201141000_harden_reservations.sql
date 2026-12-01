-- ============================================================================
-- Harden reservations
-- Migration: 20261201141000_harden_reservations
--
-- Follow-up to 20261201140000_create_inventory_reservations:
--  1. reserve_inventory re-checks, inside the transaction and under the inventory
--     lock, everything the application validated in separate reads: the edition
--     is still the revision that was validated (EDITION_CHANGED otherwise) and
--     every item's variant, product and category are still active, in the slot
--     categories and product limit that were passed, and (sized categories) in
--     the customer's size. Anything that no longer holds is reported like a
--     sold-out item (SOLD_OUT:<variant ids>), and nothing is written.
--     The signature changes (new p_expected_edition_updated_at), so the old
--     function is dropped.
--  2. The reservation tables lose Supabase's default table grants (which RLS does
--     not cover; for example TRUNCATE would erase every hold). The service role
--     keeps SELECT, plus UPDATE of status and expires_at. Rows are written only by
--     the reservation functions, which are now SECURITY DEFINER (pinned search_path,
--     EXECUTE for service_role only), like record_inventory_movement.
--  3. check_edition_structure: an edition that offers self_pick cannot have a tier
--     of more than 30 units, because a reservation holds at most 30 items.
-- ============================================================================

-- ---------- 2. Privileges ----------

REVOKE ALL ON inventory_reservations, inventory_reservation_items
FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON inventory_reservations, inventory_reservation_items TO service_role;
GRANT UPDATE (status, expires_at) ON inventory_reservations TO service_role;

-- ---------- 1. reserve_inventory ----------

DROP FUNCTION IF EXISTS reserve_inventory(TEXT, UUID, TEXT, TEXT, TEXT, JSONB, UUID[], JSONB, INTEGER);

CREATE OR REPLACE FUNCTION reserve_inventory(
  p_token TEXT,
  p_edition_id UUID,
  p_tier TEXT,
  p_size_upper TEXT,
  p_size_lower TEXT,
  p_edition_slots JSONB,
  p_edition_product_ids UUID[],
  p_items JSONB,
  p_expected_edition_updated_at TIMESTAMPTZ,
  p_ttl_minutes INTEGER DEFAULT 15
) RETURNS inventory_reservations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_active BOOLEAN;
  v_updated_at TIMESTAMPTZ;
  v_sold_out TEXT;
  v_row inventory_reservations;
BEGIN
  -- Global inventory lock first (transaction-level, re-entrant), before any row lock
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  IF p_token IS NULL OR btrim(p_token) = '' THEN
    RAISE EXCEPTION 'INVALID_TOKEN';
  END IF;
  IF p_ttl_minutes IS NULL OR p_ttl_minutes < 1 OR p_ttl_minutes > 1440 THEN
    RAISE EXCEPTION 'INVALID_TTL';
  END IF;
  IF p_edition_slots IS NULL OR jsonb_typeof(p_edition_slots) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_SLOTS';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0
     OR EXISTS (
       SELECT 1
       FROM jsonb_array_elements(p_items) AS e
       WHERE jsonb_typeof(e) <> 'object'
          OR COALESCE(e->>'variant_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          OR COALESCE(e->>'quantity', '') !~ '^[1-9][0-9]{0,5}$'
     )
  THEN
    RAISE EXCEPTION 'INVALID_ITEMS';
  END IF;

  -- The edition's switch and revision, under a share lock, so a concurrent save
  -- or switch-off is either seen here or waits for this reservation to commit
  SELECT is_active, updated_at INTO v_active, v_updated_at
  FROM editions WHERE id = p_edition_id FOR SHARE;
  IF NOT FOUND OR NOT v_active THEN
    RAISE EXCEPTION 'EDITION_INACTIVE';
  END IF;
  IF p_expected_edition_updated_at IS NULL OR v_updated_at <> p_expected_edition_updated_at THEN
    RAISE EXCEPTION 'EDITION_CHANGED';
  END IF;

  -- Keep the items' variants, products and categories from being switched off
  -- while this reservation is decided (parents first, in a fixed order)
  PERFORM 1
  FROM inventory_variants v
  JOIN inventory_products p ON p.id = v.product_id
  JOIN inventory_categories c ON c.id = p.category_id
  WHERE v.id IN (SELECT (e->>'variant_id')::UUID FROM jsonb_array_elements(p_items) AS e)
  ORDER BY c.id, p.id, v.id
  FOR SHARE OF c, p, v;

  -- One active reservation per token: give the previous one back (also when it
  -- has expired but was never closed). Rolled back together with everything
  -- else if the new one cannot be made.
  UPDATE inventory_reservations
  SET status = 'released'
  WHERE token = p_token AND status = 'active';

  -- Variants that cannot be reserved: not enough available (this token's old
  -- reservation is already released, so it does not count against it), or no
  -- longer eligible for this box: missing or switched off (variant, product or
  -- category), outside the slot categories or product limit that were passed, or
  -- a garment that is not in the customer's size for its part.
  SELECT string_agg(it.variant_id::TEXT, ',' ORDER BY it.variant_id)
  INTO v_sold_out
  FROM (
    SELECT (e->>'variant_id')::UUID AS variant_id, SUM((e->>'quantity')::INTEGER) AS quantity
    FROM jsonb_array_elements(p_items) AS e
    GROUP BY 1
  ) it
  LEFT JOIN inventory_variants v ON v.id = it.variant_id
  LEFT JOIN inventory_products p ON p.id = v.product_id
  LEFT JOIN inventory_categories c ON c.id = p.category_id
  LEFT JOIN inventory_variant_availability(NULL) a ON a.variant_id = it.variant_id
  WHERE v.id IS NULL
     OR NOT v.is_active
     OR NOT p.is_active
     OR NOT c.is_active
     OR NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(p_edition_slots) AS s WHERE s->>'category_id' = c.id::TEXT
     )
     OR (p_edition_product_ids IS NOT NULL AND NOT (p.id = ANY (p_edition_product_ids)))
     OR (c.is_sized AND (
           p.garment_part IS NULL
           OR v.size IS DISTINCT FROM (CASE p.garment_part WHEN 'top' THEN p_size_upper ELSE p_size_lower END)
         ))
     OR COALESCE(a.available, 0) < it.quantity;

  IF v_sold_out IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'SOLD_OUT:' || v_sold_out;
  END IF;

  INSERT INTO inventory_reservations (
    token, edition_id, tier, size_upper, size_lower,
    edition_slots, edition_product_ids, status, expires_at
  ) VALUES (
    p_token, p_edition_id, p_tier, p_size_upper, p_size_lower,
    p_edition_slots, p_edition_product_ids, 'active', now() + make_interval(mins => p_ttl_minutes)
  )
  RETURNING * INTO v_row;

  INSERT INTO inventory_reservation_items (reservation_id, variant_id, quantity)
  SELECT v_row.id, (e->>'variant_id')::UUID, SUM((e->>'quantity')::INTEGER)::INTEGER
  FROM jsonb_array_elements(p_items) AS e
  GROUP BY (e->>'variant_id')::UUID;

  RETURN v_row;
END;
$$;

COMMENT ON FUNCTION reserve_inventory IS 'All-or-nothing reservation for a token (one active per token, a new one releases the old). Checks the edition is active and still at p_expected_edition_updated_at (EDITION_CHANGED), and that every item is still eligible and in stock (SOLD_OUT:<variant ids>). Raises EDITION_INACTIVE. Never changes stock or writes movements.';

REVOKE ALL ON FUNCTION reserve_inventory(TEXT, UUID, TEXT, TEXT, TEXT, JSONB, UUID[], JSONB, TIMESTAMPTZ, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION reserve_inventory(TEXT, UUID, TEXT, TEXT, TEXT, JSONB, UUID[], JSONB, TIMESTAMPTZ, INTEGER) TO service_role;

-- ---------- 2. release_inventory_reservation: definer, same behaviour ----------

CREATE OR REPLACE FUNCTION release_inventory_reservation(p_token TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  UPDATE inventory_reservations
  SET status = 'released'
  WHERE token = p_token AND status = 'active';
END;
$$;

REVOKE ALL ON FUNCTION release_inventory_reservation(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION release_inventory_reservation(TEXT) TO service_role;

-- ---------- 3. check_edition_structure: self-pick boxes hold at most 30 units ----------

CREATE OR REPLACE FUNCTION check_edition_structure(p_edition_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tiers TEXT[];
  v_modes TEXT[];
  v_tier TEXT;
BEGIN
  SELECT tiers, modes INTO v_tiers, v_modes FROM editions WHERE id = p_edition_id;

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

  -- A reservation holds at most 30 items, so a self-pick tier cannot be larger
  IF 'self_pick' = ANY (v_modes) AND EXISTS (
    SELECT 1
    FROM edition_slots
    WHERE edition_id = p_edition_id
    GROUP BY tier
    HAVING SUM(quantity) > 30
  ) THEN
    RAISE EXCEPTION 'SELF_PICK_BOX_TOO_LARGE';
  END IF;
END;
$$;

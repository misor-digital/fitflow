-- ============================================================================
-- Staff-pick orders ("Остави избора на нас")
-- Migration: 20261201160000_staff_pick_orders
--
-- The customer chooses a tier, sizes and writes a comment; the order is created
-- WITHOUT items. Until staff assign items it holds back capacity per category
-- (from the snapshot of the tier's slots on the order) so self-pick customers
-- cannot empty the stock. Stock is taken when staff assign items. Items are never
-- picked automatically (customers write allergies in the comment).
--
--  1. inventory_category_holdback(): per category, the units held back by
--     unassigned staff-pick orders (pending / confirmed / processing, no items).
--  2. inventory_category_availability(): CREATE OR REPLACE on the SAME signature;
--     now subtracts the hold-back (never below 0), optionally without the
--     hold-back of p_exclude_order_id (used when that order is being assigned).
--  3. reserve_inventory() and create_immediate_order(): additionally check, per
--     category in the request, requested <= category available (with hold-back);
--     a shortage raises SOLD_OUT:<variant ids of that category in the request>.
--     Same signatures as before (CREATE OR REPLACE, no overloads).
--  4. create_staff_pick_order(): the order without items, accepted only when each
--     slot has capacity and, among the edition's eligible products, units in the
--     customer's sizes (CAPACITY:<category ids> otherwise).
--  5. assign_order_items(): staff fill the slots from stock; stock is taken here
--     (movement reason 'assignment').
--  6. The immediate-order status guard trigger function also refuses
--     shipped / delivered for a staff-pick order without items (NOT_ASSIGNED).
--     It extends the existing function; no second trigger is added.
--
-- Lock order (see 00-overview): the global inventory advisory lock first, always,
-- before any row lock. Nothing here does SELECT ... FOR UPDATE on an orders row:
-- an UPDATE of orders holds the row lock while the restock trigger waits for the
-- advisory lock, so the other direction would deadlock.
--
-- The cancel trigger of 20261201150000_immediate_orders already restocks assigned
-- items (reason 'cancellation') and an unassigned cancelled order simply stops
-- counting in the hold-back: nothing is duplicated here.
-- ============================================================================

-- ---------- 1. inventory_category_holdback ----------
-- p_exclude_order_id: that order's own hold-back is left out (for its assignment).

CREATE OR REPLACE FUNCTION inventory_category_holdback(p_exclude_order_id UUID DEFAULT NULL)
RETURNS TABLE (category_id UUID, held INTEGER)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT (s.slot->>'category_id')::UUID, SUM((s.slot->>'quantity')::INTEGER)::INTEGER
  FROM orders o
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(o.edition_slots) = 'array' THEN o.edition_slots ELSE '[]'::jsonb END
  ) AS s(slot)
  WHERE o.order_type = 'immediate-staff-pick'
    AND o.status IN ('pending', 'confirmed', 'processing')
    AND (p_exclude_order_id IS NULL OR o.id <> p_exclude_order_id)
    AND NOT EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id)
  GROUP BY 1;
$$;

COMMENT ON FUNCTION inventory_category_holdback IS 'Per category: units held back by staff-pick orders that have no items yet (status pending, confirmed or processing), from the slots snapshot of each order. p_exclude_order_id leaves that order out. Computed on read.';

REVOKE ALL ON FUNCTION inventory_category_holdback(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION inventory_category_holdback(UUID) TO service_role;

-- ---------- 2. inventory_category_availability (same signature) ----------

CREATE OR REPLACE FUNCTION inventory_category_availability(
  p_exclude_token TEXT DEFAULT NULL,
  p_exclude_order_id UUID DEFAULT NULL
)
RETURNS TABLE (category_id UUID, available INTEGER)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT t.category_id, GREATEST(t.total - COALESCE(h.held, 0), 0)::INTEGER
  FROM (
    SELECT p.category_id, COALESCE(SUM(a.available), 0) AS total
    FROM inventory_variant_availability(p_exclude_token) a
    JOIN inventory_variants v ON v.id = a.variant_id AND v.is_active
    JOIN inventory_products p ON p.id = v.product_id AND p.is_active
    GROUP BY p.category_id
  ) t
  LEFT JOIN inventory_category_holdback(p_exclude_order_id) h ON h.category_id = t.category_id;
$$;

COMMENT ON FUNCTION inventory_category_availability IS 'Per category: units available over active variants of active products (reservations of p_exclude_token ignored) minus the capacity held back by unassigned staff-pick orders (never below 0; the hold-back of p_exclude_order_id is not counted).';

REVOKE ALL ON FUNCTION inventory_category_availability(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION inventory_category_availability(TEXT, UUID) TO service_role;

-- ---------- 3a. reserve_inventory: per-category check with the hold-back ----------
-- Same signature and behaviour as 20261201141000_harden_reservations, plus the
-- category check after the per-variant check.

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

  -- Categories whose requested units exceed what is left once the capacity held
  -- back by unassigned staff-pick orders is taken out: every requested variant of
  -- such a category is reported as sold out.
  IF v_sold_out IS NULL THEN
    WITH it AS (
      SELECT (e->>'variant_id')::UUID AS variant_id, SUM((e->>'quantity')::INTEGER) AS quantity
      FROM jsonb_array_elements(p_items) AS e
      GROUP BY 1
    ),
    requested AS (
      SELECT p.category_id, SUM(it.quantity) AS quantity
      FROM it
      JOIN inventory_variants v ON v.id = it.variant_id
      JOIN inventory_products p ON p.id = v.product_id
      GROUP BY p.category_id
    ),
    short AS (
      SELECT r.category_id
      FROM requested r
      LEFT JOIN inventory_category_availability(NULL, NULL) ca ON ca.category_id = r.category_id
      WHERE r.quantity > COALESCE(ca.available, 0)
    )
    SELECT string_agg(it.variant_id::TEXT, ',' ORDER BY it.variant_id)
    INTO v_sold_out
    FROM it
    JOIN inventory_variants v ON v.id = it.variant_id
    JOIN inventory_products p ON p.id = v.product_id
    WHERE p.category_id IN (SELECT s.category_id FROM short s);
  END IF;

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

COMMENT ON FUNCTION reserve_inventory IS 'All-or-nothing reservation for a token (one active per token, a new one releases the old). Checks the edition is active and still at p_expected_edition_updated_at (EDITION_CHANGED), that every item is still eligible and in stock, and that each category in the request still has the units once the capacity held back by unassigned staff-pick orders is taken out (SOLD_OUT:<variant ids>). Raises EDITION_INACTIVE. Never changes stock or writes movements.';

REVOKE ALL ON FUNCTION reserve_inventory(TEXT, UUID, TEXT, TEXT, TEXT, JSONB, UUID[], JSONB, TIMESTAMPTZ, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION reserve_inventory(TEXT, UUID, TEXT, TEXT, TEXT, JSONB, UUID[], JSONB, TIMESTAMPTZ, INTEGER) TO service_role;

-- ---------- 3b. create_immediate_order: per-category check with the hold-back ----------
-- Same signature and behaviour as 20261201150000_immediate_orders, plus the
-- category check (the visitor's own reservation is excluded, like the variant check).

CREATE OR REPLACE FUNCTION create_immediate_order(
  p_order JSONB,
  p_reservation_token TEXT,
  p_reservation_id UUID
) RETURNS orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_res inventory_reservations;
  v_unavailable TEXT;
  v_order orders;
  v_user_id UUID;
  v_item RECORD;
BEGIN
  -- 1. Global inventory lock first (transaction-level, re-entrant), before any row lock
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  IF p_order IS NULL OR jsonb_typeof(p_order) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_ORDER';
  END IF;

  -- 2. The reservation: this token's ACTIVE one, with exactly this id, edition and tier
  SELECT r.* INTO v_res
  FROM inventory_reservations r
  WHERE r.token = p_reservation_token
    AND r.status = 'active'
    AND r.id = p_reservation_id
    AND r.edition_id::TEXT = lower(COALESCE(p_order->>'edition_id', ''))
    AND r.tier = p_order->>'tier'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESERVATION_NOT_FOUND';
  END IF;

  -- The box type is priced from the tier; refuse a mismatch outright
  IF p_order->>'box_type' IS DISTINCT FROM ('onetime-' || v_res.tier) THEN
    RAISE EXCEPTION 'INVALID_ORDER';
  END IF;

  -- Keep the items' variants, products and categories from being switched off
  -- while this order is decided (parents first, in a fixed order)
  PERFORM 1
  FROM inventory_variants v
  JOIN inventory_products p ON p.id = v.product_id
  JOIN inventory_categories c ON c.id = p.category_id
  WHERE v.id IN (SELECT i.variant_id FROM inventory_reservation_items i WHERE i.reservation_id = v_res.id)
  ORDER BY c.id, p.id, v.id
  FOR SHARE OF c, p, v;

  -- 3 + 3a. Every reserved item must still be in stock (this token's own
  -- reservation excluded, expired or not) and still sellable as reserved:
  -- variant, product and category active; category one of the snapshot's slots;
  -- product in the snapshot's limit list; a garment in the reserved size.
  SELECT string_agg(ri.variant_id::TEXT, ',' ORDER BY ri.variant_id)
  INTO v_unavailable
  FROM inventory_reservation_items ri
  LEFT JOIN inventory_variants v ON v.id = ri.variant_id
  LEFT JOIN inventory_products p ON p.id = v.product_id
  LEFT JOIN inventory_categories c ON c.id = p.category_id
  LEFT JOIN inventory_variant_availability(p_reservation_token) a ON a.variant_id = ri.variant_id
  WHERE ri.reservation_id = v_res.id
    AND (
      v.id IS NULL
      OR NOT v.is_active
      OR NOT p.is_active
      OR NOT c.is_active
      OR NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_res.edition_slots) AS s WHERE s->>'category_id' = c.id::TEXT
      )
      OR (v_res.edition_product_ids IS NOT NULL AND NOT (p.id = ANY (v_res.edition_product_ids)))
      OR (c.is_sized AND (
            p.garment_part IS NULL
            OR v.size IS DISTINCT FROM (CASE p.garment_part WHEN 'top' THEN v_res.size_upper ELSE v_res.size_lower END)
          ))
      OR COALESCE(a.available, 0) < ri.quantity
    );

  -- 3b. Per category: the reserved units must still fit once the capacity held
  -- back by unassigned staff-pick orders is taken out (the visitor's own
  -- reservation is excluded, like in the check above)
  IF v_unavailable IS NULL THEN
    WITH requested AS (
      SELECT p.category_id, SUM(ri.quantity) AS quantity
      FROM inventory_reservation_items ri
      JOIN inventory_variants v ON v.id = ri.variant_id
      JOIN inventory_products p ON p.id = v.product_id
      WHERE ri.reservation_id = v_res.id
      GROUP BY p.category_id
    ),
    short AS (
      SELECT r.category_id
      FROM requested r
      LEFT JOIN inventory_category_availability(p_reservation_token, NULL) ca ON ca.category_id = r.category_id
      WHERE r.quantity > COALESCE(ca.available, 0)
    )
    SELECT string_agg(ri.variant_id::TEXT, ',' ORDER BY ri.variant_id)
    INTO v_unavailable
    FROM inventory_reservation_items ri
    JOIN inventory_variants v ON v.id = ri.variant_id
    JOIN inventory_products p ON p.id = v.product_id
    WHERE ri.reservation_id = v_res.id
      AND p.category_id IN (SELECT s.category_id FROM short s);
  END IF;

  IF v_unavailable IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'SOLD_OUT:' || v_unavailable;
  END IF;

  -- 4. The order. Explicit column list: everything not listed keeps its default
  -- (id, order_number, status, created_at, ...).
  v_user_id := NULLIF(p_order->>'user_id', '')::UUID;

  INSERT INTO orders (
    user_id, customer_email, customer_first_name, customer_last_name, customer_phone,
    shipping_address, address_id, delivery_method, box_type,
    wants_personalization, size_upper, size_lower, additional_notes,
    promo_code, discount_percent, original_price_eur, final_price_eur, delivery_fee_eur,
    delivery_cycle_id, order_type,
    edition_id, ship_by_date, deliver_by_date, edition_slots, edition_product_ids
  ) VALUES (
    v_user_id,
    p_order->>'customer_email',
    p_order->>'customer_first_name',
    p_order->>'customer_last_name',
    NULLIF(p_order->>'customer_phone', ''),
    p_order->'shipping_address',
    NULLIF(p_order->>'address_id', '')::UUID,
    COALESCE(NULLIF(p_order->>'delivery_method', ''), 'address'),
    p_order->>'box_type',
    false,
    v_res.size_upper,
    v_res.size_lower,
    NULLIF(p_order->>'additional_notes', ''),
    NULLIF(p_order->>'promo_code', ''),
    (p_order->>'discount_percent')::NUMERIC,
    (p_order->>'original_price_eur')::NUMERIC,
    (p_order->>'final_price_eur')::NUMERIC,
    COALESCE((p_order->>'delivery_fee_eur')::NUMERIC, 0),
    NULL,
    'immediate-self-pick',
    v_res.edition_id,
    (p_order->>'ship_by_date')::DATE,
    (p_order->>'deliver_by_date')::DATE,
    v_res.edition_slots,
    v_res.edition_product_ids
  )
  RETURNING * INTO v_order;

  -- 5. One item line per reserved variant, with a snapshot of the product as it is now
  INSERT INTO order_items (
    order_id, variant_id, product_id, category_id,
    category_name, product_name, variant_label, size, colour_hex,
    quantity, source
  )
  SELECT
    v_order.id, v.id, p.id, c.id,
    c.name, p.name, v.label, v.size, v.colour_hex,
    ri.quantity, 'customer'
  FROM inventory_reservation_items ri
  JOIN inventory_variants v ON v.id = ri.variant_id
  JOIN inventory_products p ON p.id = v.product_id
  JOIN inventory_categories c ON c.id = p.category_id
  WHERE ri.reservation_id = v_res.id;

  -- 6. Take the stock, one movement per item (fixed order); the order's customer is the actor
  FOR v_item IN
    SELECT ri.variant_id, ri.quantity
    FROM inventory_reservation_items ri
    WHERE ri.reservation_id = v_res.id
    ORDER BY ri.variant_id
  LOOP
    PERFORM record_inventory_movement(v_item.variant_id, -v_item.quantity, 'order', NULL, v_order.id, v_user_id);
  END LOOP;

  -- 7. The reservation is used up
  UPDATE inventory_reservations
  SET status = 'consumed', order_id = v_order.id
  WHERE id = v_res.id;

  -- 8. First status history entry
  INSERT INTO order_status_history (order_id, from_status, to_status)
  VALUES (v_order.id, NULL, 'pending');

  RETURN v_order;
END;
$$;

COMMENT ON FUNCTION create_immediate_order IS 'Turns the token''s active reservation into an immediate-self-pick order in one transaction: order, item lines, stock movements, consumed reservation, status history. Checks every item and, per category, the capacity left after the hold-back of unassigned staff-pick orders. Raises RESERVATION_NOT_FOUND or SOLD_OUT:<variant ids>; then nothing is written.';

REVOKE ALL ON FUNCTION create_immediate_order(JSONB, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION create_immediate_order(JSONB, TEXT, UUID) TO service_role;

-- ---------- 4. create_staff_pick_order ----------
-- p_order: the order as the route built it (customer, address snapshot, box type,
-- prices, promo, delivery fee, edition_id, ship_by_date, deliver_by_date, notes)
-- plus:
--   expected_edition_updated_at  the edition's updated_at the route validated against
--   size_upper, size_lower       the customer's sizes (needed when a slot category is sized)
--   edition_slots                snapshot of the tier's slots
--                                [{ category_id, category_name, quantity, is_sized }]
--   edition_product_ids          snapshot of the edition's product limit; null / empty = none
-- Only a fixed list of keys is read; everything else keeps its database default.
-- Forced here: order_type, delivery_cycle_id = NULL, no personalization.
--
-- EDITION_INACTIVE / EDITION_CHANGED: the edition is off, does not offer staff_pick,
--   or changed since the route read it.
-- CAPACITY:<category ids, comma separated>: for each slot the category must have
--   enough units available (with the hold-back of other staff-pick orders), enough
--   among the edition's eligible products and, for a sized category, enough in the
--   customer's size for the part (top / bottom). Nothing is written in any case.

CREATE OR REPLACE FUNCTION create_staff_pick_order(p_order JSONB)
RETURNS orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uuid_pattern CONSTANT TEXT := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_edition_id UUID;
  v_active BOOLEAN;
  v_modes TEXT[];
  v_updated_at TIMESTAMPTZ;
  v_slots JSONB;
  v_product_ids UUID[];
  v_size_upper TEXT;
  v_size_lower TEXT;
  v_user_id UUID;
  v_short TEXT[] := ARRAY[]::TEXT[];
  v_slot RECORD;
  v_cat_active BOOLEAN;
  v_is_sized BOOLEAN;
  v_needs_sizes BOOLEAN := false;
  v_cat_available INTEGER;
  v_eligible INTEGER;
  v_order orders;
BEGIN
  -- Global inventory lock first (transaction-level, re-entrant), before any row lock
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  IF p_order IS NULL OR jsonb_typeof(p_order) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_ORDER';
  END IF;

  IF p_order->>'box_type' IS NULL OR p_order->>'box_type' NOT IN ('onetime-standard', 'onetime-premium') THEN
    RAISE EXCEPTION 'INVALID_ORDER';
  END IF;

  v_slots := p_order->'edition_slots';
  IF jsonb_typeof(v_slots) IS DISTINCT FROM 'array' OR jsonb_array_length(v_slots) = 0 OR EXISTS (
    SELECT 1
    FROM jsonb_array_elements(v_slots) AS s
    WHERE jsonb_typeof(s) <> 'object'
       OR COALESCE(s->>'category_id', '') !~* v_uuid_pattern
       OR COALESCE(s->>'quantity', '') !~ '^[1-9][0-9]{0,3}$'
  ) THEN
    RAISE EXCEPTION 'INVALID_ORDER';
  END IF;

  IF COALESCE(p_order->>'edition_id', '') !~* v_uuid_pattern THEN
    RAISE EXCEPTION 'INVALID_ORDER';
  END IF;
  v_edition_id := (p_order->>'edition_id')::UUID;

  IF jsonb_typeof(p_order->'edition_product_ids') = 'array'
     AND jsonb_array_length(p_order->'edition_product_ids') > 0 THEN
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(p_order->'edition_product_ids') AS t
      WHERE t !~* v_uuid_pattern
    ) THEN
      RAISE EXCEPTION 'INVALID_ORDER';
    END IF;
    v_product_ids := ARRAY(SELECT t::UUID FROM jsonb_array_elements_text(p_order->'edition_product_ids') AS t);
  END IF;

  -- The edition's switch and revision, under a share lock, so a concurrent save
  -- or switch-off is either seen here or waits for this order to commit
  SELECT is_active, modes, updated_at INTO v_active, v_modes, v_updated_at
  FROM editions WHERE id = v_edition_id FOR SHARE;
  IF NOT FOUND OR NOT v_active OR NOT ('staff_pick' = ANY (v_modes)) THEN
    RAISE EXCEPTION 'EDITION_INACTIVE';
  END IF;
  IF NULLIF(p_order->>'expected_edition_updated_at', '') IS NULL
     OR v_updated_at <> (p_order->>'expected_edition_updated_at')::TIMESTAMPTZ THEN
    RAISE EXCEPTION 'EDITION_CHANGED';
  END IF;

  v_size_upper := NULLIF(p_order->>'size_upper', '');
  v_size_lower := NULLIF(p_order->>'size_lower', '');

  -- Capacity per slot category (a category listed twice counts once, with the sum)
  FOR v_slot IN
    SELECT (s->>'category_id')::UUID AS category_id, SUM((s->>'quantity')::INTEGER)::INTEGER AS quantity
    FROM jsonb_array_elements(v_slots) AS s
    GROUP BY 1
    ORDER BY 1
  LOOP
    SELECT c.is_active, c.is_sized INTO v_cat_active, v_is_sized
    FROM inventory_categories c WHERE c.id = v_slot.category_id;

    IF NOT FOUND OR NOT v_cat_active THEN
      v_short := v_short || v_slot.category_id::TEXT;
      CONTINUE;
    END IF;

    IF v_is_sized THEN
      v_needs_sizes := true;
      IF v_size_upper IS NULL OR v_size_lower IS NULL THEN
        RAISE EXCEPTION 'INVALID_ORDER';
      END IF;
    END IF;

    -- Units left in the category once other staff-pick orders' hold-back is taken out
    SELECT ca.available INTO v_cat_available
    FROM inventory_category_availability(NULL, NULL) ca
    WHERE ca.category_id = v_slot.category_id;

    -- Units among the edition's eligible products (in the customer's size for a sized category)
    SELECT COALESCE(SUM(a.available), 0)::INTEGER INTO v_eligible
    FROM inventory_variants v
    JOIN inventory_products p ON p.id = v.product_id
    JOIN inventory_variant_availability(NULL) a ON a.variant_id = v.id
    WHERE p.category_id = v_slot.category_id
      AND v.is_active
      AND p.is_active
      AND (v_product_ids IS NULL OR p.id = ANY (v_product_ids))
      AND (
        NOT v_is_sized
        OR (
          p.garment_part IS NOT NULL
          AND v.size = (CASE p.garment_part WHEN 'top' THEN v_size_upper ELSE v_size_lower END)
        )
      );

    IF COALESCE(v_cat_available, 0) < v_slot.quantity OR v_eligible < v_slot.quantity THEN
      v_short := v_short || v_slot.category_id::TEXT;
    END IF;
  END LOOP;

  IF cardinality(v_short) > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CAPACITY:' || array_to_string(v_short, ',');
  END IF;

  -- The order. Explicit column list: everything not listed keeps its default
  -- (id, order_number, status, created_at, ...).
  v_user_id := NULLIF(p_order->>'user_id', '')::UUID;

  INSERT INTO orders (
    user_id, customer_email, customer_first_name, customer_last_name, customer_phone,
    shipping_address, address_id, delivery_method, box_type,
    wants_personalization, size_upper, size_lower, additional_notes,
    promo_code, discount_percent, original_price_eur, final_price_eur, delivery_fee_eur,
    delivery_cycle_id, order_type,
    edition_id, ship_by_date, deliver_by_date, edition_slots, edition_product_ids
  ) VALUES (
    v_user_id,
    p_order->>'customer_email',
    p_order->>'customer_first_name',
    p_order->>'customer_last_name',
    NULLIF(p_order->>'customer_phone', ''),
    p_order->'shipping_address',
    NULLIF(p_order->>'address_id', '')::UUID,
    COALESCE(NULLIF(p_order->>'delivery_method', ''), 'address'),
    p_order->>'box_type',
    false,
    CASE WHEN v_needs_sizes THEN v_size_upper END,
    CASE WHEN v_needs_sizes THEN v_size_lower END,
    NULLIF(p_order->>'additional_notes', ''),
    NULLIF(p_order->>'promo_code', ''),
    (p_order->>'discount_percent')::NUMERIC,
    (p_order->>'original_price_eur')::NUMERIC,
    (p_order->>'final_price_eur')::NUMERIC,
    COALESCE((p_order->>'delivery_fee_eur')::NUMERIC, 0),
    NULL,
    'immediate-staff-pick',
    v_edition_id,
    (p_order->>'ship_by_date')::DATE,
    (p_order->>'deliver_by_date')::DATE,
    v_slots,
    v_product_ids
  )
  RETURNING * INTO v_order;

  INSERT INTO order_status_history (order_id, from_status, to_status)
  VALUES (v_order.id, NULL, 'pending');

  RETURN v_order;
END;
$$;

COMMENT ON FUNCTION create_staff_pick_order IS 'Creates an immediate-staff-pick order WITHOUT items and its first status history entry, under the inventory lock. Raises EDITION_INACTIVE, EDITION_CHANGED, or CAPACITY:<category ids> when a slot has too little capacity (also counting the hold-back, the edition''s eligible products and the customer''s sizes); then nothing is written. The order holds back its slots'' capacity until items are assigned.';

REVOKE ALL ON FUNCTION create_staff_pick_order(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION create_staff_pick_order(JSONB) TO service_role;

-- ---------- 5. assign_order_items ----------
-- p_items: [{ "variant_id": uuid, "quantity": int }]; duplicate variants are merged.
-- NOT_ASSIGNABLE: not a staff-pick order, not pending / confirmed / processing, or it
--   already has items.
-- INVALID_ITEMS: the items do not fill the order's slots exactly per category, or an
--   item is not an active variant of an active product in a slot category, not on the
--   edition's product limit, or a garment not in the customer's size for its part.
-- SOLD_OUT:<variant ids>: not enough available (per variant, and per category with
--   THIS order's hold-back excluded).
-- Stock is taken here, one 'assignment' movement per variant, with p_actor.

CREATE OR REPLACE FUNCTION assign_order_items(
  p_order_id UUID,
  p_items JSONB,
  p_actor UUID
) RETURNS SETOF order_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order orders;
  v_invalid BOOLEAN;
  v_sold_out TEXT;
  v_item RECORD;
BEGIN
  -- Global inventory lock first (transaction-level, re-entrant), before any row lock
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  -- The order, with a plain read: never FOR UPDATE on an orders row inside the lock
  SELECT * INTO v_order FROM orders WHERE id = p_order_id;
  IF NOT FOUND
     OR v_order.order_type <> 'immediate-staff-pick'
     OR v_order.status NOT IN ('pending', 'confirmed', 'processing')
     OR jsonb_typeof(v_order.edition_slots) IS DISTINCT FROM 'array'
     OR EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = p_order_id)
  THEN
    RAISE EXCEPTION 'NOT_ASSIGNABLE';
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

  -- Keep the items' variants, products and categories from being switched off
  -- while this assignment is decided (parents first, in a fixed order)
  PERFORM 1
  FROM inventory_variants v
  JOIN inventory_products p ON p.id = v.product_id
  JOIN inventory_categories c ON c.id = p.category_id
  WHERE v.id IN (SELECT (e->>'variant_id')::UUID FROM jsonb_array_elements(p_items) AS e)
  ORDER BY c.id, p.id, v.id
  FOR SHARE OF c, p, v;

  -- Eligibility and exact fill of the slots
  WITH it AS (
    SELECT (e->>'variant_id')::UUID AS variant_id, SUM((e->>'quantity')::INTEGER) AS quantity
    FROM jsonb_array_elements(p_items) AS e
    GROUP BY 1
  ),
  slots AS (
    SELECT (s->>'category_id')::UUID AS category_id, SUM((s->>'quantity')::INTEGER) AS quantity
    FROM jsonb_array_elements(v_order.edition_slots) AS s
    GROUP BY 1
  ),
  lines AS (
    SELECT it.variant_id, it.quantity,
           v.id AS v_id, v.is_active AS v_active, v.size AS v_size,
           p.id AS p_id, p.is_active AS p_active, p.garment_part,
           c.id AS c_id, c.is_active AS c_active, c.is_sized
    FROM it
    LEFT JOIN inventory_variants v ON v.id = it.variant_id
    LEFT JOIN inventory_products p ON p.id = v.product_id
    LEFT JOIN inventory_categories c ON c.id = p.category_id
  )
  SELECT
    EXISTS (
      SELECT 1 FROM lines l
      WHERE l.v_id IS NULL
         OR NOT l.v_active
         OR NOT l.p_active
         OR NOT l.c_active
         OR NOT EXISTS (SELECT 1 FROM slots s WHERE s.category_id = l.c_id)
         OR (v_order.edition_product_ids IS NOT NULL AND NOT (l.p_id = ANY (v_order.edition_product_ids)))
         OR (l.is_sized AND (
               l.garment_part IS NULL
               OR l.v_size IS DISTINCT FROM (CASE l.garment_part WHEN 'top' THEN v_order.size_upper ELSE v_order.size_lower END)
             ))
    )
    OR EXISTS (
      SELECT 1 FROM slots s
      WHERE s.quantity <> COALESCE((SELECT SUM(l.quantity) FROM lines l WHERE l.c_id = s.category_id), 0)
    )
  INTO v_invalid;

  IF v_invalid THEN
    RAISE EXCEPTION 'INVALID_ITEMS';
  END IF;

  -- Availability per variant (every active reservation counts; this order's own
  -- hold-back is not part of variant availability) ...
  SELECT string_agg(it.variant_id::TEXT, ',' ORDER BY it.variant_id)
  INTO v_sold_out
  FROM (
    SELECT (e->>'variant_id')::UUID AS variant_id, SUM((e->>'quantity')::INTEGER) AS quantity
    FROM jsonb_array_elements(p_items) AS e
    GROUP BY 1
  ) it
  LEFT JOIN inventory_variant_availability(NULL) a ON a.variant_id = it.variant_id
  WHERE COALESCE(a.available, 0) < it.quantity;

  -- ... and per category, with THIS order's hold-back excluded (other orders' stays)
  IF v_sold_out IS NULL THEN
    WITH it AS (
      SELECT (e->>'variant_id')::UUID AS variant_id, SUM((e->>'quantity')::INTEGER) AS quantity
      FROM jsonb_array_elements(p_items) AS e
      GROUP BY 1
    ),
    requested AS (
      SELECT p.category_id, SUM(it.quantity) AS quantity
      FROM it
      JOIN inventory_variants v ON v.id = it.variant_id
      JOIN inventory_products p ON p.id = v.product_id
      GROUP BY p.category_id
    ),
    short AS (
      SELECT r.category_id
      FROM requested r
      LEFT JOIN inventory_category_availability(NULL, p_order_id) ca ON ca.category_id = r.category_id
      WHERE r.quantity > COALESCE(ca.available, 0)
    )
    SELECT string_agg(it.variant_id::TEXT, ',' ORDER BY it.variant_id)
    INTO v_sold_out
    FROM it
    JOIN inventory_variants v ON v.id = it.variant_id
    JOIN inventory_products p ON p.id = v.product_id
    WHERE p.category_id IN (SELECT s.category_id FROM short s);
  END IF;

  IF v_sold_out IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'SOLD_OUT:' || v_sold_out;
  END IF;

  -- One item line per variant, with a snapshot of the product as it is now
  INSERT INTO order_items (
    order_id, variant_id, product_id, category_id,
    category_name, product_name, variant_label, size, colour_hex,
    quantity, source, added_by
  )
  SELECT
    p_order_id, v.id, p.id, c.id,
    c.name, p.name, v.label, v.size, v.colour_hex,
    it.quantity::INTEGER, 'staff', p_actor
  FROM (
    SELECT (e->>'variant_id')::UUID AS variant_id, SUM((e->>'quantity')::INTEGER) AS quantity
    FROM jsonb_array_elements(p_items) AS e
    GROUP BY 1
  ) it
  JOIN inventory_variants v ON v.id = it.variant_id
  JOIN inventory_products p ON p.id = v.product_id
  JOIN inventory_categories c ON c.id = p.category_id;

  -- Take the stock, one movement per variant (fixed order); the staff member is the actor
  FOR v_item IN
    SELECT (e->>'variant_id')::UUID AS variant_id, SUM((e->>'quantity')::INTEGER)::INTEGER AS quantity
    FROM jsonb_array_elements(p_items) AS e
    GROUP BY 1
    ORDER BY 1
  LOOP
    PERFORM record_inventory_movement(v_item.variant_id, -v_item.quantity, 'assignment', NULL, p_order_id, p_actor);
  END LOOP;

  RETURN QUERY
  SELECT oi.* FROM order_items oi
  WHERE oi.order_id = p_order_id
  ORDER BY oi.category_name, oi.product_name, oi.variant_label;
END;
$$;

COMMENT ON FUNCTION assign_order_items IS 'Staff fill the slots of an unassigned immediate-staff-pick order from stock, under the inventory lock: item lines (source staff) and one assignment movement per variant, in one transaction. Raises NOT_ASSIGNABLE, INVALID_ITEMS or SOLD_OUT:<variant ids>; then nothing is written. The order''s own capacity hold-back is released by the items appearing.';

REVOKE ALL ON FUNCTION assign_order_items(UUID, JSONB, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION assign_order_items(UUID, JSONB, UUID) TO service_role;

-- ---------- 6. Status guard: a staff-pick order cannot ship without its items ----------
-- Extends the one trigger function of the immediate-order guard (same trigger,
-- BEFORE UPDATE OF status). Everything before the new check is unchanged. Without
-- the check, processing -> shipped would silently drop the hold-back of an
-- unfilled order. SECURITY DEFINER so the read of order_items never depends on the
-- role that updates the order.

CREATE OR REPLACE FUNCTION guard_cancelled_immediate_order_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Not a change: nothing to guard
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'ORDER_CANCELLED';
  END IF;

  IF NEW.status = 'cancelled' AND OLD.status NOT IN ('pending', 'confirmed', 'processing') THEN
    RAISE EXCEPTION 'ORDER_NOT_CANCELLABLE';
  END IF;

  IF NOT (
    CASE OLD.status
      WHEN 'pending' THEN NEW.status IN ('confirmed', 'cancelled')
      WHEN 'confirmed' THEN NEW.status IN ('processing', 'cancelled')
      WHEN 'processing' THEN NEW.status IN ('shipped', 'cancelled')
      WHEN 'shipped' THEN NEW.status = 'delivered'
      WHEN 'delivered' THEN NEW.status = 'refunded'
      ELSE false
    END
  ) THEN
    RAISE EXCEPTION 'INVALID_TRANSITION';
  END IF;

  -- A staff-pick order whose items were never assigned cannot ship or be delivered
  IF OLD.order_type = 'immediate-staff-pick'
     AND NEW.status IN ('shipped', 'delivered')
     AND NOT EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = OLD.id)
  THEN
    RAISE EXCEPTION 'NOT_ASSIGNED';
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION guard_cancelled_immediate_order_status IS 'Trigger on immediate orders: only the forward transitions of lib/order/transitions.ts are allowed (INVALID_TRANSITION); a cancelled order never changes status (ORDER_CANCELLED); cancelling from shipped or later is refused (ORDER_NOT_CANCELLABLE); a staff-pick order without items cannot become shipped or delivered (NOT_ASSIGNED)';

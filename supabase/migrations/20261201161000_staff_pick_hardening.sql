-- ============================================================================
-- Staff-pick hardening
-- Migration: 20261201161000_staff_pick_hardening
--
-- Follow-up to 20261201160000_staff_pick_orders:
--  1. A staff-pick order is accepted only if the units that can really fill its
--     slots are enough AFTER every other unassigned staff-pick order's full hold.
--     Before, the hold was subtracted only from the category's total stock, so one
--     eligible and one ineligible unit could be promised twice. The rule, per slot
--     category, is now conservative:
--       eligible units available (edition's products, the customer's sizes for a
--       sized category, active reservations already taken out)
--       - everything held by ALL unassigned staff-pick orders in that category
--       >= the slot's quantity.
--     It may occasionally refuse an order that could still be filled; it can never
--     promise the same unit twice. The rule lives in one function,
--     inventory_staff_pick_free(), used by create_staff_pick_order and by the
--     storefront (without sizes, so the page and the order agree as far as possible).
--  2. create_staff_pick_order and assign_order_items take FOR SHARE on the rows that
--     contribute to the capacity (the slot categories, their products and variants,
--     in a deterministic order: categories, then products and variants by id) after
--     the advisory lock and before computing anything. The catalogue edits of the
--     inventory admin do not take the advisory lock; with these locks a switch-off or
--     a size change either lands before the check (and is seen) or waits until the
--     order / assignment commits.
--  3. check_edition_structure: a tier holds at most 30 units in EVERY edition,
--     whatever its modes (a self-pick reservation holds at most 30 items, and the
--     assignment of a staff-pick box takes at most 30 lines). The error is renamed
--     BOX_TOO_LARGE (it was SELF_PICK_BOX_TOO_LARGE, only for self-pick editions).
-- ============================================================================

-- ---------- 1. inventory_staff_pick_free ----------

CREATE OR REPLACE FUNCTION inventory_staff_pick_free(
  p_product_ids UUID[] DEFAULT NULL,
  p_size_upper TEXT DEFAULT NULL,
  p_size_lower TEXT DEFAULT NULL
)
RETURNS TABLE (category_id UUID, free INTEGER)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT e.category_id, GREATEST(e.eligible - COALESCE(h.held, 0), 0)::INTEGER
  FROM (
    SELECT p.category_id, COALESCE(SUM(a.available), 0) AS eligible
    FROM inventory_variant_availability(NULL) a
    JOIN inventory_variants v ON v.id = a.variant_id AND v.is_active
    JOIN inventory_products p ON p.id = v.product_id AND p.is_active
    JOIN inventory_categories c ON c.id = p.category_id AND c.is_active
    WHERE (p_product_ids IS NULL OR p.id = ANY (p_product_ids))
      AND (
        NOT c.is_sized
        OR p_size_upper IS NULL
        OR p_size_lower IS NULL
        OR (
          p.garment_part IS NOT NULL
          AND v.size = (CASE p.garment_part WHEN 'top' THEN p_size_upper ELSE p_size_lower END)
        )
      )
    GROUP BY p.category_id
  ) e
  LEFT JOIN inventory_category_holdback(NULL) h ON h.category_id = e.category_id;
$$;

COMMENT ON FUNCTION inventory_staff_pick_free IS 'Per active category: units that can fill a staff-pick box (active variants of active products, on p_product_ids when given, in the customer''s sizes when both sizes are given for a sized category, minus active reservations) minus the FULL hold of every unassigned staff-pick order (never below 0). Conservative: a unit is never promised twice.';

REVOKE ALL ON FUNCTION inventory_staff_pick_free(UUID[], TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION inventory_staff_pick_free(UUID[], TEXT, TEXT) TO service_role;

-- ---------- 2a. create_staff_pick_order ----------
-- Same signature and contract as 20261201160000_staff_pick_orders; see the comment there.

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
  v_free INTEGER;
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

  -- Keep the rows that contribute to the capacity from being switched off or changed
  -- while it is decided: the slot categories, then their products and variants, each
  -- in id order (the catalogue edits of the inventory admin take no advisory lock)
  PERFORM 1
  FROM inventory_categories c
  WHERE c.id IN (SELECT (s->>'category_id')::UUID FROM jsonb_array_elements(v_slots) AS s)
  ORDER BY c.id
  FOR SHARE;

  PERFORM 1
  FROM inventory_products p
  JOIN inventory_variants v ON v.product_id = p.id
  WHERE p.category_id IN (SELECT (s->>'category_id')::UUID FROM jsonb_array_elements(v_slots) AS s)
  ORDER BY p.id, v.id
  FOR SHARE OF p, v;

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

    -- Eligible units (edition's products, customer's sizes) minus the FULL hold of
    -- every unassigned staff-pick order in the category
    SELECT f.free INTO v_free
    FROM inventory_staff_pick_free(v_product_ids, v_size_upper, v_size_lower) f
    WHERE f.category_id = v_slot.category_id;

    IF COALESCE(v_free, 0) < v_slot.quantity THEN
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

COMMENT ON FUNCTION create_staff_pick_order IS 'Creates an immediate-staff-pick order WITHOUT items and its first status history entry, under the inventory lock and FOR SHARE locks on the contributing catalogue rows. Raises EDITION_INACTIVE, EDITION_CHANGED, or CAPACITY:<category ids> when, for a slot category, the eligible units (edition''s products, customer''s sizes) minus the full hold of all unassigned staff-pick orders are fewer than the slot''s quantity; then nothing is written. The order holds back its slots'' capacity until items are assigned.';

REVOKE ALL ON FUNCTION create_staff_pick_order(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION create_staff_pick_order(JSONB) TO service_role;

-- ---------- 2b. assign_order_items ----------
-- Same signature and contract as 20261201160000_staff_pick_orders; the rows that
-- contribute to the capacity are locked FOR SHARE (the order's slot categories, then
-- their products and variants, in id order) before anything is computed.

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

  -- Keep the rows that contribute to the capacity from being switched off or changed
  -- while this assignment is decided: the slot categories, then their products and
  -- variants, each in id order
  PERFORM 1
  FROM inventory_categories c
  WHERE c.id IN (SELECT (s->>'category_id')::UUID FROM jsonb_array_elements(v_order.edition_slots) AS s)
  ORDER BY c.id
  FOR SHARE;

  PERFORM 1
  FROM inventory_products p
  JOIN inventory_variants v ON v.product_id = p.id
  WHERE p.category_id IN (SELECT (s->>'category_id')::UUID FROM jsonb_array_elements(v_order.edition_slots) AS s)
  ORDER BY p.id, v.id
  FOR SHARE OF p, v;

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

  -- Availability per variant (every active reservation counts) ...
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

COMMENT ON FUNCTION assign_order_items IS 'Staff fill the slots of an unassigned immediate-staff-pick order from stock, under the inventory lock and FOR SHARE locks on the contributing catalogue rows: item lines (source staff) and one assignment movement per variant, in one transaction. Raises NOT_ASSIGNABLE, INVALID_ITEMS or SOLD_OUT:<variant ids>; then nothing is written. The order''s own capacity hold-back is released by the items appearing.';

REVOKE ALL ON FUNCTION assign_order_items(UUID, JSONB, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION assign_order_items(UUID, JSONB, UUID) TO service_role;

-- ---------- 3. check_edition_structure: at most 30 units per tier, in every edition ----------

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

  -- A self-pick reservation holds at most 30 items and a staff-pick assignment takes
  -- at most 30 lines, so no tier of any edition can be larger
  IF EXISTS (
    SELECT 1
    FROM edition_slots
    WHERE edition_id = p_edition_id
    GROUP BY tier
    HAVING SUM(quantity) > 30
  ) THEN
    RAISE EXCEPTION 'BOX_TOO_LARGE';
  END IF;
END;
$$;

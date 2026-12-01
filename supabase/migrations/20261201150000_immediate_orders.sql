-- ============================================================================
-- Immediate orders (immediate boxes "Специални кутии")
-- Migration: 20261201150000_immediate_orders
--
-- Turns a reservation into a real order:
--  1. Two new order types, 'immediate-self-pick' and 'immediate-staff-pick'
--     ("ships on its own, without a delivery cycle").
--  2. New order columns: the edition, the ship-by / deliver-by dates and a
--     snapshot of the tier's slots and the edition's product limit.
--  3. order_items: the item lines of an immediate order (a snapshot of the
--     product at order time, never updated from the product later).
--  4. create_immediate_order(): writes the order, its item lines, the stock
--     movements, the consumed reservation and the status history in ONE
--     transaction, under the global inventory advisory lock.
--  5. A trigger that gives the stock of a cancelled immediate order back, once
--     per item line, and a trigger that refuses any status change of a
--     cancelled immediate order (a stale update must not reopen an order whose
--     stock was already returned).
--
-- Lock order (see 00-overview): the advisory lock first, always. Nothing here
-- does SELECT ... FOR UPDATE on an orders row while holding it: an UPDATE of
-- orders holds the row lock while the restock trigger waits for the advisory
-- lock, so the other direction would deadlock.
-- ============================================================================

-- ---------- 1. Order types ----------

ALTER TABLE orders DROP CONSTRAINT valid_order_type;
ALTER TABLE orders ADD CONSTRAINT valid_order_type CHECK (
  order_type IN (
    'subscription', 'onetime-mystery', 'onetime-revealed', 'direct',
    'immediate-self-pick', 'immediate-staff-pick'
  )
);

COMMENT ON COLUMN orders.order_type IS 'Order origin: subscription (auto-generated), onetime-mystery (ships with cycle batch), onetime-revealed (ships ASAP, past cycle contents), direct (legacy/standard), immediate-self-pick (special box, customer chose the items; ships on its own, no cycle), immediate-staff-pick (special box, staff choose the items later; ships on its own, no cycle)';

-- ---------- 2. Order columns ----------

ALTER TABLE orders
  ADD COLUMN edition_id UUID REFERENCES editions(id) ON DELETE SET NULL,
  ADD COLUMN ship_by_date DATE,
  ADD COLUMN deliver_by_date DATE,
  ADD COLUMN edition_slots JSONB,
  ADD COLUMN edition_product_ids UUID[];

COMMENT ON COLUMN orders.edition_id IS 'The special box (edition) an immediate order was placed on; SET NULL if the edition is deleted';
COMMENT ON COLUMN orders.ship_by_date IS 'Immediate orders: the last working day to hand the parcel to the courier';
COMMENT ON COLUMN orders.deliver_by_date IS 'Immediate orders: the working day by which the parcel must arrive (the promise made to the customer)';
COMMENT ON COLUMN orders.edition_slots IS 'Immediate orders: snapshot of the tier''s slots at order time [{ category_id, category_name, quantity, is_sized }]';
COMMENT ON COLUMN orders.edition_product_ids IS 'Immediate orders: snapshot of the edition''s product limit list at order time; NULL = every active product in the slot categories';

CREATE INDEX idx_orders_ship_by_date ON orders(ship_by_date) WHERE ship_by_date IS NOT NULL;

-- ---------- 3. order_items ----------

CREATE TABLE order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  variant_id UUID REFERENCES inventory_variants(id) ON DELETE SET NULL,
  product_id UUID REFERENCES inventory_products(id) ON DELETE SET NULL,
  category_id UUID REFERENCES inventory_categories(id) ON DELETE SET NULL,
  -- Snapshot at order time; never updated from the product later
  category_name TEXT NOT NULL,
  product_name TEXT NOT NULL,
  variant_label TEXT NOT NULL DEFAULT '',
  size TEXT,
  colour_hex TEXT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  source TEXT NOT NULL CHECK (source IN ('customer', 'staff')),
  added_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  -- Set when the line's stock was returned on cancellation (once per line)
  restocked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE order_items IS 'Item lines of an immediate order. Names, label, size and colour are a snapshot at order time. source: customer (chosen in the wizard) or staff (assigned later)';
COMMENT ON COLUMN order_items.restocked_at IS 'Set when this line''s stock was returned on cancellation; each line is restocked at most once';

CREATE INDEX idx_order_items_order ON order_items(order_id);

ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY order_items_service ON order_items
  FOR ALL USING (auth.role() = 'service_role');

-- Only the server (service role) reads or writes item lines
REVOKE ALL ON order_items FROM PUBLIC, anon, authenticated;
GRANT ALL ON order_items TO service_role;

-- ---------- 4. create_immediate_order ----------
-- p_order: the order as the route built it (customer, address snapshot, box type,
-- prices, promo, delivery fee, edition_id, ship_by_date, deliver_by_date, notes)
-- plus "tier". Only a fixed list of keys is read; everything else keeps its
-- database default. Forced here: order_type, delivery_cycle_id = NULL, no
-- personalization; sizes, edition_slots and edition_product_ids come from the
-- reservation.
--
-- RESERVATION_NOT_FOUND: no active reservation of this token with this id,
--   edition and tier (for example another tab replaced it, or it was consumed).
-- SOLD_OUT:<variant ids, comma separated>: an item is no longer available or no
--   longer eligible as reserved. Nothing is written in either case.
-- An EXPIRED active reservation is still accepted: stock is checked again, with
-- the visitor's own reservation excluded.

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

COMMENT ON FUNCTION create_immediate_order IS 'Turns the token''s active reservation into an immediate-self-pick order in one transaction: order, item lines, stock movements, consumed reservation, status history. Raises RESERVATION_NOT_FOUND or SOLD_OUT:<variant ids>; then nothing is written.';

REVOKE ALL ON FUNCTION create_immediate_order(JSONB, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION create_immediate_order(JSONB, TEXT, UUID) TO service_role;

-- ---------- 5a. Restock on cancellation ----------
-- Each item line of a cancelled immediate order goes back to stock, once
-- (restocked_at). A refund after delivery does not restock. Runs inside the
-- statement that cancelled the order: if it fails, the cancellation fails.

CREATE OR REPLACE FUNCTION restock_cancelled_immediate_order()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item RECORD;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  -- Plain reads of order_items only; the orders row is never locked here
  FOR v_item IN
    SELECT oi.id, oi.variant_id, oi.quantity
    FROM order_items oi
    WHERE oi.order_id = NEW.id
      AND oi.variant_id IS NOT NULL
      AND oi.restocked_at IS NULL
    ORDER BY oi.variant_id, oi.id
    FOR UPDATE OF oi
  LOOP
    PERFORM record_inventory_movement(v_item.variant_id, v_item.quantity, 'cancellation', NULL, NEW.id, NULL);
    UPDATE order_items SET restocked_at = now() WHERE id = v_item.id;
  END LOOP;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION restock_cancelled_immediate_order IS 'Trigger: returns the stock of each not yet restocked item line of an immediate order that was just cancelled';

REVOKE ALL ON FUNCTION restock_cancelled_immediate_order() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trigger_orders_restock_on_cancel
  AFTER UPDATE OF status ON orders
  FOR EACH ROW
  WHEN (
    NEW.status = 'cancelled'
    AND OLD.status IS DISTINCT FROM 'cancelled'
    AND NEW.order_type IN ('immediate-self-pick', 'immediate-staff-pick')
  )
  EXECUTE FUNCTION restock_cancelled_immediate_order();

-- ---------- 5b. A cancelled immediate order never changes status ----------
-- updateOrderStatus reads the status and then updates it unconditionally, so a
-- stale concurrent update could otherwise reopen a cancelled, already restocked order.

CREATE OR REPLACE FUNCTION guard_cancelled_immediate_order_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'ORDER_CANCELLED';
END;
$$;

COMMENT ON FUNCTION guard_cancelled_immediate_order_status IS 'Trigger: refuses any status change of a cancelled immediate order (ORDER_CANCELLED)';

REVOKE ALL ON FUNCTION guard_cancelled_immediate_order_status() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trigger_orders_cancelled_immediate_guard
  BEFORE UPDATE OF status ON orders
  FOR EACH ROW
  WHEN (
    OLD.status = 'cancelled'
    AND NEW.status IS DISTINCT FROM OLD.status
    AND OLD.order_type IN ('immediate-self-pick', 'immediate-staff-pick')
  )
  EXECUTE FUNCTION guard_cancelled_immediate_order_status();

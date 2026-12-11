-- ============================================================================
-- Inventory reservations (immediate boxes "Специални кутии")
-- Migration: 20261201140000_create_inventory_reservations
--
-- While a customer goes from the "Избери сам" wizard to checkout, the chosen
-- items are reserved for a short time (15 minutes), all-or-nothing, keyed by a
-- random token kept in an httpOnly cookie (so guests work). One active
-- reservation per token: a new one releases the previous one.
--
-- A reservation NEVER changes stock: it writes no inventory_movements and does
-- not touch inventory_variants.quantity. Availability is computed on read:
--   available = quantity - items of active, unexpired reservations.
-- There is no cleanup job: an expired reservation simply stops counting.
--
-- The functions are invoker-rights and are called by the service role, which can
-- read the inventory tables. Every reserving function takes the global inventory
-- advisory lock first (the same lock record_inventory_movement takes), so a
-- check-then-write can never race with another reservation or a stock change.
-- Phase 9 later replaces inventory_category_availability on the same signature
-- (CREATE OR REPLACE) to also subtract the staff-pick capacity hold-back.
-- ============================================================================

-- ---------- inventory_reservations ----------

CREATE TABLE inventory_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token TEXT NOT NULL CHECK (char_length(btrim(token)) >= 1),
  edition_id UUID NOT NULL REFERENCES editions(id) ON DELETE CASCADE,
  tier TEXT NOT NULL CHECK (tier IN ('standard', 'premium')),
  size_upper TEXT,
  size_lower TEXT,
  -- Snapshot of the tier's slots at reservation time:
  -- [{ "category_id", "category_name", "quantity", "is_sized" }]
  edition_slots JSONB NOT NULL CHECK (jsonb_typeof(edition_slots) = 'array'),
  -- Snapshot of the edition's product limit list; NULL = no limit
  edition_product_ids UUID[],
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'consumed', 'released')),
  expires_at TIMESTAMPTZ NOT NULL,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE inventory_reservations IS 'Short-lived hold on stock for one box in the checkout hand-off; never changes quantity';
COMMENT ON COLUMN inventory_reservations.token IS 'Random token from the visitor''s httpOnly cookie; at most one active reservation per token';
COMMENT ON COLUMN inventory_reservations.edition_slots IS 'Snapshot of the tier''s slots when the reservation was made; the order uses this, not the current edition';
COMMENT ON COLUMN inventory_reservations.edition_product_ids IS 'Snapshot of the edition''s product limit list; NULL = every active product in the slot categories';
COMMENT ON COLUMN inventory_reservations.status IS 'active = counts against availability until expires_at; consumed = turned into an order; released = given back';

CREATE UNIQUE INDEX idx_inventory_reservations_active_token
  ON inventory_reservations(token) WHERE status = 'active';
CREATE INDEX idx_inventory_reservations_status_expires
  ON inventory_reservations(status, expires_at);
CREATE INDEX idx_inventory_reservations_edition ON inventory_reservations(edition_id);
CREATE INDEX idx_inventory_reservations_order ON inventory_reservations(order_id);

-- ---------- inventory_reservation_items ----------

CREATE TABLE inventory_reservation_items (
  reservation_id UUID NOT NULL REFERENCES inventory_reservations(id) ON DELETE CASCADE,
  variant_id UUID NOT NULL REFERENCES inventory_variants(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (reservation_id, variant_id)
);
COMMENT ON TABLE inventory_reservation_items IS 'Variants and quantities held by a reservation';

CREATE INDEX idx_inventory_reservation_items_variant ON inventory_reservation_items(variant_id);

-- ---------- Row level security ----------

ALTER TABLE inventory_reservations ENABLE ROW LEVEL SECURITY;
CREATE POLICY inventory_reservations_service ON inventory_reservations
  FOR ALL USING (auth.role() = 'service_role');

ALTER TABLE inventory_reservation_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY inventory_reservation_items_service ON inventory_reservation_items
  FOR ALL USING (auth.role() = 'service_role');

-- ---------- inventory_variant_availability ----------
-- Every variant with its stock, what unexpired active reservations hold and what
-- is left. Reservations of p_exclude_token are ignored, so a customer coming back
-- sees their own reserved items as available. Computed on read.

CREATE OR REPLACE FUNCTION inventory_variant_availability(p_exclude_token TEXT DEFAULT NULL)
RETURNS TABLE (variant_id UUID, quantity INTEGER, reserved INTEGER, available INTEGER)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT
    v.id,
    v.quantity,
    COALESCE(h.held, 0)::INTEGER,
    GREATEST(v.quantity - COALESCE(h.held, 0), 0)::INTEGER
  FROM inventory_variants v
  LEFT JOIN (
    SELECT i.variant_id AS held_variant_id, SUM(i.quantity) AS held
    FROM inventory_reservation_items i
    JOIN inventory_reservations r ON r.id = i.reservation_id
    WHERE r.status = 'active'
      AND r.expires_at > now()
      AND (p_exclude_token IS NULL OR r.token <> p_exclude_token)
    GROUP BY i.variant_id
  ) h ON h.held_variant_id = v.id;
$$;

COMMENT ON FUNCTION inventory_variant_availability IS 'Per variant: quantity, units held by unexpired active reservations (other than p_exclude_token) and available = quantity - reserved (never below 0). Computed on read.';

REVOKE ALL ON FUNCTION inventory_variant_availability(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION inventory_variant_availability(TEXT) TO service_role;

-- ---------- inventory_category_availability ----------
-- Units available per category: the sum of available over the active variants of
-- active products. p_exclude_order_id is not used yet: phase 9 subtracts the
-- staff-pick capacity hold-back here (excluding that order's own hold) with
-- CREATE OR REPLACE on this same signature, so no overload is ever created.

CREATE OR REPLACE FUNCTION inventory_category_availability(
  p_exclude_token TEXT DEFAULT NULL,
  p_exclude_order_id UUID DEFAULT NULL
)
RETURNS TABLE (category_id UUID, available INTEGER)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT p.category_id, COALESCE(SUM(a.available), 0)::INTEGER
  FROM inventory_variant_availability(p_exclude_token) a
  JOIN inventory_variants v ON v.id = a.variant_id AND v.is_active
  JOIN inventory_products p ON p.id = v.product_id AND p.is_active
  GROUP BY p.category_id;
$$;

COMMENT ON FUNCTION inventory_category_availability IS 'Per category: units available over active variants of active products (reservations of p_exclude_token ignored). p_exclude_order_id is reserved for the staff-pick hold-back (phase 9).';

REVOKE ALL ON FUNCTION inventory_category_availability(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION inventory_category_availability(TEXT, UUID) TO service_role;

-- ---------- reserve_inventory ----------
-- All-or-nothing reservation for one token.
-- p_items: [{ "variant_id": uuid, "quantity": int }]; duplicate variants are merged.
-- Raises EDITION_INACTIVE when the edition is off or missing, SOLD_OUT:<variant ids,
-- comma separated> when any variant has less available than asked (then nothing is
-- written, including the release of the token's previous reservation).
-- The caller (TypeScript) has already checked the box structure against the
-- edition; this function only guarantees the stock.

CREATE OR REPLACE FUNCTION reserve_inventory(
  p_token TEXT,
  p_edition_id UUID,
  p_tier TEXT,
  p_size_upper TEXT,
  p_size_lower TEXT,
  p_edition_slots JSONB,
  p_edition_product_ids UUID[],
  p_items JSONB,
  p_ttl_minutes INTEGER DEFAULT 15
) RETURNS inventory_reservations
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_active BOOLEAN;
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

  -- Read the edition's switch under a share lock, so a concurrent switch-off is
  -- either seen here or waits for this reservation to commit
  SELECT is_active INTO v_active FROM editions WHERE id = p_edition_id FOR SHARE;
  IF NOT FOUND OR NOT v_active THEN
    RAISE EXCEPTION 'EDITION_INACTIVE';
  END IF;

  -- One active reservation per token: give the previous one back (also when it
  -- has expired but was never closed). Rolled back together with everything
  -- else if the new one cannot be made.
  UPDATE inventory_reservations
  SET status = 'released'
  WHERE token = p_token AND status = 'active';

  -- Variants with less available than asked (this token's old reservation is
  -- already released, so it does not count against it). A variant that does
  -- not exist counts as sold out.
  SELECT string_agg(it.variant_id::TEXT, ',' ORDER BY it.variant_id)
  INTO v_sold_out
  FROM (
    SELECT (e->>'variant_id')::UUID AS variant_id, SUM((e->>'quantity')::INTEGER) AS quantity
    FROM jsonb_array_elements(p_items) AS e
    GROUP BY 1
  ) it
  LEFT JOIN inventory_variant_availability(NULL) a ON a.variant_id = it.variant_id
  WHERE COALESCE(a.available, 0) < it.quantity;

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

COMMENT ON FUNCTION reserve_inventory IS 'All-or-nothing reservation for a token (one active per token, a new one releases the old). Raises EDITION_INACTIVE or SOLD_OUT:<variant ids>. Never changes stock or writes movements.';

REVOKE ALL ON FUNCTION reserve_inventory(TEXT, UUID, TEXT, TEXT, TEXT, JSONB, UUID[], JSONB, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION reserve_inventory(TEXT, UUID, TEXT, TEXT, TEXT, JSONB, UUID[], JSONB, INTEGER) TO service_role;

-- ---------- release_inventory_reservation ----------
-- Gives the token's active reservation back. No-op when there is none.

CREATE OR REPLACE FUNCTION release_inventory_reservation(p_token TEXT)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  UPDATE inventory_reservations
  SET status = 'released'
  WHERE token = p_token AND status = 'active';
END;
$$;

COMMENT ON FUNCTION release_inventory_reservation IS 'Releases the active reservation of a token (no-op when none)';

REVOKE ALL ON FUNCTION release_inventory_reservation(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION release_inventory_reservation(TEXT) TO service_role;

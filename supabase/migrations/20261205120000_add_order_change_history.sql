-- ============================================================================
-- Order change history, guest edit codes and waybill reservations
-- Migration: 20261205120000_add_order_change_history
--
-- 1. order_changes: one row per kind of change made to an order (cancellation,
--    delivery, dietary and sizes, personalization, notes, contact), with the
--    author and the old/new values. Staff mark customer changes as reviewed.
-- 2. order_guest_codes / order_guest_sessions: one-time codes sent to a guest
--    order's email and the short unlock that a correct code grants.
-- 3. orders.speedy_shipment_started_at: set while a waybill is being created,
--    so delivery edits and cancellations cannot race with the Speedy call.
-- 4. apply_order_change(): saves an edit and its history rows in one
--    transaction, only while the order is still editable and unchanged.
-- ============================================================================

-- ---------- 1. order_changes ----------

CREATE TABLE order_changes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  change_type TEXT NOT NULL CHECK (change_type IN (
    'cancellation', 'delivery', 'dietary_sizes', 'personalization', 'notes', 'contact'
  )),
  -- Display lines as shown to the customer and staff: [{ label, old, new }]
  lines JSONB NOT NULL DEFAULT '[]'::jsonb,
  old_values JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_values JSONB NOT NULL DEFAULT '{}'::jsonb,
  author_type TEXT NOT NULL CHECK (author_type IN ('guest', 'customer', 'staff')),
  author_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  -- Copied at the time of the change, so they stay correct if the order or account changes later
  author_name TEXT NOT NULL,
  author_email TEXT NOT NULL,
  -- Set when the same change was also applied to the order's subscription
  applied_to_subscription_id UUID REFERENCES subscriptions(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT order_changes_guest_has_no_account CHECK (author_type <> 'guest' OR author_user_id IS NULL)
);

COMMENT ON TABLE order_changes IS 'Changes made to orders after checkout (customer, guest or staff), reviewed by staff';

CREATE INDEX idx_order_changes_order_id ON order_changes(order_id);
CREATE INDEX idx_order_changes_unreviewed ON order_changes(created_at) WHERE reviewed_at IS NULL;

ALTER TABLE order_changes ENABLE ROW LEVEL SECURITY;

CREATE POLICY order_changes_service_role ON order_changes
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT ALL ON order_changes TO service_role;

-- ---------- 2. Guest edit codes and unlocks ----------

CREATE TABLE order_guest_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  code TEXT NOT NULL CHECK (code ~ '^\d{6}$'),
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE order_guest_codes IS 'One-time codes emailed to a guest order''s address before the guest may change or cancel it';

CREATE INDEX idx_order_guest_codes_order ON order_guest_codes(order_id, created_at DESC);

ALTER TABLE order_guest_codes ENABLE ROW LEVEL SECURITY;

CREATE POLICY order_guest_codes_service_role ON order_guest_codes
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT ALL ON order_guest_codes TO service_role;

CREATE TABLE order_guest_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  -- SHA-256 of the random value kept in the guest's cookie
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE order_guest_sessions IS 'Short unlocks granted to a guest browser after a correct order code';

CREATE INDEX idx_order_guest_sessions_order ON order_guest_sessions(order_id);

ALTER TABLE order_guest_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY order_guest_sessions_service_role ON order_guest_sessions
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT ALL ON order_guest_sessions TO service_role;

-- ---------- 3. Waybill reservation ----------

ALTER TABLE orders ADD COLUMN speedy_shipment_started_at TIMESTAMPTZ;

COMMENT ON COLUMN orders.speedy_shipment_started_at IS
  'Set while a Speedy waybill is being created for the order; cleared when it is saved or the attempt fails. Older than 15 minutes counts as abandoned.';

-- ---------- 4. apply_order_change() ----------

CREATE OR REPLACE FUNCTION apply_order_change(
  p_order_id UUID,
  p_expected_updated_at TIMESTAMPTZ,
  p_updates JSONB,
  p_changes JSONB,
  p_requires_no_shipment BOOLEAN DEFAULT false,
  p_personalization_token UUID DEFAULT NULL
)
RETURNS SETOF orders
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_row orders;
  v_new orders;
BEGIN
  SELECT * INTO v_row FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_row.status NOT IN ('pending', 'confirmed') THEN
    RETURN;
  END IF;

  IF v_row.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RETURN;
  END IF;

  IF p_requires_no_shipment AND (
    v_row.speedy_waybill_id IS NOT NULL
    OR (v_row.speedy_shipment_started_at IS NOT NULL
        AND v_row.speedy_shipment_started_at > NOW() - INTERVAL '15 minutes')
  ) THEN
    RETURN;
  END IF;

  IF p_personalization_token IS NOT NULL AND (
    v_row.personalization_token IS DISTINCT FROM p_personalization_token
    OR v_row.personalization_token_expires_at IS NULL
    OR v_row.personalization_token_expires_at < NOW()
  ) THEN
    RETURN;
  END IF;

  -- Keys missing from p_updates keep the current value
  v_new := jsonb_populate_record(v_row, COALESCE(p_updates, '{}'::jsonb));

  UPDATE orders SET
    customer_first_name = v_new.customer_first_name,
    customer_last_name = v_new.customer_last_name,
    customer_phone = v_new.customer_phone,
    shipping_address = v_new.shipping_address,
    address_id = v_new.address_id,
    delivery_method = v_new.delivery_method,
    delivery_fee_eur = v_new.delivery_fee_eur,
    wants_personalization = v_new.wants_personalization,
    sports = v_new.sports,
    sport_other = v_new.sport_other,
    colors = v_new.colors,
    flavors = v_new.flavors,
    flavor_other = v_new.flavor_other,
    dietary = v_new.dietary,
    dietary_other = v_new.dietary_other,
    size_upper = v_new.size_upper,
    size_lower = v_new.size_lower,
    additional_notes = v_new.additional_notes,
    personalization_token = v_new.personalization_token,
    personalization_token_expires_at = v_new.personalization_token_expires_at
  WHERE id = p_order_id
  RETURNING * INTO v_new;

  INSERT INTO order_changes (
    order_id, change_type, lines, old_values, new_values,
    author_type, author_user_id, author_name, author_email, applied_to_subscription_id
  )
  SELECT
    p_order_id,
    c->>'change_type',
    COALESCE(c->'lines', '[]'::jsonb),
    COALESCE(c->'old_values', '{}'::jsonb),
    COALESCE(c->'new_values', '{}'::jsonb),
    c->>'author_type',
    NULLIF(c->>'author_user_id', '')::uuid,
    c->>'author_name',
    c->>'author_email',
    NULLIF(c->>'applied_to_subscription_id', '')::uuid
  FROM jsonb_array_elements(COALESCE(p_changes, '[]'::jsonb)) AS c;

  RETURN NEXT v_new;
END;
$$;

COMMENT ON FUNCTION apply_order_change IS
  'Save a customer/guest/staff edit and its order_changes rows atomically. Returns no row when the order is no longer editable, was changed since it was read, has a waybill (delivery edits), or the personalization token no longer matches.';

REVOKE EXECUTE ON FUNCTION apply_order_change(UUID, TIMESTAMPTZ, JSONB, JSONB, BOOLEAN, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION apply_order_change(UUID, TIMESTAMPTZ, JSONB, JSONB, BOOLEAN, UUID) TO service_role;

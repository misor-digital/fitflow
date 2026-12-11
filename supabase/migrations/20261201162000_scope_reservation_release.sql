-- ============================================================================
-- Scope the release of a reservation to one edition
-- Migration: 20261201162000_scope_reservation_release
--
-- release_inventory_reservation(p_token) released whichever reservation the token
-- held, so opening one edition's page could cancel a customer's checkout for
-- another edition. It now takes the edition: the token's active reservation is
-- released ONLY if it was made for that edition, otherwise nothing happens.
-- The signature changes, so the old function is dropped. The function stays
-- SECURITY DEFINER with a pinned search_path; EXECUTE for service_role only.
-- Returns whether a reservation was released.
-- ============================================================================

DROP FUNCTION IF EXISTS release_inventory_reservation(TEXT);

CREATE OR REPLACE FUNCTION release_inventory_reservation(p_token TEXT, p_edition_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_released INTEGER;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  UPDATE inventory_reservations
  SET status = 'released'
  WHERE token = p_token AND status = 'active' AND edition_id = p_edition_id;

  GET DIAGNOSTICS v_released = ROW_COUNT;
  RETURN v_released > 0;
END;
$$;

COMMENT ON FUNCTION release_inventory_reservation IS 'Releases the token''s active reservation only if it was made for p_edition_id; otherwise a no-op. Returns whether one was released.';

REVOKE ALL ON FUNCTION release_inventory_reservation(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION release_inventory_reservation(TEXT, UUID) TO service_role;

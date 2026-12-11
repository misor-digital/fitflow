-- Recoverable archive state for special-box pages.
ALTER TABLE editions
  ADD COLUMN archived_at TIMESTAMPTZ;

COMMENT ON COLUMN editions.archived_at IS 'When the edition was archived; archived editions are inactive and unavailable to customers';

CREATE OR REPLACE FUNCTION prevent_active_archived_edition()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.archived_at IS NOT NULL AND NEW.is_active THEN
    RAISE EXCEPTION 'EDITION_ARCHIVED';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trigger_editions_prevent_active_when_archived
  BEFORE INSERT OR UPDATE OF is_active, archived_at ON editions
  FOR EACH ROW
  EXECUTE FUNCTION prevent_active_archived_edition();

REVOKE ALL ON FUNCTION prevent_active_archived_edition() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION set_edition_archived(
  p_id UUID,
  p_archived BOOLEAN,
  p_expected_updated_at TIMESTAMPTZ DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_current TIMESTAMPTZ;
  v_archived_at TIMESTAMPTZ;
  v_result JSONB;
BEGIN
  -- Match reservation and order lock ordering; archive and checkout serialize cleanly.
  PERFORM pg_advisory_xact_lock(hashtext('fitflow_inventory'));

  SELECT updated_at, archived_at
  INTO v_current, v_archived_at
  FROM editions
  WHERE id = p_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'EDITION_NOT_FOUND';
  END IF;
  IF p_expected_updated_at IS NOT NULL AND v_current <> p_expected_updated_at THEN
    RAISE EXCEPTION 'STALE_EDITION';
  END IF;

  IF (v_archived_at IS NOT NULL) IS DISTINCT FROM p_archived THEN
    IF p_archived THEN
      UPDATE editions
      SET archived_at = now(), is_active = false
      WHERE id = p_id;

      UPDATE inventory_reservations
      SET status = 'released'
      WHERE edition_id = p_id AND status = 'active';
    ELSE
      UPDATE editions
      SET archived_at = NULL
      WHERE id = p_id;
    END IF;
  END IF;

  SELECT get_editions_full(p_id, NULL) -> 0 INTO v_result;
  RETURN v_result;
END;
$$;

COMMENT ON FUNCTION set_edition_archived IS 'Archives or restores an edition under the inventory and edition locks; archiving deactivates it and releases active reservations; restore leaves it inactive';

REVOKE ALL ON FUNCTION set_edition_archived(UUID, BOOLEAN, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION set_edition_archived(UUID, BOOLEAN, TIMESTAMPTZ) TO service_role;

-- ============================================================================
-- Immediate orders: guards
-- Migration: 20261201151000_immediate_orders_guards
--
-- Follow-up to 20261201150000_immediate_orders:
--  1. An immediate order can be cancelled only while it has not been handed to
--     the courier (pending, confirmed, processing). Cancelling gives its stock
--     back, so a stale cancellation that lands after the order shipped must not
--     be able to return the shipped items to sellable stock. The check is in the
--     BEFORE UPDATE OF status trigger, where OLD is the row as it really is under
--     the row lock, so it holds for every writer and every race
--     (ORDER_NOT_CANCELLABLE). A cancelled order still never changes status
--     again (ORDER_CANCELLED).
--  2. order_items is read-only for the service role. Item lines are written by
--     the SECURITY DEFINER functions (create_immediate_order, later the assign
--     function) and the restock trigger, which runs as the function owner; this
--     keeps the snapshot columns and the restocked_at marker safe from stray
--     backend writes.
-- ============================================================================

-- ---------- 1. Status guard ----------

CREATE OR REPLACE FUNCTION guard_cancelled_immediate_order_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.status = 'cancelled' THEN
    RAISE EXCEPTION 'ORDER_CANCELLED';
  END IF;

  IF NEW.status = 'cancelled' AND OLD.status NOT IN ('pending', 'confirmed', 'processing') THEN
    RAISE EXCEPTION 'ORDER_NOT_CANCELLABLE';
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION guard_cancelled_immediate_order_status IS 'Trigger on immediate orders: a cancelled order never changes status (ORDER_CANCELLED); an order can be cancelled only from pending, confirmed or processing (ORDER_NOT_CANCELLABLE)';

DROP TRIGGER trigger_orders_cancelled_immediate_guard ON orders;

CREATE TRIGGER trigger_orders_cancelled_immediate_guard
  BEFORE UPDATE OF status ON orders
  FOR EACH ROW
  WHEN (
    NEW.status IS DISTINCT FROM OLD.status
    AND OLD.order_type IN ('immediate-self-pick', 'immediate-staff-pick')
  )
  EXECUTE FUNCTION guard_cancelled_immediate_order_status();

-- ---------- 2. order_items: read-only for the service role ----------

REVOKE ALL ON order_items FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON order_items TO service_role;

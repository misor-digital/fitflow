-- ============================================================================
-- Immediate orders: allowed status transitions
-- Migration: 20261201152000_immediate_order_transitions
--
-- Follow-up to 20261201151000_immediate_orders_guards. The guard only stopped
-- changes out of 'cancelled' and cancelling after shipping. A delayed or stale
-- update could still move a shipped order backwards (for example
-- confirmed -> processing written after the order reached 'shipped') and so open
-- a later cancellation that returns shipped items to sellable stock.
--
-- For immediate orders the BEFORE UPDATE OF status trigger now enforces the same
-- transition table as lib/order/transitions.ts, on the real OLD row under the row
-- lock, so no writer can move an order backwards whatever it read:
--   pending -> confirmed | cancelled
--   confirmed -> processing | cancelled
--   processing -> shipped | cancelled
--   shipped -> delivered
--   delivered -> refunded
--   cancelled, refunded: nothing
-- A same-status update is a no-op and allowed. Errors:
--   ORDER_CANCELLED       the order is cancelled (never changes again)
--   ORDER_NOT_CANCELLABLE cancelling from shipped or later (would restock shipped items)
--   INVALID_TRANSITION    any other move that is not in the table
--
-- Every code path that sets an order status goes through updateOrderStatus
-- (admin status routes, bulk status, the two delivery confirmations and the
-- auto-confirm cron) and only makes one-step forward moves, so nothing needs a
-- skip. Speedy tracking only writes speedy_* columns.
-- ============================================================================

CREATE OR REPLACE FUNCTION guard_cancelled_immediate_order_status()
RETURNS TRIGGER
LANGUAGE plpgsql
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

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION guard_cancelled_immediate_order_status IS 'Trigger on immediate orders: only the forward transitions of lib/order/transitions.ts are allowed (INVALID_TRANSITION); a cancelled order never changes status (ORDER_CANCELLED); cancelling from shipped or later is refused (ORDER_NOT_CANCELLABLE)';

CREATE OR REPLACE FUNCTION transition_order_status(
  p_order_id UUID,
  p_new_status order_status,
  p_changed_by UUID,
  p_notes TEXT,
  p_expected_status order_status,
  p_require_no_shipment BOOLEAN
)
RETURNS SETOF orders
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_order orders;
  v_from_status order_status;
BEGIN
  SELECT * INTO v_order
  FROM orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  v_from_status := v_order.status;
  IF p_expected_status IS NOT NULL AND v_from_status <> p_expected_status THEN
    RETURN;
  END IF;

  IF p_require_no_shipment AND (
    v_order.speedy_waybill_id IS NOT NULL
    OR (
      v_order.speedy_shipment_started_at IS NOT NULL
      AND v_order.speedy_shipment_started_at > NOW() - INTERVAL '15 minutes'
    )
  ) THEN
    RETURN;
  END IF;

  UPDATE orders
  SET status = p_new_status,
      shipped_at = CASE
        WHEN p_new_status = 'shipped' THEN NOW()
        ELSE shipped_at
      END
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  INSERT INTO order_status_history (
    order_id, from_status, to_status, changed_by, notes
  ) VALUES (
    p_order_id, v_from_status, p_new_status, p_changed_by, p_notes
  );

  RETURN NEXT v_order;
END;
$$;

REVOKE EXECUTE ON FUNCTION transition_order_status(UUID, order_status, UUID, TEXT, order_status, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION transition_order_status(UUID, order_status, UUID, TEXT, order_status, BOOLEAN)
  TO service_role;

/**
 * Waybill reservations.
 *
 * Creating a waybill calls Speedy before the result can be saved, so a
 * database transaction cannot cover it. Instead the order is reserved first
 * (`speedy_shipment_started_at`), the waybill is built from the reserved row,
 * and the reservation is cleared when the waybill is saved or the attempt
 * fails. Customer delivery edits and cancellations are refused while a
 * reservation is active (see apply_order_change and updateOrderStatus).
 * A reservation left by a crashed request expires after
 * SHIPMENT_RESERVATION_MINUTES.
 */

import 'server-only';

import { supabaseAdmin } from '@/lib/supabase/admin';
import { SHIPMENT_RESERVATION_MINUTES } from '@/lib/order/changes';
import type { OrderRow } from '@/lib/supabase/types';

export interface ShipmentReservation {
  order: OrderRow;
  startedAt: string;
}

/** ISO time before which a reservation counts as abandoned. */
export function staleReservationBefore(now: number = Date.now()): string {
  return new Date(now - SHIPMENT_RESERVATION_MINUTES * 60_000).toISOString();
}

/**
 * Reserve an order for waybill creation. Returns the reserved row, or null
 * when the order already has a waybill, is cancelled or refunded, or another
 * request is creating its waybill.
 */
export async function reserveOrderForShipment(orderId: string): Promise<ShipmentReservation | null> {
  const startedAt = new Date().toISOString();
  const { data, error } = await supabaseAdmin
    .from('orders')
    .update({ speedy_shipment_started_at: startedAt })
    .eq('id', orderId)
    .is('speedy_waybill_id', null)
    .not('status', 'in', '(cancelled,refunded)')
    .or(`speedy_shipment_started_at.is.null,speedy_shipment_started_at.lt."${staleReservationBefore()}"`)
    .select('*')
    .maybeSingle();

  if (error) {
    console.error('Error reserving order for shipment:', error);
    throw new Error('Failed to reserve the order for shipment.');
  }
  return data ? { order: data as OrderRow, startedAt } : null;
}

/** Clear a reservation this request made (a newer one is left alone). */
export async function releaseShipmentReservation(reservation: ShipmentReservation): Promise<void> {
  const { error } = await supabaseAdmin
    .from('orders')
    .update({ speedy_shipment_started_at: null })
    .eq('id', reservation.order.id)
    .eq('speedy_shipment_started_at', reservation.startedAt);
  if (error) {
    console.error('Error releasing shipment reservation:', { orderId: reservation.order.id, error });
  }
}

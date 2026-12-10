import { type NextRequest, NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth/dal';
import { STAFF_MANAGEMENT_ROLES } from '@/lib/auth/permissions';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getOrderById, getOrderIdsWithItems, ORDER_NOT_ASSIGNED_MESSAGE } from '@/lib/data';
import { createWaybillForOrder, SpeedyApiError } from '@/lib/delivery/speedy';
import { bgnToEur } from '@/lib/delivery/speedy/config';
import { isValidYmd, todaySofia } from '@/lib/delivery/speedy/dates';
import { toOrderForShipment } from '@/lib/delivery/speedy/shipments';
import { reserveOrderForShipment, releaseShipmentReservation } from '@/lib/delivery/speedy/reservation';

/**
 * POST /api/admin/speedy/shipment
 *
 * Admin-only. Creates a Speedy waybill for a single order.
 * Body: { orderId: string, pickupDate?: 'YYYY-MM-DD', senderMode?: 'pickup' | 'dropoff' }
 * (senderMode defaults to the configured mode)
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    // 1. Auth check
    const session = await verifySession();
    if (!session || session.profile.user_type !== 'staff') {
      return NextResponse.json({ error: 'Неоторизиран достъп.' }, { status: 401 });
    }
    if (!session.profile.staff_role || !STAFF_MANAGEMENT_ROLES.has(session.profile.staff_role)) {
      return NextResponse.json({ error: 'Нямате достъп до тази операция.' }, { status: 403 });
    }

    // 2. Parse body
    const body = await request.json();
    const { orderId, pickupDate, senderMode } = body as {
      orderId?: string;
      pickupDate?: unknown;
      senderMode?: unknown;
    };

    if (!orderId || typeof orderId !== 'string') {
      return NextResponse.json({ error: 'Полето orderId е задължително.' }, { status: 400 });
    }

    if (pickupDate !== undefined && (!isValidYmd(pickupDate) || pickupDate < todaySofia())) {
      return NextResponse.json({ error: 'Невалидна дата за взимане.' }, { status: 400 });
    }

    if (senderMode !== undefined && senderMode !== 'pickup' && senderMode !== 'dropoff') {
      return NextResponse.json({ error: "senderMode трябва да е 'pickup' или 'dropoff'." }, { status: 400 });
    }

    // 3. Fetch order
    const order = await getOrderById(orderId);
    if (!order) {
      return NextResponse.json({ error: 'Поръчката не е намерена.' }, { status: 404 });
    }

    // Don't recreate if already has a waybill
    if (order.speedy_waybill_id) {
      return NextResponse.json(
        { error: `Поръчката вече има товарителница: ${order.speedy_waybill_id}` },
        { status: 409 },
      );
    }

    // Reserve the order so customer delivery edits and cancellations wait for the result
    const reservation = await reserveOrderForShipment(orderId);
    if (!reservation) {
      return NextResponse.json(
        { error: 'Товарителница за поръчката вече се създава, или поръчката е отказана.' },
        { status: 409 },
      );
    }

    // Staff-pick boxes cannot be sent before staff assign their contents.
    if (
      reservation.order.order_type === 'immediate-staff-pick' &&
      !(await getOrderIdsWithItems([reservation.order.id])).has(reservation.order.id)
    ) {
      await releaseShipmentReservation(reservation);
      return NextResponse.json({ error: ORDER_NOT_ASSIGNED_MESSAGE }, { status: 409 });
    }

    // 4. Create waybill via Speedy API, from the reserved (current) order data
    let result: Awaited<ReturnType<typeof createWaybillForOrder>>;
    try {
      result = await createWaybillForOrder(toOrderForShipment(reservation.order), {
        pickupDate: typeof pickupDate === 'string' ? pickupDate : undefined,
        senderMode,
      });
    } catch (error) {
      await releaseShipmentReservation(reservation);
      throw error;
    }

    // 6. Convert actual cost to EUR (Speedy returns BGN)
    const actualCostEur = result.actualCost.currency === 'BGN'
      ? bgnToEur(result.actualCost.total)
      : Math.round(result.actualCost.total * 100) / 100;

    // 7. Update order with waybill data and actual cost (ends the reservation)
    const { error: updateError } = await supabaseAdmin
      .from('orders')
      .update({
        speedy_waybill_id: result.waybillId,
        speedy_parcel_ids: result.parcelIds,
        speedy_created_at: new Date().toISOString(),
        speedy_status: 'created',
        speedy_sender_mode: result.senderMode,
        delivery_fee_actual_eur: actualCostEur,
        speedy_shipment_started_at: null,
      })
      .eq('id', orderId);

    if (updateError) {
      console.error('Failed to update order with waybill data:', updateError);
      return NextResponse.json({
        ...result,
        actualCostEur,
        warning: 'Товарителницата е създадена, но записът в базата не е обновен.',
      });
    }

    return NextResponse.json({ ...result, actualCostEur });
  } catch (error) {
    console.error('Speedy shipment creation error:', error);

    if (error instanceof SpeedyApiError) {
      return NextResponse.json(
        { error: `Speedy API грешка: ${error.message}`, details: error.responseBody },
        { status: 502 },
      );
    }

    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Грешка при създаване на товарителница.' },
      { status: 500 },
    );
  }
}

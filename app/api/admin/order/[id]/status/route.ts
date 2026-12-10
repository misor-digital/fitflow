import { NextRequest, NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth/dal';
import { ORDER_VIEW_ROLES } from '@/lib/auth/permissions';
import {
  updateOrderStatus,
  getOrderById,
  getOrderStatusHistory,
  OrderStatusConflictError,
  ORDER_CANCELLED_MESSAGE,
} from '@/lib/data';
import { revalidateDataTag, TAG_ORDERS } from '@/lib/data/cache-tags';
import type { OrderStatus } from '@/lib/supabase/types';
import { isValidTransition, isImmediateOrderType, ALLOWED_TRANSITIONS } from '@/lib/order';
import { cancelOrder } from '@/lib/order-edit/cancel';
import { staffAuthor } from '@/lib/order-edit/service';

// ============================================================================
// PATCH /api/admin/order/:id/status - Update order status
// ============================================================================

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    // 1. Verify session + role
    const session = await verifySession();
    if (!session || session.profile.user_type !== 'staff') {
      return NextResponse.json({ error: 'Неоторизиран достъп.' }, { status: 401 });
    }
    if (!session.profile.staff_role || !ORDER_VIEW_ROLES.has(session.profile.staff_role)) {
      return NextResponse.json({ error: 'Нямате достъп до тази операция.' }, { status: 403 });
    }

    // 2. Parse params + body
    const { id: orderId } = await params;
    const body = await request.json();
    const newStatus = body.status as OrderStatus;
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 1000) : null;

    // 3. Validate status value
    if (!newStatus || !Object.keys(ALLOWED_TRANSITIONS).includes(newStatus)) {
      return NextResponse.json(
        { error: 'Невалиден статус.' },
        { status: 400 },
      );
    }

    // 4. Get current order
    const order = await getOrderById(orderId);
    if (!order) {
      return NextResponse.json({ error: 'Поръчката не е намерена.' }, { status: 404 });
    }

    // 5. A cancelled immediate order never changes status again (its stock was already returned)
    if (order.status === 'cancelled' && isImmediateOrderType(order.order_type)) {
      return NextResponse.json({ error: ORDER_CANCELLED_MESSAGE }, { status: 409 });
    }

    // 5b. Validate transition
    if (!isValidTransition(order.status, newStatus)) {
      return NextResponse.json(
        {
          error: `Невалиден преход от "${order.status}" към "${newStatus}".`,
        },
        { status: 400 },
      );
    }

    // 6. Perform update
    let updated;
    if (newStatus === 'cancelled') {
      const result = await cancelOrder({ order, author: staffAuthor(session), notes: notes || null });
      if (!result.ok) {
        return NextResponse.json({ error: result.error }, { status: result.status });
      }
      updated = result.order;
    } else {
      // Pass the status validated above: an immediate order that moved on meanwhile is refused (409)
      updated = await updateOrderStatus(orderId, newStatus, session.userId, notes || null, order.status);
    }
    revalidateDataTag(TAG_ORDERS);

    return NextResponse.json({ success: true, order: updated });
  } catch (err) {
    if (err instanceof OrderStatusConflictError) {
      return NextResponse.json(
        { error: 'Статусът на поръчката беше променен междувременно. Презаредете страницата.' },
        { status: 409 },
      );
    }
    console.error('Error updating order status:', err);
    return NextResponse.json(
      { error: 'Грешка при обновяване на статуса.' },
      { status: 500 },
    );
  }
}

// ============================================================================
// GET /api/admin/order/:id/status - Get order status history
// ============================================================================

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    // 1. Verify session + role
    const session = await verifySession();
    if (!session || session.profile.user_type !== 'staff') {
      return NextResponse.json({ error: 'Неоторизиран достъп.' }, { status: 401 });
    }
    if (!session.profile.staff_role || !ORDER_VIEW_ROLES.has(session.profile.staff_role)) {
      return NextResponse.json({ error: 'Нямате достъп до тази операция.' }, { status: 403 });
    }

    // 2. Get history
    const { id: orderId } = await params;
    const history = await getOrderStatusHistory(orderId);

    return NextResponse.json({ history });
  } catch (err) {
    console.error('Error fetching order status history:', err);
    return NextResponse.json(
      { error: 'Грешка при зареждане на историята.' },
      { status: 500 },
    );
  }
}

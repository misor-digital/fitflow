import { type NextRequest, NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth/dal';
import { INVENTORY_MANAGE_ROLES } from '@/lib/auth/permissions';
import { getAssignableSlots, getOrderById, getOrderItems } from '@/lib/data';
import { isUuid } from '@/lib/editions/selection';

const NO_STORE = { 'Cache-Control': 'no-store' };

// ============================================================================
// GET /api/admin/order/:id/assignable - what staff can put into the box
// ============================================================================
// The slots from the order's snapshot and, per slot category, only the variants
// assign_order_items would accept, with how many are available. Roles:
// INVENTORY_MANAGE_ROLES.

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const session = await verifySession();
    if (!session || session.profile.user_type !== 'staff') {
      return NextResponse.json({ error: 'Неоторизиран достъп.' }, { status: 401, headers: NO_STORE });
    }
    if (!session.profile.staff_role || !INVENTORY_MANAGE_ROLES.has(session.profile.staff_role)) {
      return NextResponse.json({ error: 'Нямате достъп до тази операция.' }, { status: 403, headers: NO_STORE });
    }

    const { id: orderId } = await params;
    if (!isUuid(orderId)) {
      return NextResponse.json({ error: 'Невалиден идентификатор.' }, { status: 400, headers: NO_STORE });
    }

    const order = await getOrderById(orderId);
    if (!order) {
      return NextResponse.json({ error: 'Поръчката не е намерена.' }, { status: 404, headers: NO_STORE });
    }
    const assignable =
      order.order_type === 'immediate-staff-pick' &&
      ['pending', 'confirmed', 'processing'].includes(order.status) &&
      (await getOrderItems(orderId)).length === 0;
    if (!assignable) {
      return NextResponse.json(
        { error: 'Тази поръчка не може да бъде подредена.' },
        { status: 409, headers: NO_STORE },
      );
    }

    const slots = await getAssignableSlots(order);
    return NextResponse.json(
      {
        slots,
        sizeUpper: order.size_upper,
        sizeLower: order.size_lower,
        comment: order.additional_notes,
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    console.error('Error loading assignable items:', err);
    return NextResponse.json(
      { error: 'Грешка при зареждане на продуктите.' },
      { status: 500, headers: NO_STORE },
    );
  }
}

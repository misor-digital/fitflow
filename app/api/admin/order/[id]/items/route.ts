import { type NextRequest, NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth/dal';
import { INVENTORY_MANAGE_ROLES } from '@/lib/auth/permissions';
import {
  assignOrderItems,
  AssignItemsError,
  describeVariants,
  getOrderById,
} from '@/lib/data';
import { revalidateDataTag, TAG_ORDERS } from '@/lib/data/cache-tags';
import { isUuid } from '@/lib/editions/selection';
import { formatVariantName } from '@/lib/editions/wizard';
import { MAX_BOX_ITEMS } from '@/lib/editions/tiers';

const NOT_ASSIGNABLE_MESSAGE = 'Тази поръчка не може да бъде подредена.';
const INCOMPLETE_MESSAGE = 'Попълнете всички места в кутията.';
const INVALID_BODY_MESSAGE = 'Невалиден формат на заявката.';

/** A box holds at most MAX_BOX_ITEMS units, so it never takes more lines than that. */
const MAX_ITEMS = MAX_BOX_ITEMS;
const MAX_ITEM_QUANTITY = 1000;

// ============================================================================
// POST /api/admin/order/:id/items - assign the items of a "Остави избора на нас" order
// ============================================================================
// Staff fill every slot of the order from stock; the stock is taken now (one
// `assignment` movement per variant). Roles: INVENTORY_MANAGE_ROLES.

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    // 1. Session + role
    const session = await verifySession();
    if (!session || session.profile.user_type !== 'staff') {
      return NextResponse.json({ error: 'Неоторизиран достъп.' }, { status: 401 });
    }
    if (!session.profile.staff_role || !INVENTORY_MANAGE_ROLES.has(session.profile.staff_role)) {
      return NextResponse.json({ error: 'Нямате достъп до тази операция.' }, { status: 403 });
    }

    // 2. Params + body
    const { id: orderId } = await params;
    if (!isUuid(orderId)) {
      return NextResponse.json({ error: 'Невалиден идентификатор.' }, { status: 400 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
    }
    const rawItems =
      typeof body === 'object' && body !== null && !Array.isArray(body)
        ? (body as Record<string, unknown>).items
        : undefined;
    if (!Array.isArray(rawItems) || rawItems.length > MAX_ITEMS) {
      return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
    }

    const items: Array<{ variantId: string; quantity: number }> = [];
    for (const entry of rawItems as unknown[]) {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
      }
      const { variantId, quantity } = entry as Record<string, unknown>;
      if (
        typeof variantId !== 'string' ||
        !isUuid(variantId) ||
        typeof quantity !== 'number' ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > MAX_ITEM_QUANTITY
      ) {
        return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
      }
      items.push({ variantId: variantId.toLowerCase(), quantity });
    }

    // 3. The order
    const order = await getOrderById(orderId);
    if (!order) {
      return NextResponse.json({ error: 'Поръчката не е намерена.' }, { status: 404 });
    }

    // 4. Assign (all or nothing, under the inventory lock)
    try {
      const assigned = await assignOrderItems(orderId, items, session.userId);
      revalidateDataTag(TAG_ORDERS);
      return NextResponse.json({ success: true, items: assigned });
    } catch (err) {
      if (err instanceof AssignItemsError) {
        if (err.code === 'NOT_ASSIGNABLE') {
          return NextResponse.json({ error: NOT_ASSIGNABLE_MESSAGE }, { status: 409 });
        }
        if (err.code === 'INVALID_ITEMS') {
          return NextResponse.json({ error: INCOMPLETE_MESSAGE }, { status: 400 });
        }
        const gone = await describeVariants(err.variantIds);
        const names = gone.map((v) => formatVariantName(v)).filter(Boolean).join(', ');
        return NextResponse.json(
          {
            error: names
              ? `Някои продукти вече не са налични: ${names}.`
              : 'Някои продукти вече не са налични.',
          },
          { status: 409 },
        );
      }
      throw err;
    }
  } catch (err) {
    console.error('Error assigning order items:', err);
    return NextResponse.json({ error: 'Грешка при подреждането на кутията.' }, { status: 500 });
  }
}

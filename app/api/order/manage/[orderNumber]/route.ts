/**
 * /api/order/manage/:orderNumber - A customer's own changes to an order.
 *
 * Allowed for the logged-in owner, or a guest whose browser was unlocked
 * with a one-time code (see /api/order/guest-access).
 *
 * GET   - The editable view of the order.
 * PATCH - Preview (dryRun) or save one section:
 *         { section: 'preferences' | 'contact' | 'delivery', values,
 *           expectedUpdatedAt, applyToSubscription?, dryRun? }
 */

import { NextResponse, type NextRequest } from 'next/server';
import { checkRateLimit } from '@/lib/utils/rateLimit';
import { ORDER_CHANGE_TYPE_LABELS } from '@/lib/order';
import { buildOrderManageView, resolveOrderAccess } from '@/lib/order-edit/access';
import {
  canCarryOver,
  editFailure,
  getCarryOverSubscription,
  isEditFailure,
  orderCustomerAuthor,
  readEditInput,
  saveOrderEdit,
  type EditSection,
} from '@/lib/order-edit/service';
import type { OrderEditPreview } from '@/lib/order-edit/types';

const SECTIONS: readonly EditSection[] = ['preferences', 'contact', 'delivery'];

const NO_ACCESS = { error: 'Поръчката не е намерена или нямаш достъп до нея.' };

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ orderNumber: string }> },
): Promise<NextResponse> {
  try {
    const { orderNumber } = await params;
    const access = await resolveOrderAccess(orderNumber);
    if (!access) return NextResponse.json(NO_ACCESS, { status: 404 });
    const order = await buildOrderManageView(access);
    return NextResponse.json({
      order,
      ...(access.mode === 'guest' && {
        sessionExpiresInMs: Math.max(0, new Date(access.sessionExpiresAt).getTime() - Date.now()),
      }),
    });
  } catch (error) {
    console.error('Error loading order for editing:', error);
    return NextResponse.json({ error: 'Възникна грешка. Моля, опитайте отново.' }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ orderNumber: string }> },
): Promise<NextResponse> {
  try {
    const { orderNumber } = await params;
    const access = await resolveOrderAccess(orderNumber);
    if (!access) return NextResponse.json(NO_ACCESS, { status: 404 });
    const { order } = access;

    if (!(await checkRateLimit(`order_manage:${order.id}`, 20, 60))) {
      return NextResponse.json(
        { error: 'Твърде много заявки. Моля, опитайте по-късно.' },
        { status: 429 },
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const section = body?.section as EditSection;
    const values = body?.values;
    if (!body || !SECTIONS.includes(section) || !values || typeof values !== 'object' || Array.isArray(values)) {
      return NextResponse.json({ error: 'Невалиден формат на заявката.' }, { status: 400 });
    }

    // The customer saw this version of the order; a newer one must be reloaded first.
    if (typeof body.expectedUpdatedAt !== 'string'
      || new Date(body.expectedUpdatedAt).getTime() !== new Date(order.updated_at).getTime()) {
      const failure = editFailure('conflict');
      return NextResponse.json({ error: failure.error }, { status: failure.status });
    }

    const after = await readEditInput(section, values as Record<string, unknown>, order, access.userId);
    if (isEditFailure(after)) {
      return NextResponse.json({ error: after.error, errors: after.errors }, { status: after.status });
    }

    const subscription = await getCarryOverSubscription(order, access.userId);
    const dryRun = body.dryRun === true;
    const result = await saveOrderEdit({
      order,
      after,
      author: orderCustomerAuthor(order, access.mode),
      subscription: body.applyToSubscription === true ? subscription : null,
      dryRun,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error, errors: result.errors }, { status: result.status });
    }

    const preview: OrderEditPreview = {
      changes: result.changes.map((c) => ({ type: c.type, typeLabel: ORDER_CHANGE_TYPE_LABELS[c.type], lines: c.lines })),
      totalBefore: result.totalBefore,
      totalAfter: result.totalAfter,
      subscriptionOffered: Boolean(subscription) && canCarryOver(result.changes),
      subscriptionNumber: subscription?.subscription_number ?? null,
    };

    if (dryRun) return NextResponse.json({ preview });

    const message = result.subscriptionUpdated === false
      ? 'Поръчката е променена, но абонаментът не можа да се обнови. Промени го от страницата на абонамента.'
      : result.subscriptionUpdated
        ? 'Поръчката и абонаментът са променени.'
        : 'Поръчката е променена.';

    return NextResponse.json({
      success: true,
      message,
      preview,
      subscriptionUpdated: result.subscriptionUpdated,
      order: await buildOrderManageView({ ...access, order: result.order }),
    });
  } catch (error) {
    console.error('Error changing order:', error);
    return NextResponse.json({ error: 'Възникна грешка. Моля, опитайте отново.' }, { status: 500 });
  }
}

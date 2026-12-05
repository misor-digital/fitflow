/**
 * POST /api/order/guest-access - Email a one-time code for a guest order.
 *
 * Body: { orderNumber, email }. The code lets the guest change or cancel the
 * order from the tracking page (see ./verify). Orders that belong to an
 * account are changed from the account instead.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { headers } from 'next/headers';
import { getOrderByNumberAndEmail } from '@/lib/data';
import { countGuestCodesSince, createGuestCode } from '@/lib/data/order-changes';
import { isValidEmail } from '@/lib/catalog';
import { isOrderEditable } from '@/lib/order';
import { checkRateLimit } from '@/lib/utils/rateLimit';
import { ORDER_NUMBER_REGEX } from '@/lib/order-edit/access';
import { EDIT_ERRORS } from '@/lib/order-edit/service';
import { sendOrderEditCodeEmail } from '@/lib/order-edit/notifications';

/** Codes per order per 15 minutes. */
const MAX_CODES_PER_ORDER = 3;

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const ip = (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
    if (!(await checkRateLimit(`order_edit_code_ip:${ip}`, 5, 900))) {
      return NextResponse.json(
        { error: 'Твърде много опити. Моля, опитайте след 15 минути.' },
        { status: 429 },
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const orderNumber = typeof body?.orderNumber === 'string' ? body.orderNumber.trim().toUpperCase() : '';
    const email = typeof body?.email === 'string' ? body.email.trim() : '';
    if (!ORDER_NUMBER_REGEX.test(orderNumber) || !isValidEmail(email)) {
      return NextResponse.json({ error: 'Моля, въведете валидни данни.' }, { status: 400 });
    }

    const order = await getOrderByNumberAndEmail(orderNumber, email);
    if (!order) {
      return NextResponse.json({ error: 'Поръчка с тези данни не е намерена.' }, { status: 404 });
    }
    if (order.user_id) {
      return NextResponse.json(
        { error: 'Поръчката е направена от профил. Влез в профила си, за да я промениш.' },
        { status: 409 },
      );
    }
    if (!isOrderEditable(order.status)) {
      return NextResponse.json({ error: EDIT_ERRORS.not_editable.error }, { status: 409 });
    }

    const since = new Date(Date.now() - 15 * 60_000);
    if ((await countGuestCodesSince(order.id, since)) >= MAX_CODES_PER_ORDER) {
      return NextResponse.json(
        { error: 'Вече изпратихме няколко кода. Моля, опитайте след 15 минути.' },
        { status: 429 },
      );
    }

    const code = await createGuestCode(order.id);
    // A failed send is logged; the guest can ask for a new code.
    await sendOrderEditCodeEmail(order, code);

    return NextResponse.json({
      success: true,
      message: 'Изпратихме 6-цифрен код на имейла, с който е направена поръчката.',
    });
  } catch (error) {
    console.error('Error sending order edit code:', error);
    return NextResponse.json({ error: 'Възникна грешка. Моля, опитайте отново.' }, { status: 500 });
  }
}

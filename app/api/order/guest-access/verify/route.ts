/**
 * POST /api/order/guest-access/verify - Check a guest's one-time code.
 *
 * Body: { orderNumber, email, code }. A correct code unlocks this order in
 * this browser for a short time (httpOnly cookie per order).
 */

import { NextResponse, type NextRequest } from 'next/server';
import { headers } from 'next/headers';
import { getOrderByNumberAndEmail } from '@/lib/data';
import { createGuestSession, verifyGuestCode } from '@/lib/data/order-changes';
import { isValidEmail } from '@/lib/catalog';
import { checkRateLimit } from '@/lib/utils/rateLimit';
import { GUEST_COOKIE_OPTIONS, ORDER_NUMBER_REGEX, guestCookieName } from '@/lib/order-edit/access';

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const ip = (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
    if (!(await checkRateLimit(`order_edit_verify_ip:${ip}`, 10, 900))) {
      return NextResponse.json(
        { error: 'Твърде много опити. Моля, опитайте след 15 минути.' },
        { status: 429 },
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const orderNumber = typeof body?.orderNumber === 'string' ? body.orderNumber.trim().toUpperCase() : '';
    const email = typeof body?.email === 'string' ? body.email.trim() : '';
    const code = typeof body?.code === 'string' ? body.code.trim() : '';
    if (!ORDER_NUMBER_REGEX.test(orderNumber) || !isValidEmail(email) || !/^\d{6}$/.test(code)) {
      return NextResponse.json({ error: 'Моля, въведете валидни данни.' }, { status: 400 });
    }

    const order = await getOrderByNumberAndEmail(orderNumber, email);
    if (!order || order.user_id) {
      return NextResponse.json({ error: 'Поръчка с тези данни не е намерена.' }, { status: 404 });
    }

    const result = await verifyGuestCode(order.id, code);
    if (result === 'expired') {
      return NextResponse.json(
        { error: 'Кодът е изтекъл или е въведен грешно твърде много пъти. Поискай нов код.' },
        { status: 410 },
      );
    }
    if (result === 'invalid') {
      return NextResponse.json({ error: 'Грешен код. Опитай отново.' }, { status: 400 });
    }

    const session = await createGuestSession(order.id);
    const response = NextResponse.json({ success: true });
    response.cookies.set(guestCookieName(order.id), session.token, GUEST_COOKIE_OPTIONS);
    return response;
  } catch (error) {
    console.error('Error verifying order edit code:', error);
    return NextResponse.json({ error: 'Възникна грешка. Моля, опитайте отново.' }, { status: 500 });
  }
}

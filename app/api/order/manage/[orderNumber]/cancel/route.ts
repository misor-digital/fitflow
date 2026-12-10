/**
 * POST /api/order/manage/:orderNumber/cancel - The customer cancels their order.
 *
 * Allowed for the logged-in owner, or a guest unlocked with a one-time code,
 * while the order is pending or confirmed and has no waybill.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { checkRateLimit } from '@/lib/utils/rateLimit';
import { buildOrderManageView, resolveOrderAccess } from '@/lib/order-edit/access';
import { cancelOrder } from '@/lib/order-edit/cancel';
import { orderCustomerAuthor } from '@/lib/order-edit/service';

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ orderNumber: string }> },
): Promise<NextResponse> {
  try {
    const { orderNumber } = await params;
    const access = await resolveOrderAccess(orderNumber);
    if (!access) {
      return NextResponse.json({ error: 'Поръчката не е намерена или нямаш достъп до нея.' }, { status: 404 });
    }

    if (!(await checkRateLimit(`order_cancel:${access.order.id}`, 5, 60))) {
      return NextResponse.json({ error: 'Твърде много заявки. Моля, опитайте по-късно.' }, { status: 429 });
    }

    const result = await cancelOrder({
      order: access.order,
      author: orderCustomerAuthor(access.order, access.mode),
    });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({
      success: true,
      message: 'Поръчката е отказана. Изпратихме потвърждение на имейла от поръчката.',
      order: await buildOrderManageView({ ...access, order: result.order }, null),
    });
  } catch (error) {
    console.error('Error cancelling order:', error);
    return NextResponse.json({ error: 'Възникна грешка. Моля, опитайте отново.' }, { status: 500 });
  }
}

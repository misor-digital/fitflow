import { type NextRequest, NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth/dal';
import { STAFF_MANAGEMENT_ROLES } from '@/lib/auth/permissions';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getConfiguredSenderMode, getSpeedyPickupDefaults } from '@/lib/delivery/speedy/config';
import { IMMEDIATE_ORDER_TYPES, IMMEDIATE_SCOPE } from '@/lib/order/immediate';

const DISPATCH_COLUMNS =
  'id, order_number, user_id, customer_first_name, customer_last_name, delivery_method, shipping_address, speedy_waybill_id, speedy_parcel_ids, speedy_status, delivery_fee_eur, delivery_fee_actual_eur, speedy_sender_mode, speedy_pickup_request_id, speedy_pickup_requested_at, speedy_pickup_requests(pickup_date, pickup_period_from, pickup_period_to, status)';

/** The immediate scope adds the ship-by date, the order type and the number of item lines. */
const IMMEDIATE_DISPATCH_COLUMNS = `${DISPATCH_COLUMNS}, ship_by_date, order_type, order_items(count)`;

/** Immediate orders that are still to be sent: not cancelled, delivered or refunded */
const IMMEDIATE_FINISHED_STATUSES = '(cancelled,delivered,refunded)';

/** The API returns at most 1,000 rows per request, so the queue is read in pages */
const IMMEDIATE_PAGE_SIZE = 500;

/**
 * Every immediate order still to be sent, oldest ship-by date first. Read in
 * pages with a stable order (`id` breaks ties), so a long backlog is never cut off.
 */
async function fetchImmediateOrders() {
  const rows: unknown[] = [];
  const seen = new Set<string>();
  for (let from = 0; ; from += IMMEDIATE_PAGE_SIZE) {
    const { data, error } = await supabaseAdmin
      .from('orders')
      .select(IMMEDIATE_DISPATCH_COLUMNS)
      .in('order_type', [...IMMEDIATE_ORDER_TYPES])
      .not('status', 'in', IMMEDIATE_FINISHED_STATUSES)
      .order('ship_by_date', { ascending: true })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + IMMEDIATE_PAGE_SIZE - 1);
    if (error) return { data: null, error };

    const page = (data ?? []) as unknown as Array<{ id: string }>;
    for (const row of page) {
      // An order that changed while the pages were read can show up twice
      if (!seen.has(row.id)) {
        seen.add(row.id);
        rows.push(row);
      }
    }
    if (page.length < IMMEDIATE_PAGE_SIZE) return { data: rows, error: null };
  }
}

/**
 * GET /api/admin/speedy/dispatch?cycleId=xxx
 * GET /api/admin/speedy/dispatch?scope=immediate
 *
 * Admin-only. Fetch orders for the dispatch dashboard: the orders of a cycle, or
 * the immediate orders (special boxes, no cycle), oldest ship-by date first.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const session = await verifySession();
    if (!session || session.profile.user_type !== 'staff') {
      return NextResponse.json({ error: 'Неоторизиран достъп.' }, { status: 401 });
    }
    if (!session.profile.staff_role || !STAFF_MANAGEMENT_ROLES.has(session.profile.staff_role)) {
      return NextResponse.json({ error: 'Нямате достъп до тази операция.' }, { status: 403 });
    }

    const scope = request.nextUrl.searchParams.get('scope');
    if (scope !== null && scope !== IMMEDIATE_SCOPE) {
      return NextResponse.json({ error: 'Невалиден обхват.' }, { status: 400 });
    }

    const cycleId = request.nextUrl.searchParams.get('cycleId');
    if (!scope && !cycleId) {
      return NextResponse.json({ error: 'Параметърът cycleId е задължителен.' }, { status: 400 });
    }

    const { data, error } = scope
      ? await fetchImmediateOrders()
      : await supabaseAdmin
          .from('orders')
          .select(DISPATCH_COLUMNS)
          .eq('delivery_cycle_id', cycleId!)
          .neq('status', 'cancelled')
          .order('created_at', { ascending: true });

    if (error) {
      console.error('Failed to fetch dispatch orders:', error);
      // 42703 = unknown column, PGRST200 = unknown relationship → a migration has not been applied
      if (error.code === '42703' || error.code === 'PGRST200') {
        return NextResponse.json(
          { error: 'Базата данни не е обновена (липсва миграция). Изпълнете чакащите миграции в Supabase.' },
          { status: 500 },
        );
      }
      return NextResponse.json({ error: 'Грешка при извличане на поръчки.' }, { status: 500 });
    }

    const [senderMode, pickupDefaults] = await Promise.all([
      getConfiguredSenderMode(),
      getSpeedyPickupDefaults(),
    ]);

    // The item count comes back as `order_items: [{ count }]`; expose it as `items_count`
    const rows = (data ?? []) as unknown as Array<Record<string, unknown> & { order_items?: { count: number }[] }>;
    const orders = scope
      ? rows.map(({ order_items, ...row }) => ({ ...row, items_count: order_items?.[0]?.count ?? 0 }))
      : rows;

    return NextResponse.json({
      orders,
      senderMode,
      visitFeeEur: pickupDefaults.visitFeeEur,
    });
  } catch (error) {
    console.error('Dispatch API error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Server error' },
      { status: 500 },
    );
  }
}

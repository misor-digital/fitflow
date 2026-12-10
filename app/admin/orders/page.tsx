import { requireStaff } from '@/lib/auth';
import { INVENTORY_MANAGE_ROLES, ORDER_VIEW_ROLES } from '@/lib/auth/permissions';
import { getOrdersPaginated, getOrdersCount, getBoxTypeNames, getOptionLabels, getReminderCountsByOrders, getDeliveryCyclesForDropdown, getCurrentCycleId, getOrderItemsByOrders, getEditionNames } from '@/lib/data';
import { ORDER_STATUS_LABELS } from '@/lib/order/format';
import { IMMEDIATE_SCOPE, isImmediateOrderType } from '@/lib/order/immediate';
import { OrdersTable } from '@/components/admin/OrdersTable';
import { AdminHelpLink } from '@/components/admin/AdminHelpLink';
import { getUnreviewedChangesByOrders, getUnreviewedOrderChangeCounts } from '@/lib/data/order-changes';
import Link from 'next/link';
import type { Metadata } from 'next';
import type { OrderStatus } from '@/lib/supabase/types';

export const metadata: Metadata = {
  title: 'Поръчки | Администрация | FitFlow',
};

const PER_PAGE = 20;

interface OrdersPageProps {
  searchParams: Promise<{
    page?: string;
    status?: string;
    boxType?: string;
    search?: string;
    cycleId?: string;
  }>;
}

export default async function OrdersPage({ searchParams }: OrdersPageProps) {
  const session = await requireStaff([...ORDER_VIEW_ROLES]);
  // Assigning box contents needs the inventory management roles (also checked by the API)
  const canAssignItems = session.profile.staff_role
    ? INVENTORY_MANAGE_ROLES.has(session.profile.staff_role)
    : false;

  const params = await searchParams;
  const page = Math.max(1, parseInt(params.page ?? '1', 10) || 1);
  const status = params.status as OrderStatus | undefined;
  const boxType = params.boxType;
  const search = params.search?.trim();

  // Resolve cycle filter: default to current cycle, "all" means no filter
  let cycleId: string | undefined;
  let defaultCycleId: string | null = null;

  if (params.cycleId === 'all') {
    cycleId = undefined;
  } else if (params.cycleId) {
    cycleId = params.cycleId;
  } else {
    defaultCycleId = await getCurrentCycleId();
    cycleId = defaultCycleId ?? undefined;
  }

  const [
    { orders, total },
    totalAll,
    boxTypeNames,
    sportsLabels,
    colorsLabels,
    flavorsLabels,
    dietaryLabels,
    sizesLabels,
    cycleOptions,
  ] = await Promise.all([
    getOrdersPaginated(page, PER_PAGE, {
      status: status || undefined,
      boxType: boxType || undefined,
      search: search || undefined,
      cycleId,
    }),
    getOrdersCount(cycleId),
    getBoxTypeNames(),
    getOptionLabels('sports'),
    getOptionLabels('colors'),
    getOptionLabels('flavors'),
    getOptionLabels('dietary'),
    getOptionLabels('sizes'),
    getDeliveryCyclesForDropdown(),
  ]);

  const optionLabels = { sports: sportsLabels, colors: colorsLabels, flavors: flavorsLabels, dietary: dietaryLabels, sizes: sizesLabels };

  // Batch-fetch reminder counts for shipped orders
  const shippedOrderIds = orders
    .filter(o => o.status === 'shipped')
    .map(o => o.id);
  const [reminderCounts, unreviewedChanges, changeCounts] = await Promise.all([
    getReminderCountsByOrders(shippedOrderIds),
    getUnreviewedChangesByOrders(orders.map(o => o.id)),
    getUnreviewedOrderChangeCounts(),
  ]);
  const unreviewedTotal = changeCounts.cancellations + changeCounts.other;

  // Pick lists of the immediate orders on this page: items and edition names, one query each
  const immediateOrders = orders.filter((o) => isImmediateOrderType(o.order_type));
  const [orderItems, editionNames] = await Promise.all([
    getOrderItemsByOrders(immediateOrders.map((o) => o.id)),
    getEditionNames(immediateOrders.flatMap((o) => (o.edition_id ? [o.edition_id] : []))),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / PER_PAGE));
  const statusOptions = Object.entries(ORDER_STATUS_LABELS) as [OrderStatus, string][];

  // The effective cycle ID for the dropdown's selected state
  const activeCycleId = params.cycleId === 'all' ? 'all' : (cycleId ?? 'all');

  // Build URL helper for filters
  function buildUrl(overrides: Record<string, string | undefined>) {
    const p = new URLSearchParams();
    const merged = {
      cycleId: activeCycleId,
      status: params.status,
      boxType: params.boxType,
      search: params.search,
      page: params.page,
      ...overrides,
    };
    for (const [k, v] of Object.entries(merged)) {
      if (v) p.set(k, v);
    }
    const qs = p.toString();
    return `/admin/orders${qs ? `?${qs}` : ''}`;
  }

  return (
    <div>
      {/* Header */}
      <div className="flex flex-wrap justify-between items-center gap-4 mb-6">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold text-[var(--color-brand-navy)]">
            Поръчки
          </h1>
          <AdminHelpLink section="orders" />
          <span className="bg-[var(--color-brand-navy)] text-white text-xs font-semibold px-2.5 py-1 rounded-full">
            {totalAll}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/admin/orders/changes"
            className={`text-sm px-4 py-2 rounded-lg border transition-colors ${
              changeCounts.cancellations > 0
                ? 'border-red-500 text-red-600 hover:bg-red-50'
                : 'border-[var(--color-brand-navy)] text-[var(--color-brand-navy)] hover:bg-[var(--color-brand-navy)] hover:text-white'
            }`}
          >
            Промени от клиенти{unreviewedTotal > 0 ? ` (${unreviewedTotal})` : ''}
          </Link>
          <Link
            href="/admin/orders/legacy"
            className="text-sm text-[var(--color-brand-navy)] border border-[var(--color-brand-navy)] px-4 py-2 rounded-lg hover:bg-[var(--color-brand-navy)] hover:text-white transition-colors"
          >
            Стари предварителни поръчки →
          </Link>
        </div>
      </div>

      {/* Filters */}
      <form className="flex flex-wrap gap-3 mb-6">
        {/* Cycle dropdown */}
        <select
          name="cycleId"
          defaultValue={activeCycleId}
          className="border rounded-lg px-3 py-2 text-sm bg-white"
        >
          <option value="all">Всички цикли</option>
          <option value={IMMEDIATE_SCOPE}>Специални кутии (без цикъл)</option>
          {cycleOptions.map((cycle) => {
            const date = new Date(cycle.delivery_date);
            const label = cycle.title
              ?? date.toLocaleDateString('bg-BG', { timeZone: 'Europe/Sofia', month: 'long', year: 'numeric' });
            const isCurrent = cycle.id === defaultCycleId;
            const statusIcon =
              cycle.status === 'upcoming' ? '🟢' :
              cycle.status === 'delivered' ? '📦' : '📁';
            return (
              <option key={cycle.id} value={cycle.id}>
                {statusIcon} {label}{isCurrent ? ' (текущ)' : ''}
              </option>
            );
          })}
        </select>

        {/* Status dropdown */}
        <select
          name="status"
          defaultValue={status ?? ''}
          className="border rounded-lg px-3 py-2 text-sm bg-white"
        >
          <option value="">Всички статуси</option>
          {statusOptions.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>

        {/* Box type dropdown */}
        <select
          name="boxType"
          defaultValue={boxType ?? ''}
          className="border rounded-lg px-3 py-2 text-sm bg-white"
        >
          <option value="">Всички кутии</option>
          {Object.entries(boxTypeNames).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>

        {/* Search */}
        <input
          name="search"
          type="text"
          placeholder="Търси по номер, имейл, име..."
          defaultValue={search ?? ''}
          className="border rounded-lg px-3 py-2 text-sm flex-1 min-w-[200px]"
        />

        <button
          type="submit"
          className="bg-[var(--color-brand-navy)] text-white px-4 py-2 rounded-lg text-sm font-semibold hover:opacity-90 transition-opacity"
        >
          Търси
        </button>

        {(status || boxType || search || params.cycleId) && (
          <Link
            href="/admin/orders"
            className="text-sm text-gray-500 hover:text-gray-700 self-center underline"
          >
            Изчисти
          </Link>
        )}
      </form>

      {/* Table */}
      {orders.length === 0 ? (
        <div className="text-center py-16 text-gray-500">
          <p className="text-lg mb-2">Няма намерени поръчки.</p>
          {(status || boxType || search || params.cycleId) && (
            <Link href="/admin/orders" className="text-[var(--color-brand-orange)] hover:underline text-sm">
              Нулирай филтрите
            </Link>
          )}
        </div>
      ) : (
        <>
          <OrdersTable
            orders={orders}
            boxTypeNames={boxTypeNames}
            optionLabels={optionLabels}
            total={total}
            currentPage={page}
            perPage={PER_PAGE}
            reminderCounts={reminderCounts}
            orderItems={orderItems}
            editionNames={editionNames}
            canAssignItems={canAssignItems}
            unreviewedChanges={unreviewedChanges}
            cycleOptions={cycleOptions}
            activeCycleId={activeCycleId}
            defaultCycleId={defaultCycleId}
          />

          {/* Pagination */}
          {totalPages > 1 && (
            <nav className="flex justify-center items-center gap-2 mt-6">
              {page > 1 && (
                <Link
                  href={buildUrl({ page: String(page - 1) })}
                  className="px-3 py-1.5 text-sm border rounded-lg hover:bg-gray-50"
                >
                  ← Предишна
                </Link>
              )}

              {Array.from({ length: totalPages }, (_, i) => i + 1)
                .filter(p => p === 1 || p === totalPages || Math.abs(p - page) <= 2)
                .reduce<(number | 'ellipsis')[]>((acc, p, idx, arr) => {
                  if (idx > 0 && arr[idx - 1] !== p - 1) acc.push('ellipsis');
                  acc.push(p);
                  return acc;
                }, [])
                .map((item, idx) =>
                  item === 'ellipsis' ? (
                    <span key={`e-${idx}`} className="px-2 text-gray-400">…</span>
                  ) : (
                    <Link
                      key={item}
                      href={buildUrl({ page: String(item) })}
                      className={`px-3 py-1.5 text-sm border rounded-lg ${
                        item === page
                          ? 'bg-[var(--color-brand-navy)] text-white border-[var(--color-brand-navy)]'
                          : 'hover:bg-gray-50'
                      }`}
                    >
                      {item}
                    </Link>
                  ),
                )}

              {page < totalPages && (
                <Link
                  href={buildUrl({ page: String(page + 1) })}
                  className="px-3 py-1.5 text-sm border rounded-lg hover:bg-gray-50"
                >
                  Следваща →
                </Link>
              )}
            </nav>
          )}
        </>
      )}
    </div>
  );
}

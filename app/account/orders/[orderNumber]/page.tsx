import { notFound } from 'next/navigation';
import Link from 'next/link';
import { requireAuth } from '@/lib/auth';
import {
  getOrderByNumber,
  getOrderStatusHistory,
  getOrderItems,
  getBoxTypeNames,
  getDeliveryCycleById,
  getUpcomingCycle,
} from '@/lib/data';
import {
  ORDER_STATUS_LABELS,
  ORDER_STATUS_COLORS,
  ORDER_TYPE_LABELS,
  ORDER_TYPE_COLORS,
  STATUS_BG_COLORS,
  formatOrderNumber,
  formatShippingAddress,
  formatDeliveryMethodLabel,
  isImmediateOrderType,
  buildOrderPreferenceRows,
} from '@/lib/order';
import { formatItemLine } from '@/lib/editions/wizard';
import { resolveEmailLabelsSafe } from '@/lib/email/labels';
import { OrderPreferencesCard } from '@/components/account/OrderPreferencesCard';
import { formatPriceEur } from '@/lib/catalog';
import { formatDateLong } from '@/lib/utils/date';
import { StatusTimeline } from '@/components/account/StatusTimeline';
import OrderManagePanel from '@/components/order-manage/OrderManagePanel';
import { buildOrderManageView } from '@/lib/order-edit/access';
import type { OrderStatus } from '@/lib/supabase/types';
import type { Metadata } from 'next';

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

export async function generateMetadata({
  params,
}: {
  params: Promise<{ orderNumber: string }>;
}): Promise<Metadata> {
  const { orderNumber } = await params;
  const order = await getOrderByNumber(orderNumber);
  return {
    title: order
      ? `Поръчка ${formatOrderNumber(order.order_number)} | FitFlow`
      : 'Поръчка | FitFlow',
  };
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default async function OrderDetailPage({
  params,
}: {
  params: Promise<{ orderNumber: string }>;
}) {
  const { orderNumber } = await params;
  const { userId } = await requireAuth();

  // Fetch order by human-readable order number
  const order = await getOrderByNumber(orderNumber);

  // Not found or not owned by this user → 404
  if (!order || order.user_id !== userId) {
    notFound();
  }

  // Fetch related data in parallel
  const [statusHistory, boxTypeNames, emailLabels, manageView] = await Promise.all([
    getOrderStatusHistory(order.id),
    getBoxTypeNames(),
    resolveEmailLabelsSafe(),
    buildOrderManageView({ order, mode: 'customer', userId }),
  ]);
  const preferenceRows = buildOrderPreferenceRows(order, emailLabels);

  // Secondary parallel fetches (depend on order data)
  const isImmediate = isImmediateOrderType(order.order_type);
  const [deliveryCycle, upcomingCycle, orderItems] = await Promise.all([
    order.delivery_cycle_id ? getDeliveryCycleById(order.delivery_cycle_id) : null,
    order.order_type === 'subscription' && order.subscription_id
      ? getUpcomingCycle()
      : null,
    isImmediate ? getOrderItems(order.id) : [],
  ]);

  const statusKey = order.status as OrderStatus;
  const addressLines = formatShippingAddress(order.shipping_address).split('\n');

  // Derived dates
  const lastUpdateDate =
    statusHistory.length > 0
      ? formatDateLong(statusHistory[statusHistory.length - 1].created_at)
      : null;
  const expectedDeliveryDate = deliveryCycle?.delivery_date
    ? formatDateLong(deliveryCycle.delivery_date)
    : null;
  // A special box has no cycle: it must arrive by its own date
  const deliverByDate = isImmediate && order.deliver_by_date ? formatDateLong(order.deliver_by_date) : null;
  const nextRenewalDate =
    order.order_type === 'subscription' && upcomingCycle?.delivery_date
      ? formatDateLong(upcomingCycle.delivery_date)
      : null;

  // Transform status history for the timeline component
  const timelineEntries = statusHistory.map((h) => ({
    fromStatus: h.from_status,
    toStatus: h.to_status,
    notes: h.notes,
    createdAt: h.created_at,
  }));

  return (
    <div>
      {/* Breadcrumb */}
      <nav className="flex items-center gap-2 text-sm text-gray-500 mb-6">
        <Link href="/account" className="hover:text-[var(--color-brand-navy)] transition-colors">
          Акаунт
        </Link>
        <span className="text-gray-300">&gt;</span>
        <Link
          href="/account/orders"
          className="hover:text-[var(--color-brand-navy)] transition-colors"
        >
          Поръчки
        </Link>
        <span className="text-gray-300">&gt;</span>
        <span className="text-gray-700 font-medium">
          {formatOrderNumber(order.order_number)}
        </span>
      </nav>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-8">
        <h1 className="text-2xl font-bold text-[var(--color-brand-navy)]">
          {formatOrderNumber(order.order_number)}
          {ORDER_TYPE_LABELS[order.order_type] && (
            <span
              className={`ml-3 inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${ORDER_TYPE_COLORS[order.order_type] ?? 'bg-gray-100 text-gray-600'}`}
            >
              {ORDER_TYPE_LABELS[order.order_type]}
            </span>
          )}
        </h1>
        <span
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-bold ${STATUS_BG_COLORS[statusKey]} ${ORDER_STATUS_COLORS[statusKey]}`}
        >
          {statusKey === 'delivered' && (
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          )}
          {ORDER_STATUS_LABELS[statusKey] ?? order.status}
        </span>
      </div>

      {/* Order Info Card */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 mb-6">
        <h2 className="text-lg font-bold text-gray-900 mb-4">Детайли на поръчката</h2>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div>
            <dt className="text-gray-500 mb-1">Номер на поръчка</dt>
            <dd className="font-semibold text-gray-900">
              {formatOrderNumber(order.order_number)}
            </dd>
          </div>
          <div>
            <dt className="text-gray-500 mb-1">Тип кутия</dt>
            <dd className="font-semibold text-gray-900">
              {boxTypeNames[order.box_type] ?? order.box_type}
            </dd>
          </div>
          <div>
            <dt className="text-gray-500 mb-1">Цена</dt>
            <dd className="font-semibold text-[var(--color-brand-orange)]">
              {order.final_price_eur != null
                ? formatPriceEur(order.final_price_eur)
                : '—'}
            </dd>
          </div>
          {order.delivery_fee_eur != null && order.delivery_fee_eur > 0 && (
            <div>
              <dt className="text-gray-500 mb-1">Доставка</dt>
              <dd className="font-semibold text-gray-900">
                {formatPriceEur(order.delivery_fee_eur)}
              </dd>
            </div>
          )}
          <div>
            <dt className="text-gray-500 mb-1">Дата на поръчка</dt>
            <dd className="font-semibold text-gray-900">
              {formatDateLong(order.created_at)}
            </dd>
          </div>
          {lastUpdateDate && (
            <div>
              <dt className="text-gray-500 mb-1">Последна промяна</dt>
              <dd className="font-semibold text-gray-900">{lastUpdateDate}</dd>
            </div>
          )}
          {!isImmediate && (
            <div>
              <dt className="text-gray-500 mb-1">Очаквана доставка</dt>
              <dd className="font-semibold text-gray-900">
                {expectedDeliveryDate ?? '—'}
              </dd>
            </div>
          )}
          {nextRenewalDate && (
            <div>
              <dt className="text-gray-500 mb-1">Следващо подновяване</dt>
              <dd className="font-semibold text-gray-900">{nextRenewalDate}</dd>
            </div>
          )}
          {order.promo_code && (
            <div>
              <dt className="text-gray-500 mb-1">Промо код</dt>
              <dd className="font-semibold text-gray-900">
                {order.promo_code}
                {order.discount_percent
                  ? ` (-${order.discount_percent}%)`
                  : ''}
              </dd>
            </div>
          )}
        </dl>
        {isImmediate && deliverByDate && (
          <p className="mt-4 text-sm font-semibold text-gray-900">
            Очаквана доставка: до {deliverByDate}
          </p>
        )}
      </div>

      {/* Special box: what is in it, or that we pick it (staff-pick order not assigned yet) */}
      {isImmediate && orderItems.length === 0 && order.order_type === 'immediate-staff-pick' && statusKey !== 'cancelled' && (
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 mb-6">
          <h2 className="text-lg font-bold text-gray-900 mb-4">Съдържание на кутията</h2>
          <p className="text-sm text-gray-700">Ще подберем продуктите специално за теб.</p>
        </div>
      )}
      {isImmediate && orderItems.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 mb-6">
          <h2 className="text-lg font-bold text-gray-900 mb-4">Съдържание на кутията</h2>
          <ul className="text-sm text-gray-700 space-y-1">
            {orderItems.map((item) => (
              <li key={item.id}>
                {formatItemLine({
                  productName: item.product_name,
                  variantLabel: item.variant_label,
                  size: item.size,
                  quantity: item.quantity,
                })}
              </li>
            ))}
          </ul>
        </div>
      )}
      {/* Preferences */}
      <OrderPreferencesCard rows={preferenceRows} />

      {/* Changes and cancellation while pending or confirmed */}
      <OrderManagePanel initialView={manageView} refreshOnChange />

      {/* Shipping Address Card */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 mb-6">
        <h2 className="text-lg font-bold text-gray-900 mb-4">Адрес за доставка</h2>
        {(order.delivery_method === 'speedy_office' || order.delivery_method === 'speedy_automat') && (
          <div className="flex items-center gap-2 mb-2">
            <span className="inline-block text-xs px-2 py-0.5 rounded-full font-semibold bg-blue-100 text-blue-700">
              📦 {order.delivery_method === 'speedy_automat' ? 'Speedy автомат' : 'Speedy офис'}
            </span>
          </div>
        )}
        <div className="text-sm text-gray-700 space-y-1">
          {addressLines.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
          {order.shipping_address.delivery_notes && (
            <p className="whitespace-pre-line break-words">Бележки за доставка: {order.shipping_address.delivery_notes}</p>
          )}
        </div>
        <div className="mt-3 text-xs text-gray-500">
          {formatDeliveryMethodLabel(order.delivery_method)}
        </div>
      </div>

      {/* Tracking placeholder - shown when order is shipped */}
      {statusKey === 'shipped' && order.speedy_waybill_id && (
        <div className="bg-purple-50 border border-purple-100 rounded-lg p-4 text-sm text-purple-700 mb-6 flex items-start gap-3">
          <svg
            className="w-5 h-5 flex-shrink-0 mt-0.5"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"
            />
          </svg>
          <div>
            <span className="font-semibold">Проследяване:</span>{' '}
            {order.speedy_status === 'delivered'
              ? 'Пратката е доставена успешно.'
              : order.speedy_status === 'in_transit'
                ? 'Пратката е на път към вас.'
                : order.speedy_status === 'at_office'
                  ? 'Пратката ви чака в офиса на Speedy.'
                  : 'Пратката е изпратена чрез Speedy.'}
          </div>
        </div>
      )}
      {statusKey === 'shipped' && !order.speedy_waybill_id && (
        <div className="bg-purple-50 border border-purple-100 rounded-lg p-4 text-sm text-purple-700 mb-6 flex items-start gap-3">
          <svg
            className="w-5 h-5 flex-shrink-0 mt-0.5"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"
            />
          </svg>
          <span>
            Информация за проследяване ще се появи тук, когато пратката бъде обработена от
            куриера.
          </span>
        </div>
      )}

      {/* Status Timeline */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
        <h2 className="text-lg font-bold text-gray-900 mb-6">Хронология на поръчката</h2>
        {timelineEntries.length > 0 ? (
          <StatusTimeline
            statusHistory={timelineEntries}
            currentStatus={statusKey}
          />
        ) : (
          <p className="text-sm text-gray-500">Няма налична хронология.</p>
        )}
      </div>
    </div>
  );
}

import Link from 'next/link';
import type { Metadata } from 'next';
import { requireStaff } from '@/lib/auth';
import { ORDER_VIEW_ROLES } from '@/lib/auth/permissions';
import {
  getOrderChangesForReview,
  getStaffNames,
  getUnreviewedOrderChangeCounts,
} from '@/lib/data/order-changes';
import {
  describeChangeAuthor,
  ORDER_CHANGE_TYPE_COLORS,
  ORDER_CHANGE_TYPE_LABELS,
  ORDER_CHANGE_TYPE_ORDER,
  ORDER_STATUS_LABELS,
} from '@/lib/order';
import { formatDateTimeShort } from '@/lib/utils/date';
import ReviewChangeButton from '@/components/admin/ReviewChangeButton';
import type { OrderChangeType } from '@/lib/supabase/types';

export const metadata: Metadata = {
  title: 'Промени от клиенти | Администрация | FitFlow',
};

interface PageProps {
  searchParams: Promise<{ type?: string; view?: string }>;
}

export default async function OrderChangesPage({ searchParams }: PageProps) {
  await requireStaff([...ORDER_VIEW_ROLES]);

  const params = await searchParams;
  const type = ORDER_CHANGE_TYPE_ORDER.includes(params.type as OrderChangeType)
    ? (params.type as OrderChangeType)
    : undefined;
  const reviewed = params.view === 'reviewed';

  const [changes, counts] = await Promise.all([
    getOrderChangesForReview({ reviewed, type }),
    getUnreviewedOrderChangeCounts(),
  ]);
  const reviewers = reviewed ? await getStaffNames(changes.map((c) => c.reviewed_by ?? '')) : {};

  function buildUrl(overrides: Record<string, string | undefined>) {
    const p = new URLSearchParams();
    const merged = { type, view: reviewed ? 'reviewed' : undefined, ...overrides };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const qs = p.toString();
    return `/admin/orders/changes${qs ? `?${qs}` : ''}`;
  }

  const tabClass = (active: boolean) =>
    `px-3 py-1.5 rounded-full text-sm border ${active ? 'bg-[var(--color-brand-navy)] text-white border-transparent' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'}`;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div>
          <Link href="/admin/orders" className="text-sm text-gray-500 hover:underline">← Поръчки</Link>
          <h1 className="text-2xl font-bold text-[var(--color-brand-navy)] mt-1">Промени от клиенти</h1>
          <p className="text-sm text-gray-500 mt-1">
            Непрегледани: {counts.cancellations} отказа и {counts.other} други промени.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href={buildUrl({ view: undefined })} className={tabClass(!reviewed)}>Непрегледани</Link>
          <Link href={buildUrl({ view: 'reviewed' })} className={tabClass(reviewed)}>Прегледани</Link>
        </div>
      </div>

      <nav aria-label="Вид промяна" className="flex flex-wrap gap-2 mb-6">
        <Link href={buildUrl({ type: undefined })} className={tabClass(!type)}>Всички</Link>
        {ORDER_CHANGE_TYPE_ORDER.map((t) => (
          <Link key={t} href={buildUrl({ type: t })} className={tabClass(type === t)}>
            {ORDER_CHANGE_TYPE_LABELS[t]}
          </Link>
        ))}
      </nav>

      {changes.length === 0 ? (
        <p className="text-center py-16 text-gray-500">
          {reviewed ? 'Няма прегледани промени.' : 'Няма промени за преглед.'}
        </p>
      ) : (
        <ul className="space-y-3">
          {changes.map((change) => (
            <li
              key={change.id}
              data-change-type={change.change_type}
              className={`bg-white rounded-xl border shadow-sm p-4 ${change.change_type === 'cancellation' ? 'border-red-300' : 'border-gray-200'}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${ORDER_CHANGE_TYPE_COLORS[change.change_type]}`}>
                      {ORDER_CHANGE_TYPE_LABELS[change.change_type]}
                    </span>
                    {change.author_type === 'guest' && (
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-gray-800 text-white">Гост</span>
                    )}
                    {change.order && (
                      <Link
                        href={`/admin/orders?cycleId=all&search=${encodeURIComponent(change.order.order_number)}`}
                        className="text-sm font-mono text-[var(--color-brand-navy)] hover:underline"
                      >
                        {change.order.order_number}
                      </Link>
                    )}
                    {change.order && (
                      <span className="text-xs text-gray-500">{ORDER_STATUS_LABELS[change.order.status]}</span>
                    )}
                  </div>
                  <p className="text-sm text-gray-800 mt-1">{describeChangeAuthor(change)}</p>
                  <p className="text-xs text-gray-500">
                    {formatDateTimeShort(change.created_at)}
                    {change.applied_to_subscription_id && ' · приложена и към абонамента'}
                    {reviewed && change.reviewed_at && (
                      <> · прегледана {formatDateTimeShort(change.reviewed_at)} от {reviewers[change.reviewed_by ?? ''] ?? '—'}</>
                    )}
                  </p>
                </div>
                {!reviewed && <ReviewChangeButton ids={[change.id]} />}
              </div>

              {change.lines.length > 0 && (
                <dl className="mt-3 grid grid-cols-1 gap-1 text-sm">
                  {change.lines.map((line) => (
                    <div key={line.label} className="grid grid-cols-[minmax(0,1fr)_minmax(0,3fr)] gap-2">
                      <dt className="text-gray-500">{line.label}</dt>
                      <dd className="break-words">
                        <span className="line-through text-gray-400">{line.old}</span>
                        {' → '}
                        <span className="font-medium text-gray-900">{line.new}</span>
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

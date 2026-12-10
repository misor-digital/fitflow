import type { OrderPreferenceRow } from '@/lib/order';

/** "Предпочитания" card for an order. Renders nothing when there are no rows. */
export function OrderPreferencesCard({ rows }: { rows: OrderPreferenceRow[] }) {
  if (rows.length === 0) return null;

  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 mb-6">
      <h2 className="text-lg font-bold text-gray-900 mb-4">Предпочитания</h2>
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
        {rows.map((row) => (
          <div key={row.label}>
            <dt className="text-gray-500 mb-1">{row.label}</dt>
            <dd className="font-semibold text-gray-900 whitespace-pre-line break-words">{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

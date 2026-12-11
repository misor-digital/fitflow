'use client';

import { useId } from 'react';
import type { OrderItemRow, OrderRow } from '@/lib/supabase/types';
import { formatYmdBg } from '@/lib/constants/speedy';

interface OrderPickListProps {
  order: OrderRow;
  /** Name of the edition; null when the edition no longer exists */
  editionName: string | null;
  items: OrderItemRow[];
  /** Labels of the sizes (`options` rows of the `sizes` set), by id */
  sizeLabels: Record<string, string>;
  /** Opens the assign tool ("Подреди кутията"); given only to staff who may assign an unassigned order */
  onAssign?: () => void;
}

const NO_ITEMS_TEXT = 'Продуктите още не са подбрани.';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(ymd: string | null): string {
  return ymd ? formatYmdBg(ymd) : '—';
}

/**
 * "Съдържание на кутията": what to pack for an immediate order (special box),
 * with the ship-by and deliver-by dates, the customer's sizes and comment.
 * "Печат" opens a print view with only this list.
 */
export default function OrderPickList({ order, editionName, items, sizeLabels, onAssign }: OrderPickListProps) {
  const sizeLabel = (size: string | null) => (size ? (sizeLabels[size] ?? size) : '—');
  const sizes: [string, string | null][] = [
    ['Горна част', order.size_upper ? sizeLabel(order.size_upper) : null],
    ['Долна част', order.size_lower ? sizeLabel(order.size_lower) : null],
  ];
  const comment = order.additional_notes?.trim() ? order.additional_notes : null;
  const headingId = useId();

  function handlePrint() {
    const printWindow = window.open('', '_blank', 'width=900,height=1000');
    if (!printWindow) {
      alert('Прозорецът за печат беше блокиран от браузъра.');
      return;
    }

    const sizeLines = sizes
      .filter(([, value]) => value)
      .map(([label, value]) => `<p><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value!)}</p>`)
      .join('');
    const rows = items
      .map(
        (item) =>
          `<tr><td>${escapeHtml(item.category_name)}</td><td>${escapeHtml(item.product_name)}</td>` +
          `<td>${escapeHtml(item.variant_label)}</td><td>${escapeHtml(sizeLabel(item.size))}</td>` +
          `<td class="num">${item.quantity}</td></tr>`,
      )
      .join('');
    const table = items.length
      ? `<table><thead><tr><th>Категория</th><th>Продукт</th><th>Вариант</th><th>Размер</th><th>Брой</th></tr></thead><tbody>${rows}</tbody></table>`
      : `<p><em>${NO_ITEMS_TEXT}</em></p>`;
    const commentBlock = comment
      ? `<div class="comment"><strong>Коментар на клиента:</strong> ${escapeHtml(comment)}</div>`
      : '';

    printWindow.document.write(`<!DOCTYPE html>
<html lang="bg">
<head>
<meta charset="utf-8">
<title>Съдържание на кутията ${escapeHtml(order.order_number)}</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; font-size: 14px; color: #111; margin: 24px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  p { margin: 4px 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; }
  th, td { border: 1px solid #999; padding: 6px 8px; text-align: left; }
  th { background: #eee; }
  td.num { text-align: right; }
  .comment { margin-top: 16px; padding: 10px; border: 2px solid #111; }
</style>
</head>
<body>
<h1>Съдържание на кутията</h1>
<p><strong>Поръчка:</strong> ${escapeHtml(order.order_number)} – ${escapeHtml(`${order.customer_first_name} ${order.customer_last_name}`)}</p>
<p><strong>Специална кутия:</strong> ${escapeHtml(editionName ?? '—')}</p>
<p><strong>Изпрати до:</strong> ${formatDate(order.ship_by_date)}</p>
<p><strong>Доставка до:</strong> ${formatDate(order.deliver_by_date)}</p>
${sizeLines}
${table}
${commentBlock}
</body>
</html>`);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
  }

  return (
    <section
      aria-labelledby={headingId}
      className="lg:col-span-3 border border-[var(--color-brand-navy)]/20 bg-white rounded-lg p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h4 id={headingId} className="font-semibold text-[var(--color-brand-navy)]">Съдържание на кутията</h4>
        <div className="flex items-center gap-2">
          {onAssign && (
            <button
              type="button"
              onClick={onAssign}
              className="text-xs bg-[var(--color-brand-orange)] text-white px-3 py-1.5 rounded-lg font-semibold hover:opacity-90 transition-opacity"
            >
              Подреди кутията
            </button>
          )}
          <button
            type="button"
            onClick={handlePrint}
            className="text-xs bg-gray-100 hover:bg-gray-200 text-gray-700 px-3 py-1.5 rounded-lg font-semibold transition-colors"
          >
            Печат
          </button>
        </div>
      </div>

      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 mb-3">
        <div className="flex gap-2">
          <dt className="text-gray-500">Специална кутия:</dt>
          <dd className="text-gray-800">{editionName ?? '—'}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="text-gray-500">Изпрати до:</dt>
          <dd className="text-gray-800">{formatDate(order.ship_by_date)}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="text-gray-500">Доставка до:</dt>
          <dd className="text-gray-800">{formatDate(order.deliver_by_date)}</dd>
        </div>
        {sizes.map(
          ([label, value]) =>
            value && (
              <div key={label} className="flex gap-2">
                <dt className="text-gray-500">{label}:</dt>
                <dd className="text-gray-800">{value}</dd>
              </div>
            ),
        )}
      </dl>

      {items.length === 0 ? (
        <p className="text-gray-500 italic">{NO_ITEMS_TEXT}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b text-xs text-gray-500">
                <th className="py-1.5 pr-4 font-medium">Категория</th>
                <th className="py-1.5 pr-4 font-medium">Продукт</th>
                <th className="py-1.5 pr-4 font-medium">Вариант</th>
                <th className="py-1.5 pr-4 font-medium">Размер</th>
                <th className="py-1.5 font-medium text-right">Брой</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-b last:border-b-0">
                  <td className="py-1.5 pr-4">{item.category_name}</td>
                  <td className="py-1.5 pr-4">{item.product_name}</td>
                  <td className="py-1.5 pr-4">{item.variant_label}</td>
                  <td className="py-1.5 pr-4">{sizeLabel(item.size)}</td>
                  <td className="py-1.5 text-right">{item.quantity}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {comment && (
        <div className="mt-3 border-2 border-amber-400 bg-amber-50 rounded-lg px-3 py-2 text-amber-900">
          <span className="font-semibold">Коментар на клиента:</span>{' '}
          <span className="whitespace-pre-wrap">{comment}</span>
        </div>
      )}
    </section>
  );
}

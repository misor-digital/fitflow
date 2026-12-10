'use client';

import { useState } from 'react';
import type { OrderEditPreview } from '@/lib/order-edit/types';

interface ConfirmChangesDialogProps {
  preview: OrderEditPreview;
  onConfirm: (applyToSubscription: boolean) => void;
  onBack: () => void;
}

/** Lists the changes about to be saved, any new total, and the subscription choice. */
export default function ConfirmChangesDialog({ preview, onConfirm, onBack }: ConfirmChangesDialogProps) {
  const [scope, setScope] = useState<'order' | 'subscription'>('order');
  const totalChanged = preview.totalBefore !== preview.totalAfter;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="confirm-changes-title">
      <div className="fixed inset-0 bg-black/50" onClick={onBack} />
      <div className="relative bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
        <h2 id="confirm-changes-title" className="text-lg font-semibold text-[var(--color-brand-navy)] mb-4">
          Потвърди промените
        </h2>

        <div className="space-y-4">
          {preview.changes.map((change) => (
            <div key={change.type}>
              <h3 className="text-sm font-semibold text-gray-900 mb-1">{change.typeLabel}</h3>
              <dl className="space-y-1 text-sm">
                {change.lines.map((line) => (
                  <div key={line.label} className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2">
                    <dt className="text-gray-500">{line.label}</dt>
                    <dd className="text-gray-900 break-words">
                      <span className="line-through text-gray-400">{line.old}</span>
                      {' → '}
                      <span className="font-medium">{line.new}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>

        {totalChanged && (
          <p className="mt-4 text-sm bg-orange-50 text-orange-800 rounded-lg px-3 py-2">
            Новата сума за плащане при доставка е <strong>{preview.totalAfter}</strong> (досега {preview.totalBefore}).
          </p>
        )}

        {preview.subscriptionOffered && (
          <fieldset className="mt-4 space-y-2">
            <legend className="text-sm font-semibold text-gray-900 mb-1">
              За кои доставки важат промените?
            </legend>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="change-scope" checked={scope === 'order'} onChange={() => setScope('order')} />
              Само тази поръчка
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="change-scope" checked={scope === 'subscription'} onChange={() => setScope('subscription')} />
              Тази поръчка и абонамента{preview.subscriptionNumber ? ` (${preview.subscriptionNumber})` : ''}
            </label>
            <p className="text-xs text-gray-500">
              Към абонамента се прехвърлят хранителните ограничения, размерите, персонализацията и адресът.
            </p>
          </fieldset>
        )}

        <div className="flex gap-3 justify-end mt-6">
          <button
            type="button"
            onClick={onBack}
            className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 transition-colors"
          >
            Назад
          </button>
          <button
            type="button"
            onClick={() => onConfirm(scope === 'subscription')}
            className="px-4 py-2 text-sm font-medium text-white bg-[var(--color-brand-orange)] rounded-lg hover:opacity-90 transition-opacity"
          >
            Потвърди промените
          </button>
        </div>
      </div>
    </div>
  );
}

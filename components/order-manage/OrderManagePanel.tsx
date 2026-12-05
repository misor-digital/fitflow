'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import PreferencesModal, { type PersonalizationPreferences } from '@/components/account/modals/PreferencesModal';
import type { CatalogData } from '@/lib/catalog';
import { ORDER_NOTES_MAX_LENGTH } from '@/lib/order/changes';
import type { OrderEditPreview, OrderEditSection, OrderManageView } from '@/lib/order-edit/types';
import ConfirmChangesDialog from './ConfirmChangesDialog';
import ContactModal from './ContactModal';
import DeliveryModal from './DeliveryModal';

interface OrderManagePanelProps {
  initialView: OrderManageView;
  /** Reload the server-rendered page after a change (account page). */
  refreshOnChange?: boolean;
  /** Called with the new view after a change (tracking page). */
  onChanged?: (view: OrderManageView) => void;
}

type Confirmation = { confirmed: boolean; applyToSubscription: boolean };

const buttonClass =
  'px-4 py-2 rounded-lg text-sm font-medium border border-gray-300 text-[var(--color-brand-navy)] hover:bg-gray-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Lets a customer (or unlocked guest) change their order while it is pending or confirmed. */
export default function OrderManagePanel({ initialView, refreshOnChange = false, onChanged }: OrderManagePanelProps) {
  const router = useRouter();
  const [view, setView] = useState(initialView);
  const [open, setOpen] = useState<OrderEditSection | null>(null);
  const [catalog, setCatalog] = useState<CatalogData | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<OrderEditPreview | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const resolveConfirm = useRef<((c: Confirmation) => void) | null>(null);

  const url = `/api/order/manage/${encodeURIComponent(view.orderNumber)}`;

  function askConfirmation(next: OrderEditPreview): Promise<Confirmation> {
    setPreview(next);
    return new Promise((resolve) => {
      resolveConfirm.current = resolve;
    });
  }

  function answerConfirmation(answer: Confirmation) {
    setPreview(null);
    resolveConfirm.current?.(answer);
    resolveConfirm.current = null;
  }

  /** Preview, confirm and save one section. Throws with a message to show in the editor. */
  async function submit(section: OrderEditSection, values: Record<string, unknown>) {
    const base = { section, values, expectedUpdatedAt: view.updatedAt };
    const previewRes = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...base, dryRun: true }),
    });
    const previewData = await readJson(previewRes);
    if (!previewRes.ok) throw new Error((previewData.error as string) ?? 'Възникна грешка. Моля, опитайте отново.');

    const answer = await askConfirmation(previewData.preview as OrderEditPreview);
    if (!answer.confirmed) throw new Error('Промените не са запазени.');

    const saveRes = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...base, applyToSubscription: answer.applyToSubscription }),
    });
    const saveData = await readJson(saveRes);
    if (!saveRes.ok) throw new Error((saveData.error as string) ?? 'Възникна грешка. Моля, опитайте отново.');

    const next = saveData.order as OrderManageView;
    setView(next);
    setMessage(saveData.message as string);
    onChanged?.(next);
    if (refreshOnChange) router.refresh();
  }

  async function openPreferences() {
    setMessage(null);
    if (!catalog && !loadingCatalog) {
      setLoadingCatalog(true);
      try {
        const res = await fetch('/api/catalog?type=all');
        if (res.ok) setCatalog((await res.json()) as CatalogData);
      } finally {
        setLoadingCatalog(false);
      }
    }
    setOpen('preferences');
  }

  async function cancelOrder() {
    setCancelling(true);
    setCancelError(null);
    try {
      const res = await fetch(`${url}/cancel`, { method: 'POST' });
      const data = await readJson(res);
      if (!res.ok) {
        setCancelError((data.error as string) ?? 'Възникна грешка. Моля, опитайте отново.');
        return;
      }
      const next = data.order as OrderManageView;
      setConfirmCancel(false);
      setView(next);
      setMessage(data.message as string);
      onChanged?.(next);
      if (refreshOnChange) router.refresh();
    } finally {
      setCancelling(false);
    }
  }

  if (!view.canEdit) {
    return (
      <div className="bg-gray-50 border border-gray-200 rounded-xl p-4 mb-6 text-sm text-gray-600">
        {message && <p role="status" className="mb-2 text-green-700">{message}</p>}
        Поръчката е със статус „{view.statusLabel}“ и вече не може да се променя.
      </div>
    );
  }

  return (
    <section aria-labelledby="order-manage-title" className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 mb-6">
      <h2 id="order-manage-title" className="text-lg font-bold text-gray-900 mb-1">Промени по поръчката</h2>
      <p className="text-sm text-gray-500 mb-4">
        Можеш да променяш поръчката, докато е „Изчакваща“ или „Потвърдена“. Видът на кутията, промо кодът и имейлът не се променят.
      </p>

      <div className="flex flex-wrap gap-2">
        {view.canEditPreferences && (
          <button type="button" className={buttonClass} onClick={openPreferences} disabled={loadingCatalog}>
            {loadingCatalog ? 'Зареждане...' : 'Промени предпочитанията'}
          </button>
        )}
        <button type="button" className={buttonClass} onClick={() => { setMessage(null); setOpen('contact'); }}>
          Промени контакта
        </button>
        <button
          type="button"
          className={buttonClass}
          onClick={() => { setMessage(null); setOpen('delivery'); }}
          disabled={view.deliveryLocked}
        >
          Промени доставката
        </button>
        {view.canCancel && (
          <button
            type="button"
            onClick={() => { setMessage(null); setCancelError(null); setConfirmCancel(true); }}
            className="px-4 py-2 rounded-lg text-sm font-medium border border-red-200 text-red-600 hover:bg-red-50 transition-colors"
          >
            Откажи поръчката
          </button>
        )}
      </div>

      {view.deliveryLocked && (
        <p className="text-xs text-gray-500 mt-2">
          За поръчката вече се подготвя товарителница, затова доставката не може да се променя и поръчката не може да се откаже оттук.
        </p>
      )}

      {message && (
        <p role="status" className="mt-4 text-sm text-green-700 bg-green-50 rounded-lg px-3 py-2">{message}</p>
      )}

      {open === 'preferences' && catalog && (
        <PreferencesModal
          boxType={view.boxType}
          initialValues={view.preferences}
          catalogOptions={catalog}
          notesMaxLength={ORDER_NOTES_MAX_LENGTH}
          subtitle="Промените важат за тази поръчка."
          onSave={(prefs: PersonalizationPreferences) => submit('preferences', { ...prefs })}
          onSuccess={() => setOpen(null)}
          onClose={() => setOpen(null)}
        />
      )}

      {open === 'contact' && (
        <ContactModal
          initial={view.contact}
          onSave={async (values) => {
            await submit('contact', values);
            setOpen(null);
          }}
          onClose={() => setOpen(null)}
        />
      )}

      {open === 'delivery' && (
        <DeliveryModal
          mode={view.mode}
          current={view.delivery}
          fees={view.deliveryFees}
          onSave={async (values) => {
            await submit('delivery', values);
            setOpen(null);
          }}
          onClose={() => setOpen(null)}
        />
      )}

      {confirmCancel && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="cancel-order-title">
          <div className="fixed inset-0 bg-black/50" onClick={() => !cancelling && setConfirmCancel(false)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-md p-6">
            <h2 id="cancel-order-title" className="text-lg font-semibold text-[var(--color-brand-navy)] mb-2">
              Отказ на поръчката
            </h2>
            <p className="text-sm text-gray-600">
              Сигурен ли си, че искаш да откажеш поръчка {view.orderNumber}? Отказът е окончателен и поръчката няма да бъде изпратена.
            </p>
            {cancelError && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2 mt-4">{cancelError}</p>}
            <div className="flex gap-3 justify-end mt-6">
              <button
                type="button"
                onClick={() => setConfirmCancel(false)}
                disabled={cancelling}
                className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 transition-colors disabled:opacity-50"
              >
                Назад
              </button>
              <button
                type="button"
                onClick={cancelOrder}
                disabled={cancelling}
                className="px-4 py-2 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors disabled:opacity-50"
              >
                {cancelling ? 'Отказване...' : 'Да, откажи поръчката'}
              </button>
            </div>
          </div>
        </div>
      )}

      {preview && (
        <ConfirmChangesDialog
          preview={preview}
          onConfirm={(applyToSubscription) => answerConfirmation({ confirmed: true, applyToSubscription })}
          onBack={() => answerConfirmation({ confirmed: false, applyToSubscription: false })}
        />
      )}
    </section>
  );
}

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

  if (!view.canEdit) {
    return (
      <div className="bg-gray-50 border border-gray-200 rounded-xl p-4 mb-6 text-sm text-gray-600">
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
      </div>

      {view.deliveryLocked && (
        <p className="text-xs text-gray-500 mt-2">
          За поръчката вече се подготвя товарителница, затова доставката не може да се променя.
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

'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { AssignableSlot } from '@/lib/data/staff-pick';

interface OrderAssignModalProps {
  orderId: string;
  orderNumber: string;
  /** The customer's comment (allergies and wishes); shown first, prominently */
  comment: string | null;
  sizeUpper: string | null;
  sizeLower: string | null;
  /** Labels of the sizes (`options` rows of the `sizes` set), by id */
  sizeLabels: Record<string, string>;
  onClose: () => void;
  /** The items were saved */
  onAssigned: () => void;
}

interface AssignableResponse {
  slots: AssignableSlot[];
  error?: string;
}

const CONFIRM_TEXT = 'Наличността ще бъде намалена. Продължаваш ли?';

/**
 * "Подреди кутията": staff fill every slot of a "Остави избора на нас" order from
 * stock. Only the products the edition allows and, for clothing, only the
 * customer's sizes are offered. "Запази" takes the stock (after a confirmation)
 * and is enabled only when every slot is full.
 */
export default function OrderAssignModal({
  orderId,
  orderNumber,
  comment,
  sizeUpper,
  sizeLower,
  sizeLabels,
  onClose,
  onAssigned,
}: OrderAssignModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [slots, setSlots] = useState<AssignableSlot[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Load what can be assigned
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/admin/order/${orderId}/assignable`, { cache: 'no-store' });
        const data: AssignableResponse = await res.json();
        if (cancelled) return;
        if (!res.ok) setLoadError(data.error || 'Грешка при зареждане на продуктите.');
        else setSlots(data.slots);
      } catch {
        if (!cancelled) setLoadError('Грешка при зареждане на продуктите.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [orderId]);

  // Escape closes (not while saving); focus starts inside the dialog
  useEffect(() => {
    dialogRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !saving) onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose, saving]);

  const sizeLabel = (size: string | null) => (size ? (sizeLabels[size] ?? size) : null);

  const countIn = useCallback(
    (slot: AssignableSlot) => slot.variants.reduce((sum, v) => sum + (quantities[v.variantId] ?? 0), 0),
    [quantities],
  );

  const complete = useMemo(
    () => !!slots && slots.length > 0 && slots.every((slot) => countIn(slot) === slot.quantity),
    [slots, countIn],
  );

  function change(variantId: string, delta: 1 | -1) {
    setSaveError(null);
    setQuantities((prev) => {
      const next = Math.max(0, (prev[variantId] ?? 0) + delta);
      const copy = { ...prev };
      if (next === 0) delete copy[variantId];
      else copy[variantId] = next;
      return copy;
    });
  }

  async function save() {
    if (!complete || saving) return;
    if (!confirm(CONFIRM_TEXT)) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch(`/api/admin/order/${orderId}/items`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: Object.entries(quantities).map(([variantId, quantity]) => ({ variantId, quantity })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveError(data.error || 'Грешка при подреждането на кутията.');
        return;
      }
      onAssigned();
    } catch {
      setSaveError('Грешка при подреждането на кутията.');
    } finally {
      setSaving(false);
    }
  }

  const sizeParts: string[] = [];
  if (sizeUpper) sizeParts.push(`Горна част: ${sizeLabel(sizeUpper)}`);
  if (sizeLower) sizeParts.push(`Долна част: ${sizeLabel(sizeLower)}`);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl bg-white shadow-xl outline-none"
      >
        <div className="border-b px-6 py-4">
          <h3 id={titleId} className="text-lg font-semibold text-[var(--color-brand-navy)]">
            Подреди кутията
          </h3>
          <p className="text-sm text-gray-500">{orderNumber}</p>
        </div>

        <div className="space-y-5 overflow-y-auto px-6 py-4 text-sm">
          <div className="rounded-lg border-2 border-amber-400 bg-amber-50 px-4 py-3 text-amber-900">
            <span className="font-semibold">Коментар на клиента:</span>{' '}
            <span className="whitespace-pre-wrap">{comment?.trim() ? comment : '—'}</span>
          </div>
          {sizeParts.length > 0 && (
            <p className="text-gray-700">
              <span className="font-semibold">Размери:</span> {sizeParts.join(' · ')}
            </p>
          )}

          {loadError && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-red-700">
              {loadError}
            </p>
          )}
          {!slots && !loadError && <p className="text-gray-500">Зареждане...</p>}

          {slots?.map((slot) => {
            const count = countIn(slot);
            const anyAvailable = slot.variants.some((v) => v.available > 0);
            return (
              <section key={slot.categoryId} aria-label={slot.categoryName} className="space-y-2">
                <h4 className="font-semibold text-[var(--color-brand-navy)]">
                  {slot.categoryName} — {count} от {slot.quantity}
                </h4>
                {!anyAvailable && (
                  <p className="text-gray-500 italic">
                    {slot.isSized
                      ? 'Няма налично облекло в размера на клиента.'
                      : 'Няма налични продукти.'}
                  </p>
                )}
                <ul className="divide-y rounded-lg border">
                  {slot.variants.map((variant) => {
                    const quantity = quantities[variant.variantId] ?? 0;
                    const canAdd = count < slot.quantity && quantity < variant.available;
                    const name = [variant.productName, variant.variantLabel].filter(Boolean).join(' – ');
                    return (
                      <li key={variant.variantId} className="flex items-center gap-3 px-3 py-2">
                        {variant.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={variant.imageUrl}
                            alt=""
                            className="h-10 w-10 rounded border border-gray-200 object-cover"
                          />
                        ) : (
                          <span className="h-10 w-10 rounded border border-dashed border-gray-200" aria-hidden="true" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium text-gray-800">{name}</div>
                          <div className="text-xs text-gray-500">
                            {variant.size && <span>Размер: {sizeLabel(variant.size)} · </span>}
                            <span>Налични: {variant.available}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            aria-label={`Намали ${name}`}
                            onClick={() => change(variant.variantId, -1)}
                            disabled={quantity === 0 || saving}
                            className="h-8 w-8 rounded-full border text-lg leading-none hover:bg-gray-50 disabled:opacity-40"
                          >
                            −
                          </button>
                          <span className="w-6 text-center font-semibold" aria-label={`Избрани ${name}`}>
                            {quantity}
                          </span>
                          <button
                            type="button"
                            aria-label={`Добави ${name}`}
                            onClick={() => change(variant.variantId, 1)}
                            disabled={!canAdd || saving}
                            className="h-8 w-8 rounded-full border text-lg leading-none hover:bg-gray-50 disabled:opacity-40"
                          >
                            +
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}

          {saveError && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-red-700">
              {saveError}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-3 border-t px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg border px-4 py-2 text-sm hover:bg-gray-50 disabled:opacity-50"
          >
            Отказ
          </button>
          <button
            type="button"
            onClick={save}
            disabled={!complete || saving}
            className="rounded-lg bg-[var(--color-brand-orange)] px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {saving ? 'Запазване...' : 'Запази'}
          </button>
        </div>
      </div>
    </div>
  );
}

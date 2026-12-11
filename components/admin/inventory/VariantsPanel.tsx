'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { InventoryMovementWithRefs } from '@/lib/data/inventory';
import type { InventoryCategoryPropertyRow, InventoryVariantRow } from '@/lib/supabase';
import { formatDateTimeShort } from '@/lib/utils/date';
import ImageUpload from './ImageUpload';
import {
  INPUT_CLASS,
  LABEL_CLASS,
  MOVEMENT_REASON_LABELS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  formatChange,
  sendJson,
} from './shared';

export interface VariantWithHistory {
  variant: InventoryVariantRow;
  movements: InventoryMovementWithRefs[];
}

interface VariantsPanelProps {
  productId: string;
  isSized: boolean;
  sizes: Array<{ id: string; label: string }>;
  /** Variant-level custom properties of the category */
  propertyDefinitions: InventoryCategoryPropertyRow[];
  variants: VariantWithHistory[];
  canManage: boolean;
}

export default function VariantsPanel({
  productId,
  isSized,
  sizes,
  propertyDefinitions,
  variants,
  canManage,
}: VariantsPanelProps) {
  const [showNew, setShowNew] = useState(false);

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-[var(--color-brand-navy)]">Варианти</h2>
        {canManage && !showNew && (
          <button type="button" onClick={() => setShowNew(true)} className={PRIMARY_BUTTON_CLASS}>
            + Нов вариант
          </button>
        )}
      </div>

      {canManage && showNew && (
        <div className="bg-white rounded-xl shadow-sm p-5">
          <h3 className="text-base font-semibold text-[var(--color-brand-navy)] mb-3">Нов вариант</h3>
          <VariantForm
            productId={productId}
            isSized={isSized}
            sizes={sizes}
            propertyDefinitions={propertyDefinitions}
            onDone={() => setShowNew(false)}
            onCancel={() => setShowNew(false)}
          />
        </div>
      )}

      {variants.length === 0 ? (
        <p className="bg-white rounded-xl shadow-sm p-6 text-sm text-gray-500">
          Този продукт още няма варианти.
        </p>
      ) : (
        variants.map(({ variant, movements }) => (
          <VariantCard
            key={variant.id}
            variant={variant}
            movements={movements}
            isSized={isSized}
            sizes={sizes}
            propertyDefinitions={propertyDefinitions}
            canManage={canManage}
          />
        ))
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// One variant: summary, stock change, history, edit
// ---------------------------------------------------------------------------

function VariantCard({
  variant,
  movements,
  isSized,
  sizes,
  propertyDefinitions,
  canManage,
}: {
  variant: InventoryVariantRow;
  movements: InventoryMovementWithRefs[];
  isSized: boolean;
  sizes: Array<{ id: string; label: string }>;
  propertyDefinitions: InventoryCategoryPropertyRow[];
  canManage: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const sizeLabel = sizes.find((s) => s.id === variant.size)?.label ?? variant.size;

  return (
    <article
      className={`bg-white rounded-xl shadow-sm p-5 ${variant.is_active ? '' : 'opacity-75'}`}
      data-testid="variant-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {variant.colour_hex && (
            <span
              className="inline-block h-5 w-5 rounded-full border border-gray-300"
              style={{ backgroundColor: variant.colour_hex }}
              title={variant.colour_hex}
            />
          )}
          {variant.image_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={variant.image_url} alt="" className="h-10 w-10 rounded border border-gray-200 object-cover" />
          )}
          <div>
            <p className="font-medium text-gray-900">
              {variant.label || <span className="text-gray-400">Без име</span>}
              {sizeLabel && <span className="ml-2 text-sm text-gray-500">Размер: {sizeLabel}</span>}
            </p>
            {!variant.is_active && <p className="text-xs text-gray-400">Неактивен</p>}
          </div>
        </div>
        <p className="text-sm text-gray-600">
          Наличност:{' '}
          <strong className={`text-lg ${variant.quantity === 0 ? 'text-red-600' : 'text-gray-900'}`}>
            {variant.quantity}
          </strong>
        </p>
      </div>

      {propertyDefinitions.some((d) => variant.properties[d.id]) && (
        <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm text-gray-600">
          {propertyDefinitions
            .filter((d) => variant.properties[d.id])
            .map((d) => (
              <div key={d.id}>
                <dt className="inline text-gray-400">{d.label}: </dt>
                <dd className="inline">{variant.properties[d.id]}</dd>
              </div>
            ))}
        </dl>
      )}

      {canManage && <StockForm variantId={variant.id} />}

      <details className="mt-4">
        <summary className="cursor-pointer text-sm font-medium text-[var(--color-brand-navy)]">История</summary>
        <MovementHistory movements={movements} />
      </details>

      {canManage && (
        <div className="mt-4">
          {editing ? (
            <div className="border-t border-gray-100 pt-4">
              <VariantForm
                productId={variant.product_id}
                variant={variant}
                isSized={isSized}
                sizes={sizes}
                propertyDefinitions={propertyDefinitions}
                onDone={() => setEditing(false)}
                onCancel={() => setEditing(false)}
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="text-sm text-[var(--color-brand-orange)] hover:underline"
            >
              Редактирай варианта
            </button>
          )}
        </div>
      )}
    </article>
  );
}

// ---------------------------------------------------------------------------
// Stock change
// ---------------------------------------------------------------------------

function StockForm({ variantId }: { variantId: string }) {
  const router = useRouter();
  const id = useId();
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('restock');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(false);

    const delta = Number(quantity);
    if (quantity.trim() === '' || !Number.isInteger(delta) || delta === 0) {
      setError('Количеството трябва да е цяло число, различно от 0.');
      return;
    }

    setBusy(true);
    const result = await sendJson(`/api/admin/inventory/variants/${variantId}/movements`, 'POST', {
      delta,
      reason,
      note,
    });
    setBusy(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }
    setQuantity('');
    setNote('');
    setDone(true);
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="mt-4 border-t border-gray-100 pt-4">
      <h4 className="text-sm font-semibold text-gray-700 mb-2">Промяна на наличност</h4>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-28">
          <label htmlFor={`${id}-qty`} className={LABEL_CLASS}>
            Количество
          </label>
          <input
            id={`${id}-qty`}
            type="number"
            step={1}
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            className={INPUT_CLASS}
          />
        </div>
        <div>
          <label htmlFor={`${id}-reason`} className={LABEL_CLASS}>
            Причина
          </label>
          <select
            id={`${id}-reason`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className={INPUT_CLASS}
          >
            <option value="restock">Доставка</option>
            <option value="correction">Корекция</option>
            <option value="write_off">Отписване</option>
          </select>
        </div>
        <div className="flex-1 min-w-[180px]">
          <label htmlFor={`${id}-note`} className={LABEL_CLASS}>
            Бележка
          </label>
          <input
            id={`${id}-note`}
            type="text"
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
            className={INPUT_CLASS}
          />
        </div>
        <button type="submit" disabled={busy} className={SECONDARY_BUTTON_CLASS}>
          Запиши
        </button>
      </div>
      <p className="mt-1 text-xs text-gray-400">
        Бележката е задължителна при „Корекция“ и „Отписване“. При „Отписване“ количеството е отрицателно.
      </p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
      {done && <p className="mt-2 text-sm text-green-600">Наличността е променена.</p>}
    </form>
  );
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

function MovementHistory({ movements }: { movements: InventoryMovementWithRefs[] }) {
  if (movements.length === 0) {
    return <p className="mt-2 text-sm text-gray-500">Още няма промени на наличността.</p>;
  }

  return (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-gray-100 text-left text-xs uppercase text-gray-500">
            <th className="px-2 py-2 font-medium">Дата</th>
            <th className="px-2 py-2 font-medium">Промяна</th>
            <th className="px-2 py-2 font-medium">Остатък</th>
            <th className="px-2 py-2 font-medium">Причина</th>
            <th className="px-2 py-2 font-medium">Бележка</th>
            <th className="px-2 py-2 font-medium">Кой</th>
            <th className="px-2 py-2 font-medium">Поръчка</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-50">
          {movements.map((m) => (
            <tr key={m.id}>
              <td className="px-2 py-2 whitespace-nowrap text-gray-600">{formatDateTimeShort(m.created_at)}</td>
              <td className={`px-2 py-2 font-medium ${m.delta > 0 ? 'text-green-700' : 'text-red-600'}`}>
                {formatChange(m.delta)}
              </td>
              <td className="px-2 py-2">{m.quantity_after}</td>
              <td className="px-2 py-2">{MOVEMENT_REASON_LABELS[m.reason] ?? m.reason}</td>
              <td className="px-2 py-2 text-gray-600">{m.note ?? ''}</td>
              <td className="px-2 py-2 text-gray-600">
                {m.created_by ? m.created_by_name || m.created_by_email || '—' : 'Система'}
              </td>
              <td className="px-2 py-2 text-gray-600">{m.order_number ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Create / edit a variant (never touches quantity)
// ---------------------------------------------------------------------------

function VariantForm({
  productId,
  variant,
  isSized,
  sizes,
  propertyDefinitions,
  onDone,
  onCancel,
}: {
  productId: string;
  variant?: InventoryVariantRow;
  isSized: boolean;
  sizes: Array<{ id: string; label: string }>;
  propertyDefinitions: InventoryCategoryPropertyRow[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const id = useId();

  const [label, setLabel] = useState(variant?.label ?? '');
  const [noColour, setNoColour] = useState(!variant?.colour_hex);
  const [colour, setColour] = useState(variant?.colour_hex ?? '#ff7a00');
  const [size, setSize] = useState(variant?.size ?? '');
  const [imageUrl, setImageUrl] = useState<string | null>(variant?.image_url ?? null);
  const [values, setValues] = useState<Record<string, string>>(variant?.properties ?? {});
  const [isActive, setIsActive] = useState(variant?.is_active ?? true);
  const [sortOrder, setSortOrder] = useState(String(variant?.sort_order ?? 0));
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Photo changes on an existing variant are saved straight away. */
  async function handleImageChange(url: string | null): Promise<string | null> {
    const previous = imageUrl;
    setImageUrl(url);
    if (!variant) return null;
    const result = await sendJson(`/api/admin/inventory/variants/${variant.id}`, 'PATCH', { image_url: url });
    if (!result.ok) {
      setImageUrl(previous);
      return result.error;
    }
    router.refresh();
    return null;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const order = Number(sortOrder);
    if (sortOrder.trim() === '' || !Number.isInteger(order)) {
      setError('Подредбата трябва да е цяло число.');
      return;
    }

    const properties: Record<string, string> = {};
    for (const definition of propertyDefinitions) {
      properties[definition.id] = values[definition.id] ?? '';
    }

    const payload = {
      label,
      colour_hex: noColour ? null : colour,
      ...(isSized ? { size: size === '' ? null : size } : {}),
      ...(variant ? {} : { image_url: imageUrl }),
      properties,
      is_active: isActive,
      sort_order: order,
    };

    setBusy(true);
    const result = variant
      ? await sendJson(`/api/admin/inventory/variants/${variant.id}`, 'PATCH', payload)
      : await sendJson(`/api/admin/inventory/products/${productId}/variants`, 'POST', payload);
    setBusy(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.refresh();
    onDone();
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4 max-w-xl">
      <div>
        <label htmlFor={`${id}-label`} className={LABEL_CLASS}>
          Вариант
        </label>
        <input
          id={`${id}-label`}
          type="text"
          value={label}
          maxLength={200}
          placeholder="напр. ягода, черен"
          onChange={(e) => setLabel(e.target.value)}
          className={INPUT_CLASS}
        />
      </div>

      <div>
        <label htmlFor={`${id}-colour`} className={LABEL_CLASS}>
          Цвят
        </label>
        <div className="flex items-center gap-3">
          <input
            id={`${id}-colour`}
            type="color"
            value={colour}
            disabled={noColour}
            onChange={(e) => setColour(e.target.value)}
            className="h-9 w-14 rounded border border-gray-200 disabled:opacity-40"
          />
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={noColour} onChange={(e) => setNoColour(e.target.checked)} />
            без цвят
          </label>
        </div>
      </div>

      {isSized && (
        <div>
          <label htmlFor={`${id}-size`} className={LABEL_CLASS}>
            Размер
          </label>
          <select id={`${id}-size`} value={size} onChange={(e) => setSize(e.target.value)} className={INPUT_CLASS}>
            <option value="">— изберете —</option>
            {sizes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
      )}

      <ImageUpload
        label="Снимка на варианта"
        value={imageUrl}
        onChange={handleImageChange}
        onBusyChange={setPhotoBusy}
        disabled={busy}
      />

      {propertyDefinitions.map((definition) => (
        <div key={definition.id}>
          <label htmlFor={`${id}-prop-${definition.id}`} className={LABEL_CLASS}>
            {definition.label}
          </label>
          <input
            id={`${id}-prop-${definition.id}`}
            type="text"
            value={values[definition.id] ?? ''}
            maxLength={200}
            onChange={(e) => setValues((prev) => ({ ...prev, [definition.id]: e.target.value }))}
            className={INPUT_CLASS}
          />
        </div>
      ))}

      <label className="flex items-center gap-2 text-sm text-gray-700">
        <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
        Активен
      </label>

      <div>
        <label htmlFor={`${id}-sort`} className={LABEL_CLASS}>
          Подредба
        </label>
        <input
          id={`${id}-sort`}
          type="number"
          step={1}
          value={sortOrder}
          onChange={(e) => setSortOrder(e.target.value)}
          className={INPUT_CLASS}
        />
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      <div className="flex items-center gap-3">
        <button type="submit" disabled={busy || photoBusy} className={PRIMARY_BUTTON_CLASS}>
          {variant ? 'Запази варианта' : 'Добави вариант'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy || photoBusy}
          className="text-sm text-gray-500 hover:text-gray-700 underline disabled:opacity-40 disabled:no-underline"
        >
          Отказ
        </button>
      </div>
    </form>
  );
}

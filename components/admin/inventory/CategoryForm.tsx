'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import type { InventoryCategoryPropertyRow, InventoryPropertyAppliesTo } from '@/lib/supabase';
import {
  INPUT_CLASS,
  LABEL_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  sendJson,
} from './shared';

interface CategoryFormProps {
  category?: {
    id: string;
    name: string;
    is_sized: boolean;
    is_active: boolean;
    sort_order: number;
  };
  properties?: InventoryCategoryPropertyRow[];
}

const APPLIES_TO_LABELS: Record<InventoryPropertyAppliesTo, string> = {
  product: 'Продукт',
  variant: 'Вариант',
};

export default function CategoryForm({ category, properties = [] }: CategoryFormProps) {
  const router = useRouter();
  const id = useId();

  const [name, setName] = useState(category?.name ?? '');
  const [isSized, setIsSized] = useState(category?.is_sized ?? false);
  const [isActive, setIsActive] = useState(category?.is_active ?? true);
  const [sortOrder, setSortOrder] = useState(String(category?.sort_order ?? 0));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);

    const order = Number(sortOrder);
    if (sortOrder.trim() === '' || !Number.isInteger(order)) {
      setError('Подредбата трябва да е цяло число.');
      return;
    }

    const payload = { name, is_sized: isSized, is_active: isActive, sort_order: order };
    setBusy(true);
    const result = category
      ? await sendJson(`/api/admin/inventory/categories/${category.id}`, 'PATCH', payload)
      : await sendJson<{ category: { id: string } }>('/api/admin/inventory/categories', 'POST', payload);
    setBusy(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }

    if (category) {
      setSaved(true);
      router.refresh();
    } else {
      const created = (result.data as { category: { id: string } }).category;
      router.push(`/admin/inventory?category=${created.id}`);
    }
  }

  return (
    <div className="space-y-8">
      <form onSubmit={handleSubmit} noValidate className="space-y-4 max-w-xl">
        <div>
          <label htmlFor={`${id}-name`} className={LABEL_CLASS}>
            Име
          </label>
          <input
            id={`${id}-name`}
            type="text"
            value={name}
            maxLength={200}
            onChange={(e) => setName(e.target.value)}
            className={INPUT_CLASS}
          />
        </div>

        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={isSized} onChange={(e) => setIsSized(e.target.checked)} />
          Облекло (има размери)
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

        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
          Активна
        </label>

        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
        {saved && <p className="text-sm text-green-600">Запазено.</p>}

        <div className="flex items-center gap-3">
          <button type="submit" disabled={busy} className={PRIMARY_BUTTON_CLASS}>
            Запази
          </button>
          <Link href="/admin/inventory" className="text-sm text-gray-500 hover:text-gray-700 underline">
            Отказ
          </Link>
        </div>
      </form>

      {category ? (
        <PropertiesSection categoryId={category.id} properties={properties} />
      ) : (
        <p className="text-sm text-gray-500 max-w-xl">
          Допълнителни характеристики можеш да добавиш, след като създадеш категорията.
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Custom properties
// ---------------------------------------------------------------------------

function PropertiesSection({
  categoryId,
  properties,
}: {
  categoryId: string;
  properties: InventoryCategoryPropertyRow[];
}) {
  const router = useRouter();
  const id = useId();
  const [label, setLabel] = useState('');
  const [appliesTo, setAppliesTo] = useState<InventoryPropertyAppliesTo>('product');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const result = await sendJson(`/api/admin/inventory/categories/${categoryId}/properties`, 'POST', {
      label,
      applies_to: appliesTo,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setLabel('');
    router.refresh();
  }

  return (
    <section className="max-w-xl border-t border-gray-100 pt-6">
      <h2 className="text-lg font-semibold text-[var(--color-brand-navy)] mb-1">Допълнителни характеристики</h2>
      <p className="text-sm text-gray-500 mb-4">
        Размерът, горна/долна част, цветът и веган се задават отделно и не се добавят тук.
      </p>

      {properties.length > 0 && (
        <ul className="mb-4 divide-y divide-gray-100 rounded-lg border border-gray-100">
          {properties.map((property) => (
            <PropertyRow key={property.id} property={property} />
          ))}
        </ul>
      )}

      <form onSubmit={handleAdd} noValidate className="flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[180px]">
          <label htmlFor={`${id}-label`} className={LABEL_CLASS}>
            Име на характеристиката
          </label>
          <input
            id={`${id}-label`}
            type="text"
            value={label}
            maxLength={200}
            onChange={(e) => setLabel(e.target.value)}
            className={INPUT_CLASS}
          />
        </div>
        <div>
          <label htmlFor={`${id}-applies`} className={LABEL_CLASS}>
            Отнася се за
          </label>
          <select
            id={`${id}-applies`}
            value={appliesTo}
            onChange={(e) => setAppliesTo(e.target.value as InventoryPropertyAppliesTo)}
            className={INPUT_CLASS}
          >
            <option value="product">Продукт</option>
            <option value="variant">Вариант</option>
          </select>
        </div>
        <button type="submit" disabled={busy} className={SECONDARY_BUTTON_CLASS}>
          Добави характеристика
        </button>
      </form>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
    </section>
  );
}

function PropertyRow({ property }: { property: InventoryCategoryPropertyRow }) {
  const router = useRouter();
  const [label, setLabel] = useState(property.label);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleRename() {
    setError(null);
    setBusy(true);
    const result = await sendJson(`/api/admin/inventory/properties/${property.id}`, 'PATCH', { label });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.refresh();
  }

  async function handleDelete() {
    if (!window.confirm(`Сигурни ли си, че искаш да изтриеш характеристиката „${property.label}“?`)) return;
    setError(null);
    setBusy(true);
    const result = await sendJson(`/api/admin/inventory/properties/${property.id}`, 'DELETE');
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.refresh();
  }

  return (
    <li className="p-3">
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="text"
          aria-label={`Име на характеристиката „${property.label}“`}
          value={label}
          maxLength={200}
          onChange={(e) => setLabel(e.target.value)}
          className={`${INPUT_CLASS} flex-1 min-w-[160px]`}
        />
        <span className="text-xs text-gray-500">Отнася се за: {APPLIES_TO_LABELS[property.applies_to]}</span>
        <button
          type="button"
          onClick={handleRename}
          disabled={busy || label === property.label}
          className="text-sm text-[var(--color-brand-orange)] hover:underline disabled:opacity-40"
        >
          Преименувай
        </button>
        <button
          type="button"
          onClick={handleDelete}
          disabled={busy}
          className="text-sm text-red-500 hover:text-red-700 disabled:opacity-40"
        >
          Изтрий
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-1 text-sm text-red-600">
          {error}
        </p>
      )}
    </li>
  );
}

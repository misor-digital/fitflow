'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import type { GarmentPart, InventoryCategoryPropertyRow, InventoryProductRow } from '@/lib/supabase';
import ImageUpload from './ImageUpload';
import { INPUT_CLASS, LABEL_CLASS, PRIMARY_BUTTON_CLASS, sendJson } from './shared';

interface ProductFormProps {
  category: { id: string; name: string; is_sized: boolean };
  /** Product-level custom properties of the category */
  propertyDefinitions: InventoryCategoryPropertyRow[];
  /** Omit to create a new product in `category` */
  product?: InventoryProductRow;
}

export default function ProductForm({ category, propertyDefinitions, product }: ProductFormProps) {
  const router = useRouter();
  const id = useId();
  const isEdit = Boolean(product);

  const [name, setName] = useState(product?.name ?? '');
  const [description, setDescription] = useState(product?.description ?? '');
  const [imageUrl, setImageUrl] = useState<string | null>(product?.image_url ?? null);
  const [isVegan, setIsVegan] = useState(product?.is_vegan ?? false);
  const [garmentPart, setGarmentPart] = useState<GarmentPart | ''>(product?.garment_part ?? '');
  const [values, setValues] = useState<Record<string, string>>(product?.properties ?? {});
  const [isActive, setIsActive] = useState(product?.is_active ?? true);
  const [sortOrder, setSortOrder] = useState(String(product?.sort_order ?? 0));
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  /** Photo changes on an existing product are saved straight away. */
  async function handleImageChange(url: string | null): Promise<string | null> {
    const previous = imageUrl;
    setImageUrl(url);
    setSaved(null);
    if (!product) return null;
    const result = await sendJson(`/api/admin/inventory/products/${product.id}`, 'PATCH', { image_url: url });
    if (!result.ok) {
      setImageUrl(previous);
      return result.error;
    }
    setSaved(url ? 'Снимката е запазена.' : 'Снимката е премахната.');
    router.refresh();
    return null;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(null);

    const order = Number(sortOrder);
    if (sortOrder.trim() === '' || !Number.isInteger(order)) {
      setError('Подредбата трябва да е цяло число.');
      return;
    }

    // Only definitions of this category are sent; empty values are dropped by the server.
    const properties: Record<string, string> = {};
    for (const definition of propertyDefinitions) {
      properties[definition.id] = values[definition.id] ?? '';
    }

    const payload = {
      name,
      description,
      // On an existing product the photo is saved only by the photo control itself.
      ...(product ? {} : { image_url: imageUrl }),
      is_vegan: isVegan,
      ...(category.is_sized ? { garment_part: garmentPart === '' ? null : garmentPart } : {}),
      properties,
      is_active: isActive,
      sort_order: order,
    };

    setBusy(true);
    const result = product
      ? await sendJson(`/api/admin/inventory/products/${product.id}`, 'PATCH', payload)
      : await sendJson<{ product: { id: string } }>('/api/admin/inventory/products', 'POST', {
          ...payload,
          category_id: category.id,
        });
    setBusy(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }

    if (product) {
      setSaved('Запазено.');
      router.refresh();
    } else {
      const created = (result.data as { product: { id: string } }).product;
      router.push(`/admin/inventory/products/${created.id}`);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4 max-w-xl">
      <div>
        <label htmlFor={`${id}-category`} className={LABEL_CLASS}>
          Категория
        </label>
        <input id={`${id}-category`} type="text" value={category.name} readOnly disabled className={INPUT_CLASS} />
        {isEdit && <p className="mt-1 text-xs text-gray-400">Категорията не може да се променя.</p>}
      </div>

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

      <div>
        <label htmlFor={`${id}-description`} className={LABEL_CLASS}>
          Описание
        </label>
        <textarea
          id={`${id}-description`}
          value={description}
          maxLength={2000}
          rows={3}
          onChange={(e) => setDescription(e.target.value)}
          className={INPUT_CLASS}
        />
      </div>

      <label className="flex items-center gap-2 text-sm text-gray-700">
        <input type="checkbox" checked={isVegan} onChange={(e) => setIsVegan(e.target.checked)} />
        Веган
      </label>

      {category.is_sized && (
        <div>
          <label htmlFor={`${id}-part`} className={LABEL_CLASS}>
            Горна или долна част
          </label>
          <select
            id={`${id}-part`}
            value={garmentPart}
            onChange={(e) => setGarmentPart(e.target.value as GarmentPart | '')}
            className={INPUT_CLASS}
          >
            <option value="">— изберете —</option>
            <option value="top">Горна част</option>
            <option value="bottom">Долна част</option>
          </select>
        </div>
      )}

      <ImageUpload
        label="Снимка"
        value={imageUrl}
        onChange={handleImageChange}
        onBusyChange={setPhotoBusy}
        disabled={busy}
      />
      {isEdit && <p className="-mt-2 text-xs text-gray-400">Снимката се запазва веднага след качване.</p>}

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
      {saved && <p className="text-sm text-green-600">{saved}</p>}

      <div className="flex items-center gap-3">
        <button type="submit" disabled={busy || photoBusy} className={PRIMARY_BUTTON_CLASS}>
          Запази
        </button>
        {!isEdit && (
          <Link
            href={`/admin/inventory?category=${category.id}`}
            className="text-sm text-gray-500 hover:text-gray-700 underline"
          >
            Отказ
          </Link>
        )}
      </div>
    </form>
  );
}

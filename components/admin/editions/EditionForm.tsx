'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import type { EditionMode, EditionTier } from '@/lib/supabase/types';
import {
  EDITION_MODES,
  EDITION_MODE_LABELS,
  EDITION_PAGE_PATH,
  EDITION_TIERS,
  EDITION_TIER_LABELS,
} from '@/lib/editions/tiers';
import { EDITION_PRESETS, EDITION_PRESET_IDS, EDITION_PRESET_LABELS } from '@/lib/editions/presets';
import {
  INPUT_CLASS,
  LABEL_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  sendJson,
} from '@/components/admin/inventory/shared';

export interface EditionFormCategory {
  id: string;
  name: string;
  is_active: boolean;
}

export interface EditionFormProduct {
  id: string;
  name: string;
  category_id: string;
  is_active: boolean;
}

export interface EditionFormEdition {
  id: string;
  /** `updated_at` as loaded; a save is refused (409) if the edition changed since */
  updated_at: string;
  slug: string;
  name: string;
  intro: string | null;
  is_active: boolean;
  archived_at: string | null;
  modes: EditionMode[];
  tiers: EditionTier[];
  delivery_working_days: number;
  preset: string;
  sort_order: number;
  slots: Array<{ tier: EditionTier; category_id: string; quantity: number }>;
  product_ids: string[];
}

interface EditionFormProps {
  edition?: EditionFormEdition;
  categories: EditionFormCategory[];
  products: EditionFormProduct[];
  /** Current prices of the one-time boxes, by tier (null when unknown) */
  prices: Record<EditionTier, string | null>;
}

interface SlotRow {
  key: string;
  category_id: string;
  quantity: string;
}

let rowCounter = 0;
function newRowKey(): string {
  rowCounter += 1;
  return `row-${rowCounter}`;
}

function initialRows(edition: EditionFormEdition | undefined): Record<EditionTier, SlotRow[]> {
  // Stable keys (not the counter), so server and browser render the same ids
  const rows: Record<EditionTier, SlotRow[]> = { standard: [], premium: [] };
  for (const slot of edition?.slots ?? []) {
    rows[slot.tier].push({
      key: `saved-${slot.tier}-${rows[slot.tier].length}`,
      category_id: slot.category_id,
      quantity: String(slot.quantity),
    });
  }
  return rows;
}

export default function EditionForm({ edition, categories, products, prices }: EditionFormProps) {
  const router = useRouter();
  const id = useId();

  const [name, setName] = useState(edition?.name ?? '');
  const [slug, setSlug] = useState(edition?.slug ?? '');
  const [intro, setIntro] = useState(edition?.intro ?? '');
  const [modes, setModes] = useState<EditionMode[]>(edition?.modes ?? ['self_pick', 'staff_pick']);
  const [tiers, setTiers] = useState<EditionTier[]>(edition?.tiers ?? []);
  const [rows, setRows] = useState<Record<EditionTier, SlotRow[]>>(() => initialRows(edition));
  const [deliveryDays, setDeliveryDays] = useState(String(edition?.delivery_working_days ?? 3));
  const [productIds, setProductIds] = useState<string[]>(edition?.product_ids ?? []);
  const [preset, setPreset] = useState(edition?.preset ?? 'default');
  const [sortOrder, setSortOrder] = useState(String(edition?.sort_order ?? 0));
  const [isActive, setIsActive] = useState(edition?.is_active ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  // The version of the edition this form is based on; moves forward only with our own saves
  const [revision, setRevision] = useState(edition?.updated_at ?? null);

  // Categories in the slots of the enabled tiers: only their products can go in the limit list.
  const slotCategoryIds = new Set<string>();
  for (const tier of tiers) {
    for (const row of rows[tier]) {
      if (row.category_id) slotCategoryIds.add(row.category_id);
    }
  }
  const limitGroups = categories
    .filter((c) => slotCategoryIds.has(c.id))
    .map((category) => ({
      category,
      // Active products, plus products already in the list that were switched off since
      products: products.filter(
        (p) => p.category_id === category.id && (p.is_active || productIds.includes(p.id)),
      ),
    }))
    .filter((group) => group.products.length > 0);

  function toggleIn<T>(list: T[], value: T, on: boolean): T[] {
    const without = list.filter((v) => v !== value);
    return on ? [...without, value] : without;
  }

  function updateRow(tier: EditionTier, key: string, patch: Partial<SlotRow>) {
    setRows((current) => ({
      ...current,
      [tier]: current[tier].map((row) => (row.key === key ? { ...row, ...patch } : row)),
    }));
  }

  function addRow(tier: EditionTier) {
    setRows((current) => ({
      ...current,
      [tier]: [...current[tier], { key: newRowKey(), category_id: '', quantity: '1' }],
    }));
  }

  function removeRow(tier: EditionTier, key: string) {
    setRows((current) => ({ ...current, [tier]: current[tier].filter((row) => row.key !== key) }));
  }

  /** Reset every field of the form from a saved edition. */
  function applySaved(committed: EditionFormEdition) {
    setRevision(committed.updated_at);
    setName(committed.name);
    setSlug(committed.slug);
    setIntro(committed.intro ?? '');
    setModes(committed.modes);
    setTiers(committed.tiers);
    setRows(initialRows(committed));
    setDeliveryDays(String(committed.delivery_working_days));
    setProductIds(committed.product_ids);
    setPreset(committed.preset);
    setSortOrder(String(committed.sort_order));
    setIsActive(committed.is_active);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);

    const days = Number(deliveryDays);
    if (deliveryDays.trim() === '' || !Number.isInteger(days)) {
      setError('Доставката трябва да е между 1 и 15 работни дни.');
      return;
    }
    const order = Number(sortOrder);
    if (sortOrder.trim() === '' || !Number.isInteger(order)) {
      setError('Подредбата трябва да е цяло число.');
      return;
    }

    const slots: Array<{ tier: EditionTier; category_id: string; quantity: number }> = [];
    for (const tier of EDITION_TIERS) {
      if (!tiers.includes(tier)) continue;
      for (const row of rows[tier]) {
        const quantity = Number(row.quantity);
        if (row.category_id === '') {
          setError(`Изберете категория във всеки ред на „${EDITION_TIER_LABELS[tier]}“.`);
          return;
        }
        if (row.quantity.trim() === '' || !Number.isInteger(quantity)) {
          setError('Броят трябва да е цяло число от 1 до 20.');
          return;
        }
        slots.push({ tier, category_id: row.category_id, quantity });
      }
    }

    const payload = {
      name: name.trim(),
      slug: slug.trim(),
      intro: intro.trim() === '' ? null : intro,
      modes,
      tiers,
      slots,
      delivery_working_days: days,
      // Only products from the categories still in the slots; the server checks this too
      product_ids: productIds.filter((pid) => {
        const product = products.find((p) => p.id === pid);
        return product !== undefined && slotCategoryIds.has(product.category_id);
      }),
      preset,
      sort_order: order,
      is_active: isActive,
    };

    setBusy(true);
    const result = edition
      ? await sendJson<{ edition: EditionFormEdition }>(`/api/admin/editions/${edition.id}`, 'PATCH', {
          ...payload,
          expectedUpdatedAt: revision,
        })
      : await sendJson('/api/admin/editions', 'POST', payload);
    setBusy(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }

    if (edition) {
      // Everything is reset from what the save committed (including the on/off state and the
      // version), never from a later read that another writer's change could have reached.
      applySaved((result.data as { edition: EditionFormEdition }).edition);
      setSaved(true);
      router.refresh();
    } else {
      router.push('/admin/editions');
      router.refresh();
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-5 max-w-2xl">
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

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
        <label htmlFor={`${id}-slug`} className={LABEL_CLASS}>
          Адрес (slug)
        </label>
        <input
          id={`${id}-slug`}
          type="text"
          value={slug}
          maxLength={100}
          onChange={(e) => setSlug(e.target.value)}
          className={INPUT_CLASS}
        />
        <p className="mt-1 text-xs text-gray-500">
          Адрес на страницата: <span className="font-mono">{`${EDITION_PAGE_PATH}/${slug.trim()}`}</span>
        </p>
      </div>

      <div>
        <label htmlFor={`${id}-intro`} className={LABEL_CLASS}>
          Въведение
        </label>
        <textarea
          id={`${id}-intro`}
          value={intro}
          rows={3}
          maxLength={2000}
          onChange={(e) => setIntro(e.target.value)}
          className={INPUT_CLASS}
        />
      </div>

      <fieldset>
        <legend className={LABEL_CLASS}>Начини на поръчка</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {EDITION_MODES.map((mode) => (
            <label key={mode} className="flex items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={modes.includes(mode)}
                onChange={(e) => setModes((current) => toggleIn(current, mode, e.target.checked))}
              />
              {EDITION_MODE_LABELS[mode]}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className={LABEL_CLASS}>Видове кутии</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {EDITION_TIERS.map((tier) => (
            <label key={tier} className="flex items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={tiers.includes(tier)}
                onChange={(e) => setTiers((current) => toggleIn(current, tier, e.target.checked))}
              />
              {EDITION_TIER_LABELS[tier]}
            </label>
          ))}
        </div>
        {(prices.standard !== null || prices.premium !== null) && (
          <p className="mt-2 text-xs text-gray-500">
            Цената е като на еднократната кутия: Стандартна {prices.standard ?? '—'}, Премиум {prices.premium ?? '—'}.
          </p>
        )}
      </fieldset>

      {EDITION_TIERS.filter((tier) => tiers.includes(tier)).map((tier) => (
        <section
          key={tier}
          role="group"
          aria-label={`Съдържание – ${EDITION_TIER_LABELS[tier]}`}
          className="rounded-lg border border-gray-200 p-4 space-y-3"
        >
          <h2 className="text-sm font-semibold text-[var(--color-brand-navy)]">
            Съдържание – {EDITION_TIER_LABELS[tier]}
          </h2>

          {rows[tier].map((row) => {
            // An inactive category stays selectable only where it is already chosen
            const options = categories.filter((c) => c.is_active || c.id === row.category_id);
            return (
              <div key={row.key} className="flex flex-wrap items-end gap-3" data-testid="slot-row">
                <div className="flex-1 min-w-[12rem]">
                  <label htmlFor={`${id}-${row.key}-category`} className={LABEL_CLASS}>
                    Категория
                  </label>
                  <select
                    id={`${id}-${row.key}-category`}
                    value={row.category_id}
                    onChange={(e) => updateRow(tier, row.key, { category_id: e.target.value })}
                    className={INPUT_CLASS}
                  >
                    <option value="">Изберете категория</option>
                    {options.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                        {category.is_active ? '' : ' (неактивна)'}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="w-24">
                  <label htmlFor={`${id}-${row.key}-quantity`} className={LABEL_CLASS}>
                    Брой
                  </label>
                  <input
                    id={`${id}-${row.key}-quantity`}
                    type="number"
                    min={1}
                    max={20}
                    step={1}
                    value={row.quantity}
                    onChange={(e) => updateRow(tier, row.key, { quantity: e.target.value })}
                    className={INPUT_CLASS}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => removeRow(tier, row.key)}
                  className="pb-2 text-sm text-red-600 hover:text-red-800"
                >
                  Премахни
                </button>
              </div>
            );
          })}

          <button type="button" onClick={() => addRow(tier)} className={SECONDARY_BUTTON_CLASS}>
            + Добави категория
          </button>
        </section>
      ))}

      <div className="max-w-[14rem]">
        <label htmlFor={`${id}-days`} className={LABEL_CLASS}>
          Доставка до (работни дни)
        </label>
        <input
          id={`${id}-days`}
          type="number"
          min={1}
          max={15}
          step={1}
          value={deliveryDays}
          onChange={(e) => setDeliveryDays(e.target.value)}
          className={INPUT_CLASS}
        />
      </div>

      <fieldset>
        <legend className={LABEL_CLASS}>Ограничи до продукти</legend>
        {limitGroups.length === 0 ? (
          <p className="text-sm text-gray-500">Първо добавете категории към съдържанието на кутията.</p>
        ) : (
          <div className="max-h-64 space-y-3 overflow-y-auto rounded-lg border border-gray-200 p-3">
            {limitGroups.map(({ category, products: groupProducts }) => (
              <div key={category.id}>
                <p className="mb-1 text-xs font-semibold uppercase text-gray-500">{category.name}</p>
                <div className="space-y-1">
                  {groupProducts.map((product) => (
                    <label key={product.id} className="flex items-center gap-2 text-sm text-gray-700">
                      <input
                        type="checkbox"
                        checked={productIds.includes(product.id)}
                        onChange={(e) => setProductIds((current) => toggleIn(current, product.id, e.target.checked))}
                      />
                      {product.name}
                      {!product.is_active && <span className="text-xs text-gray-400">(неактивен)</span>}
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="mt-1 text-xs text-gray-500">
          Ако не изберете нищо, се показват всички активни продукти от категориите.
        </p>
      </fieldset>

      <div className="max-w-[14rem]">
        <label htmlFor={`${id}-preset`} className={LABEL_CLASS}>
          Стил
        </label>
        <select
          id={`${id}-preset`}
          value={preset}
          onChange={(e) => setPreset(e.target.value)}
          className={INPUT_CLASS}
        >
          {EDITION_PRESET_IDS.map((presetId) => (
            <option key={presetId} value={presetId}>
              {EDITION_PRESET_LABELS[presetId]}
            </option>
          ))}
        </select>
        <ul className="mt-2 flex flex-wrap gap-3">
          {EDITION_PRESET_IDS.map((presetId) => (
            <li
              key={presetId}
              className={`flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs ${
                presetId === preset ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-600'
              }`}
            >
              <span
                aria-hidden="true"
                className="inline-block h-3.5 w-3.5 rounded-full border border-gray-300"
                style={{ backgroundColor: EDITION_PRESETS[presetId].vars['--edition-accent'] }}
              />
              {EDITION_PRESET_LABELS[presetId]}
            </li>
          ))}
        </ul>
      </div>

      <div className="max-w-[14rem]">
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
        <input
          type="checkbox"
          checked={isActive}
          disabled={edition?.archived_at !== null && edition?.archived_at !== undefined}
          onChange={(e) => setIsActive(e.target.checked)}
        />
        Активна
      </label>
      {edition?.archived_at && (
        <p className="text-xs text-gray-500">Възстановете кутията от архива, за да я активирате.</p>
      )}

      {saved && <p className="text-sm text-green-600">Запазено.</p>}

      <div className="flex items-center gap-3">
        <button type="submit" disabled={busy} className={PRIMARY_BUTTON_CLASS}>
          Запази
        </button>
        <Link href="/admin/editions" className="text-sm text-gray-500 hover:text-gray-700 underline">
          Отказ
        </Link>
      </div>
    </form>
  );
}

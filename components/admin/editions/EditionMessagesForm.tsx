'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { EditionMode, EditionTier } from '@/lib/supabase/types';
import {
  EDITION_MODES,
  EDITION_MODE_LABELS,
  EDITION_TIERS,
  EDITION_TIER_LABELS,
} from '@/lib/editions/tiers';
import {
  INPUT_CLASS,
  LABEL_CLASS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
  sendJson,
} from '@/components/admin/inventory/shared';

export interface EditionMessageFormValue {
  body: string;
  tiers: EditionTier[];
  modes: EditionMode[];
  show_on_page: boolean;
  show_in_checkout: boolean;
  show_in_email: boolean;
}

interface EditionMessagesFormProps {
  editionId: string;
  messages: EditionMessageFormValue[];
  /** What the edition offers: the defaults of a new message */
  editionTiers: EditionTier[];
  editionModes: EditionMode[];
}

interface Row extends EditionMessageFormValue {
  key: string;
}

const MAX_MESSAGES = 10;
const MAX_LENGTH = 1000;

const PLACES = [
  { field: 'show_on_page', label: 'На страницата на кутията' },
  { field: 'show_in_checkout', label: 'При поръчката' },
  { field: 'show_in_email', label: 'В имейла за потвърждение' },
] as const;

let rowCounter = 0;

function toggle<T>(list: T[], value: T, on: boolean, order: readonly T[]): T[] {
  const next = on ? [...list.filter((v) => v !== value), value] : list.filter((v) => v !== value);
  return order.filter((v) => next.includes(v));
}

/** Customer notices of a special box, saved on their own (they do not change the box's revision). */
export default function EditionMessagesForm({
  editionId,
  messages,
  editionTiers,
  editionModes,
}: EditionMessagesFormProps) {
  const router = useRouter();
  const id = useId();
  const [rows, setRows] = useState<Row[]>(() =>
    messages.map((message, index) => ({ ...message, key: `saved-${index}` })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function update(key: string, patch: Partial<EditionMessageFormValue>) {
    setSaved(false);
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  function addRow() {
    setSaved(false);
    rowCounter += 1;
    setRows((current) => [
      ...current,
      {
        key: `new-${rowCounter}`,
        body: '',
        tiers: [...editionTiers],
        modes: [...editionModes],
        show_on_page: true,
        show_in_checkout: true,
        show_in_email: true,
      },
    ]);
  }

  function removeRow(key: string) {
    setSaved(false);
    setRows((current) => current.filter((row) => row.key !== key));
  }

  async function handleSave() {
    setError(null);
    setSaved(false);
    setBusy(true);
    const result = await sendJson<{ messages: EditionMessageFormValue[] }>(
      `/api/admin/editions/${editionId}/messages`,
      'PUT',
      {
        messages: rows.map((row) => ({
          body: row.body,
          tiers: row.tiers,
          modes: row.modes,
          show_on_page: row.show_on_page,
          show_in_checkout: row.show_in_checkout,
          show_in_email: row.show_in_email,
        })),
      },
    );
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setRows(result.data.messages.map((message, index) => ({ ...message, key: `saved-${Date.now()}-${index}` })));
    setSaved(true);
    router.refresh();
  }

  return (
    <section aria-labelledby={`${id}-heading`} className="space-y-4 max-w-2xl">
      <div>
        <h2 id={`${id}-heading`} className="text-lg font-semibold text-[var(--color-brand-navy)]">
          Съобщения към клиента
        </h2>
        <p className="text-sm text-gray-500">
          Кратки бележки, например „Възможна замяна на размер до 05.01.2027.“ Всяко се показва само за избраните видове
          кутии и начини на поръчка, на отбелязаните места. Запазването им не прекъсва клиентите, които в момента
          поръчват.
        </p>
      </div>

      {rows.length === 0 && <p className="text-sm text-gray-500">Няма съобщения.</p>}

      {rows.map((row, index) => (
        <div
          key={row.key}
          role="group"
          aria-label={`Съобщение ${index + 1}`}
          className="space-y-3 rounded-lg border border-gray-200 p-4"
        >
          <div>
            <label htmlFor={`${id}-${row.key}-body`} className={LABEL_CLASS}>
              Текст
            </label>
            <textarea
              id={`${id}-${row.key}-body`}
              rows={2}
              maxLength={MAX_LENGTH}
              value={row.body}
              onChange={(e) => update(row.key, { body: e.target.value })}
              className={INPUT_CLASS}
            />
          </div>

          <fieldset>
            <legend className={LABEL_CLASS}>Вид кутия</legend>
            <div className="flex flex-wrap gap-4">
              {EDITION_TIERS.map((tier) => (
                <label key={tier} className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={row.tiers.includes(tier)}
                    onChange={(e) => update(row.key, { tiers: toggle(row.tiers, tier, e.target.checked, EDITION_TIERS) })}
                  />
                  {EDITION_TIER_LABELS[tier]}
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className={LABEL_CLASS}>Начин на поръчка</legend>
            <div className="flex flex-wrap gap-4">
              {EDITION_MODES.map((mode) => (
                <label key={mode} className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={row.modes.includes(mode)}
                    onChange={(e) => update(row.key, { modes: toggle(row.modes, mode, e.target.checked, EDITION_MODES) })}
                  />
                  {EDITION_MODE_LABELS[mode]}
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className={LABEL_CLASS}>Къде се показва</legend>
            <div className="flex flex-wrap gap-4">
              {PLACES.map((place) => (
                <label key={place.field} className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={row[place.field]}
                    onChange={(e) => update(row.key, { [place.field]: e.target.checked })}
                  />
                  {place.label}
                </label>
              ))}
            </div>
          </fieldset>

          <button
            type="button"
            onClick={() => removeRow(row.key)}
            className="text-sm text-red-500 hover:text-red-700"
          >
            Премахни
          </button>
        </div>
      ))}

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {saved && <p className="text-sm text-green-600">Съобщенията са запазени.</p>}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={addRow}
          disabled={busy || rows.length >= MAX_MESSAGES}
          className={SECONDARY_BUTTON_CLASS}
        >
          + Добави съобщение
        </button>
        <button type="button" onClick={handleSave} disabled={busy} className={PRIMARY_BUTTON_CLASS}>
          Запази съобщенията
        </button>
      </div>
    </section>
  );
}

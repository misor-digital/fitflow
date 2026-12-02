'use client';

import type { EditionMode } from '@/lib/supabase/types';
import { EDITION_MODE_LABELS } from '@/lib/editions/tiers';

interface ModePickerProps {
  /** The ways the edition can be ordered, in the order they are shown */
  modes: EditionMode[];
  selected: EditionMode | null;
  onSelect: (mode: EditionMode) => void;
}

const MODE_DESCRIPTIONS: Record<EditionMode, string> = {
  self_pick: 'Подреди кутията сам от наличните продукти.',
  staff_pick: 'Ние ще подберем продуктите за теб.',
};

/** "Как да подредим кутията?": shown when the edition offers both ways to order. */
export default function ModePicker({ modes, selected, onSelect }: ModePickerProps) {
  return (
    <section aria-labelledby="edition-mode-heading">
      <h2
        id="edition-mode-heading"
        className="mb-6 text-center text-2xl font-bold text-[var(--edition-ink)] sm:text-3xl"
      >
        Как да подредим кутията?
      </h2>
      <div className="mx-auto grid max-w-2xl gap-4 sm:gap-6 md:grid-cols-2">
        {modes.map((mode) => {
          const isSelected = mode === selected;
          return (
            <button
              key={mode}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelect(mode)}
              className={`rounded-xl border-2 p-5 text-left shadow-lg transition-colors sm:rounded-2xl sm:p-6 ${
                isSelected
                  ? 'border-[var(--edition-accent)] bg-[var(--edition-accent-soft)]'
                  : 'border-gray-200 bg-[var(--edition-surface)] hover:border-[var(--edition-accent)]'
              }`}
            >
              <span className="mb-2 block text-xl font-bold text-[var(--edition-ink)] sm:text-2xl">
                {EDITION_MODE_LABELS[mode]}
              </span>
              <span className="block text-sm text-gray-600">{MODE_DESCRIPTIONS[mode]}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

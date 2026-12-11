'use client';

import type { EditionTier } from '@/lib/supabase/types';
import type { StorefrontTier } from '@/lib/data/edition-storefront';
import type { PricesMap } from '@/lib/catalog';
import { EDITION_TIER_LABELS, TIER_BOX_TYPE } from '@/lib/editions/tiers';
import { formatSlotSummary } from '@/lib/editions/wizard';
import PriceDisplay from '@/components/PriceDisplay';

interface TierPickerProps {
  tiers: StorefrontTier[];
  selected: EditionTier | null;
  prices: PricesMap;
  onSelect: (tier: EditionTier) => void;
  /** "Остави избора на нас": a tier that cannot be filled any more is disabled and marked „Изчерпано“ */
  staffPick?: boolean;
}

export default function TierPicker({ tiers, selected, prices, onSelect, staffPick = false }: TierPickerProps) {
  return (
    <section aria-labelledby="edition-tier-heading">
      <h2
        id="edition-tier-heading"
        className="mb-6 text-center text-2xl font-bold text-[var(--edition-ink)] sm:text-3xl"
      >
        Избери вида кутия
      </h2>
      <div
        className={`mx-auto grid max-w-2xl gap-4 sm:gap-6 ${tiers.length > 1 ? 'md:grid-cols-2' : ''}`}
      >
        {tiers.map((tier) => {
          const soldOut = staffPick && !tier.staffPickAvailable;
          const isSelected = tier.tier === selected && !soldOut;
          const price = prices[TIER_BOX_TYPE[tier.tier]];
          return (
            <button
              key={tier.tier}
              type="button"
              aria-pressed={isSelected}
              disabled={soldOut}
              onClick={() => onSelect(tier.tier)}
              className={`rounded-xl border-2 p-5 text-left shadow-lg transition-colors sm:rounded-2xl sm:p-6 ${
                soldOut
                  ? 'cursor-not-allowed border-gray-200 bg-gray-100 opacity-60'
                  : isSelected
                    ? 'border-[var(--edition-accent)] bg-[var(--edition-accent-soft)]'
                    : 'border-gray-200 bg-[var(--edition-surface)] hover:border-[var(--edition-accent)]'
              }`}
            >
              <span className="mb-2 flex items-center justify-between gap-2 text-xl font-bold text-[var(--edition-ink)] sm:text-2xl">
                {EDITION_TIER_LABELS[tier.tier]}
                {soldOut && (
                  <span className="rounded-full bg-gray-200 px-3 py-0.5 text-xs font-semibold uppercase text-gray-600">
                    Изчерпано
                  </span>
                )}
              </span>
              <span className="mb-4 block text-xs text-gray-600 sm:text-sm">{formatSlotSummary(tier)}</span>
              {price && <PriceDisplay priceInfo={price} />}
            </button>
          );
        })}
      </div>
    </section>
  );
}

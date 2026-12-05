'use client';

import type { StorefrontCategory, StorefrontTierSlot } from '@/lib/data/edition-storefront';
import { visibleProducts } from '@/lib/editions/wizard';
import ProductCard from './ProductCard';

export type SectionLock = 'tier' | 'size' | null;

interface SlotSectionProps {
  slot: StorefrontTierSlot;
  category: StorefrontCategory | undefined;
  /** Why the section cannot be used yet, if it cannot */
  lock: SectionLock;
  /** Units chosen in this slot */
  count: number;
  /** True for a moment after the customer tried to choose more than the slot holds */
  overLimit: boolean;
  sizeUpper: string;
  sizeLower: string;
  quantities: Map<string, number>;
  onSelect: (variantId: string) => void;
  onStep: (variantId: string, delta: 1 | -1) => void;
  /** Remove every chosen item of this section */
  onClear: () => void;
  clearDisabled?: boolean;
}

export default function SlotSection({
  slot,
  category,
  lock,
  count,
  overLimit,
  sizeUpper,
  sizeLower,
  quantities,
  onSelect,
  onStep,
  onClear,
  clearDisabled = false,
}: SlotSectionProps) {
  const full = count === slot.quantity;
  const products = category ? visibleProducts(category, sizeUpper, sizeLower) : [];
  const needsSizeFirst = slot.isSized && (!sizeUpper || !sizeLower);

  return (
    <section
      aria-label={slot.categoryName}
      className="rounded-2xl bg-gray-50 p-4 sm:p-6"
    >
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-lg font-bold text-[var(--edition-ink)] sm:text-xl">{slot.categoryName}</h3>
        <span
          className={`rounded-full px-3 py-0.5 text-sm font-semibold ${
            full
              ? 'bg-[var(--edition-accent)] text-white'
              : 'bg-[var(--edition-accent-soft)] text-[var(--edition-ink)]'
          }`}
        >
          {count} от {slot.quantity}
        </span>
        {count > 0 && lock === null && (
          <button
            type="button"
            aria-label={`Изчисти ${slot.categoryName}`}
            onClick={onClear}
            disabled={clearDisabled}
            className="text-sm font-semibold text-[var(--edition-accent-text)] underline underline-offset-2 hover:opacity-70 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Изчисти
          </button>
        )}
        {overLimit && (
          <span role="status" className="text-sm font-semibold text-[var(--edition-accent-text)]">
            Можеш да избереш до {slot.quantity}
          </span>
        )}
        {lock && (
          <span className="text-sm text-gray-500">
            {lock === 'tier' ? 'Първо избери вида кутия' : 'Първо избери размер'}
          </span>
        )}
      </div>

      {/* inert keeps a dimmed section out of reach of the mouse, the keyboard and screen readers */}
      <div inert={lock !== null} className={lock ? 'opacity-50' : ''}>
        {slot.isSized && needsSizeFirst ? null : products.length === 0 ? (
          <p className="text-sm text-gray-500">
            {slot.isSized ? 'Няма налично облекло в този размер.' : 'Няма налични продукти.'}
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3">
            {products.map((product) => (
              <ProductCard
                key={product.id}
                category={category!}
                product={product}
                slotCount={slot.quantity}
                sizeUpper={sizeUpper}
                sizeLower={sizeLower}
                quantities={quantities}
                onSelect={onSelect}
                onStep={onStep}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

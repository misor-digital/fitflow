'use client';

import { useState } from 'react';
import type { StorefrontCategory, StorefrontProduct, StorefrontVariant } from '@/lib/data/edition-storefront';
import { visibleVariants } from '@/lib/editions/wizard';
import ProductModal from './ProductModal';

interface ProductCardProps {
  category: StorefrontCategory;
  product: StorefrontProduct;
  /** How many places the slot has; with 1 a new choice replaces the old one, with more a stepper is shown */
  slotCount: number;
  sizeUpper: string;
  sizeLower: string;
  /** Selected quantity per variant id (only this box's items) */
  quantities: Map<string, number>;
  onSelect: (variantId: string) => void;
  onStep: (variantId: string, delta: 1 | -1) => void;
}

function variantText(variant: StorefrontVariant, isSized: boolean): string {
  return [variant.label, isSized ? variant.size : null].filter(Boolean).join(' · ');
}

export default function ProductCard({
  category,
  product,
  slotCount,
  sizeUpper,
  sizeLower,
  quantities,
  onSelect,
  onStep,
}: ProductCardProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const variants = visibleVariants(category, product, sizeUpper, sizeLower);
  const current =
    variants.find((v) => v.id === picked) ??
    variants.find((v) => (quantities.get(v.id) ?? 0) > 0) ??
    variants.find((v) => v.available > 0) ??
    variants[0];
  if (!current) return null;

  const quantity = quantities.get(current.id) ?? 0;
  const soldOut = current.available <= 0;
  const disabled = soldOut && quantity === 0;
  const imageUrl = current.imageUrl ?? product.imageUrl;
  const showChips = variants.length > 1 || variants.some((v) => v.colourHex || v.label);
  const properties = [...product.properties, ...current.properties];
  // A sold-out card is faded; the dialog stays outside the faded parts
  const fade = disabled ? 'opacity-60' : '';

  return (
    <div
      role="group"
      aria-label={product.name}
      className={`flex flex-col overflow-hidden rounded-xl border-2 bg-[var(--edition-surface)] shadow-md ${
        quantity > 0 ? 'border-[var(--edition-accent)]' : 'border-transparent'
      }`}
    >
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={imageUrl} alt={product.name} className={`aspect-square w-full bg-gray-50 object-cover ${fade}`} />
      ) : (
        <div
          aria-hidden="true"
          className={`flex aspect-square w-full items-center justify-center bg-gradient-to-br from-gray-50 to-gray-100 text-5xl font-bold text-gray-300 ${fade}`}
        >
          {product.name.charAt(0).toUpperCase()}
        </div>
      )}

      <div className={`flex flex-1 flex-col gap-2 p-3 sm:p-4 ${fade}`}>
        <div className="flex items-start justify-between gap-2">
          <h4 className="text-sm font-bold leading-tight text-[var(--edition-ink)] sm:text-base">{product.name}</h4>
          {product.isVegan && (
            <span className="shrink-0 rounded-full bg-green-100 px-2 py-0.5 text-[0.65rem] font-semibold text-green-700">
              веган
            </span>
          )}
        </div>

        {properties.length > 0 && (
          <div className="space-y-0.5 text-xs text-gray-500">
            {properties.map((property, i) => (
              <p key={`${property.label}-${i}`}>
                {property.label}: {property.value}
              </p>
            ))}
          </div>
        )}

        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="self-start text-xs font-semibold text-[var(--edition-ink)] underline underline-offset-2 hover:opacity-70"
        >
          Повече
        </button>

        {showChips && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Вариант на ${product.name}`}>
            {variants.map((variant) => (
              <button
                key={variant.id}
                type="button"
                aria-pressed={variant.id === current.id}
                onClick={() => setPicked(variant.id)}
                className={`inline-flex items-center gap-1.5 rounded-full border-2 px-2.5 py-1 text-xs font-semibold transition-colors ${
                  variant.id === current.id
                    ? 'border-[var(--edition-accent)] bg-[var(--edition-accent-soft)] text-[var(--edition-ink)]'
                    : 'border-gray-200 text-gray-600 hover:border-gray-300'
                } ${variant.available <= 0 ? 'line-through opacity-60' : ''}`}
              >
                {variant.colourHex && (
                  <span
                    aria-hidden="true"
                    className="inline-block h-3.5 w-3.5 rounded-full border border-gray-300"
                    style={{ backgroundColor: variant.colourHex }}
                  />
                )}
                {variantText(variant, category.isSized) || 'Стандартен'}
              </button>
            ))}
          </div>
        )}

        <div className="mt-auto space-y-2 pt-1">
          <p className="min-h-4 text-xs font-semibold">
            {soldOut ? (
              <span className="text-red-600">Изчерпано</span>
            ) : current.available === 1 ? (
              <span className="text-[var(--edition-accent-text)]">Последна бройка</span>
            ) : slotCount > 1 ? (
              <span className="text-gray-500">Налични: {current.available}</span>
            ) : null}
          </p>

          <button
            type="button"
            disabled={disabled}
            aria-pressed={quantity > 0}
            onClick={() => onSelect(current.id)}
            className={`w-full rounded-full border-2 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:border-gray-200 disabled:bg-gray-100 disabled:text-gray-400 ${
              quantity > 0
                ? 'border-[var(--edition-accent)] bg-[var(--edition-accent)] text-white'
                : 'border-[var(--edition-accent)] bg-[var(--edition-surface)] text-[var(--edition-accent-text)] hover:bg-[var(--edition-accent-soft)]'
            }`}
          >
            {quantity > 0 ? 'Избрано ✓' : 'Избери'}
          </button>

          {slotCount > 1 && quantity > 0 && (
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                aria-label="Намали"
                onClick={() => onStep(current.id, -1)}
                className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-gray-300 text-lg font-bold leading-none text-[var(--edition-ink)] hover:border-[var(--edition-accent)]"
              >
                −
              </button>
              <span className="min-w-6 text-center text-base font-bold text-[var(--edition-ink)]" aria-live="polite">
                {quantity}
              </span>
              <button
                type="button"
                aria-label="Увеличи"
                aria-disabled={quantity >= current.available}
                onClick={() => onStep(current.id, 1)}
                className={`flex h-8 w-8 items-center justify-center rounded-full border-2 text-lg font-bold leading-none text-[var(--edition-ink)] ${
                  quantity >= current.available
                    ? 'cursor-not-allowed border-gray-200 opacity-50'
                    : 'border-gray-300 hover:border-[var(--edition-accent)]'
                }`}
              >
                +
              </button>
            </div>
          )}
        </div>
      </div>

      {modalOpen && (
        <ProductModal product={product} variant={current} onClose={() => setModalOpen(false)} />
      )}
    </div>
  );
}

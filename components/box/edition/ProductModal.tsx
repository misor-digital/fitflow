'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { StorefrontProduct, StorefrontVariant } from '@/lib/data/edition-storefront';

interface ProductModalProps {
  product: StorefrontProduct;
  variant: StorefrontVariant;
  onClose: () => void;
}

/** Larger image, description and properties of a product. Closes on Esc, on the backdrop and with „Затвори“. */
export default function ProductModal({ product, variant, onClose }: ProductModalProps) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const imageUrl = variant.imageUrl ?? product.imageUrl;
  const properties = [...product.properties, ...variant.properties];

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={product.name}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-[var(--edition-surface)] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={imageUrl} alt={product.name} className="aspect-square w-full rounded-t-2xl object-cover" />
        ) : (
          <div className="flex aspect-video w-full items-center justify-center rounded-t-2xl bg-gray-100 text-6xl font-bold text-gray-300">
            {product.name.charAt(0).toUpperCase()}
          </div>
        )}
        <div className="p-5 sm:p-6">
          <div className="mb-2 flex items-start justify-between gap-3">
            <h3 className="text-xl font-bold text-[var(--edition-ink)]">{product.name}</h3>
            {product.isVegan && (
              <span className="shrink-0 rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-700">
                веган
              </span>
            )}
          </div>
          {product.description && <p className="mb-3 text-sm text-gray-600">{product.description}</p>}
          {properties.length > 0 && (
            <ul className="mb-4 space-y-1 text-sm text-gray-600">
              {properties.map((property, i) => (
                <li key={`${property.label}-${i}`}>
                  {property.label}: {property.value}
                </li>
              ))}
            </ul>
          )}
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            className="w-full rounded-full border-2 border-[var(--edition-ink)] py-2.5 text-sm font-semibold text-[var(--edition-ink)] transition-colors hover:bg-gray-50"
          >
            Затвори
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

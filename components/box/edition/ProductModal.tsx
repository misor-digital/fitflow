'use client';

import { useEffect, useId, useRef } from 'react';
import type { StorefrontProduct, StorefrontVariant } from '@/lib/data/edition-storefront';

interface ProductModalProps {
  product: StorefrontProduct;
  variant: StorefrontVariant;
  onClose: () => void;
}

/**
 * Larger image, description and properties of a product, in a native modal dialog: it sits
 * inside the edition page (so it keeps the preset's styles), keeps the keyboard focus inside,
 * closes on Esc, on the backdrop and with „Затвори“, and gives the focus back to „Повече“.
 */
export default function ProductModal({ product, variant, onClose }: ProductModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  // Open as a modal (never with `open` or show()): the page behind becomes inert and the
  // dialog goes to the top layer. The focus is also kept inside by hand, because a dialog
  // with a single control would otherwise hand Tab over to the page or the browser.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();

    const focusables = () =>
      Array.from(
        dialog.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
      );

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!dialog!.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }

    function onFocusIn(event: FocusEvent) {
      if (event.target instanceof Node && !dialog!.contains(event.target)) focusables()[0]?.focus();
    }

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, []);

  // Closing the dialog first lets the browser return the focus to the button that opened it
  function close() {
    dialogRef.current?.close();
    onClose();
  }

  const imageUrl = variant.imageUrl ?? product.imageUrl;
  const properties = [...product.properties, ...variant.properties];

  return (
    <dialog
      ref={dialogRef}
      aria-modal="true"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        // A click on the backdrop lands on the dialog element itself
        if (event.target === dialogRef.current) close();
      }}
      className="m-auto max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-[var(--edition-surface)] p-0 text-[var(--edition-ink)] shadow-2xl backdrop:bg-black/50"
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
          <h3 id={titleId} className="text-xl font-bold text-[var(--edition-ink)]">{product.name}</h3>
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
          type="button"
          onClick={close}
          className="w-full rounded-full border-2 border-[var(--edition-ink)] py-2.5 text-sm font-semibold text-[var(--edition-ink)] transition-colors hover:bg-gray-50"
        >
          Затвори
        </button>
      </div>
    </dialog>
  );
}

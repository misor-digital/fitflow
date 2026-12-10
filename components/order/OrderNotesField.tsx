'use client';

import { useOrderStore } from '@/store/orderStore';

/** Longest order note the order page accepts (the order and subscription APIs enforce the same limit). */
export const ORDER_NOTES_MAX_LENGTH = 500;

/**
 * Optional free-text notes for the whole order. Saved to the order store as
 * the customer types, so they survive a reload and show on the review page.
 */
export default function OrderNotesField() {
  const notes = useOrderStore((s) => s.additionalNotes);
  const setAdditionalNotes = useOrderStore((s) => s.setAdditionalNotes);

  return (
    <div className="bg-white rounded-xl sm:rounded-2xl p-4 sm:p-6 shadow-lg">
      <label
        htmlFor="order-notes"
        className="block text-sm sm:text-base font-semibold text-[var(--color-brand-navy)] mb-1.5"
      >
        Бележки към поръчката
      </label>
      <textarea
        id="order-notes"
        value={notes}
        onChange={(e) => setAdditionalNotes(e.target.value)}
        placeholder="Нещо, което искаш да знаем за поръчката (по желание)"
        maxLength={ORDER_NOTES_MAX_LENGTH}
        rows={3}
        className="w-full p-3 sm:p-4 border-2 border-gray-300 rounded-lg sm:rounded-xl focus:outline-none focus:border-[var(--color-brand-orange)] text-[var(--color-brand-navy)] placeholder:text-gray-400 text-sm sm:text-base"
      />
      <p className="text-xs sm:text-sm text-gray-500 text-right mt-1">
        {notes.length}/{ORDER_NOTES_MAX_LENGTH}
      </p>
    </div>
  );
}

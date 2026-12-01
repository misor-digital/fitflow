'use client';

import { useEffect, useState } from 'react';
import { useOrderStore } from '@/store/orderStore';
import { reserveBox, type SoldOutItem } from '@/lib/editions/reservation-client';
import { editionDraftKey } from '@/lib/editions/wizard';

interface ReservationCountdownProps {
  /** The reserved items turned out to be taken while re-reserving */
  onSoldOut: (error: string, soldOut: SoldOutItem[]) => void;
  /** True while the order is being sent: no renewal may start then */
  disabled: boolean;
}

function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Shown on the details and confirmation steps of a "Избери сам" order: how long
 * the items are held. When the time is up the order can still go through if the
 * items are still free, and "Запази отново" holds them again.
 */
export default function ReservationCountdown({ onSoldOut, disabled }: ReservationCountdownProps) {
  const expiresAt = useOrderStore((s) => s.reservationExpiresAt);
  // The renewal lock lives in the store: it survives leaving and returning to the checkout
  const renewing = useOrderStore((s) => s.reservationRenewing !== null);
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);

  const expiresMs = expiresAt ? new Date(expiresAt).getTime() : NaN;
  const expired = Number.isFinite(expiresMs) && expiresMs <= now;

  useEffect(() => {
    if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= expiresMs) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [expiresMs]);

  async function renew() {
    const state = useOrderStore.getState();
    if (state.reservationRenewing) return;
    if (!state.editionSlug || !state.editionTier || state.editionItems.length === 0) return;
    // The box this renewal is for: if it changes while we wait, the answer is not applied
    const draftKey = editionDraftKey(state);
    const lock = state.startRenewal();
    setError(null);
    let result: Awaited<ReturnType<typeof reserveBox>>;
    try {
      result = await reserveBox(state.editionSlug, {
        tier: state.editionTier,
        sizeUpper: state.editionSizeUpper,
        sizeLower: state.editionSizeLower,
        items: state.editionItems,
      });
    } finally {
      // Whatever happened, the order may go on once the request is over
      useOrderStore.getState().finishRenewal(lock);
    }
    if (editionDraftKey(useOrderStore.getState()) !== draftKey) return;

    if (result.ok) {
      if (useOrderStore.getState().renewReservation(draftKey, result.reservation.reservationId, result.reservation.expiresAt)) {
        setNow(Date.now());
      }
    } else if (result.soldOut.length > 0) {
      onSoldOut(result.error, result.soldOut);
    } else {
      setError(result.error);
    }
  }

  if (!Number.isFinite(expiresMs)) return null;

  if (expired) {
    return (
      <div className="mb-6 rounded-xl border-l-4 border-[var(--color-brand-orange)] bg-orange-50 p-4 text-sm text-[var(--color-brand-navy)] sm:text-base">
        <p className="font-semibold">
          Резервацията изтече. Ще проверим дали продуктите са още налични, когато потвърдиш поръчката.
        </p>
        <button
          type="button"
          onClick={renew}
          disabled={renewing || disabled}
          className="mt-3 rounded-full bg-[var(--color-brand-orange)] px-5 py-2 text-sm font-semibold text-white shadow transition-colors hover:bg-[var(--color-brand-orange-dark)] disabled:cursor-not-allowed disabled:bg-gray-300"
        >
          Запази отново
        </button>
        {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      </div>
    );
  }

  return (
    <div className="mb-6 rounded-xl bg-orange-50 p-3 text-center text-sm font-semibold text-[var(--color-brand-navy)] sm:text-base">
      Продуктите са запазени за теб още {formatRemaining(expiresMs - now)}.
    </div>
  );
}

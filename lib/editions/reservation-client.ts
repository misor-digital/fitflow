/**
 * Browser side of the reservation API (POST /api/editions/[slug]/reservation):
 * used by the edition page (on continue) and by the countdown ("Запази отново").
 */

import type { EditionItemInput } from '@/lib/order/types';
import type { EditionTier } from '@/lib/supabase/types';
import { formatVariantName } from './wizard';

export interface SoldOutItem {
  variantId: string;
  productName: string;
  variantLabel: string;
  size: string | null;
}

export interface ReservationMade {
  reservationId: string;
  expiresAt: string;
  tier: EditionTier;
  sizeUpper: string | null;
  sizeLower: string | null;
  items: EditionItemInput[];
}

export type ReserveResult =
  | { ok: true; reservation: ReservationMade }
  | { ok: false; error: string; soldOut: SoldOutItem[] };

const NETWORK_ERROR = 'Няма връзка със сървъра. Опитай отново.';

/**
 * Reservation requests of this browser tab run one at a time, in the order they were made:
 * the answer of an older request can then never arrive after (and overwrite) a newer one.
 */
let reservationQueue: Promise<unknown> = Promise.resolve();

/** Reserve a whole box. Never throws: a failure is returned as `{ ok: false }`. */
export function reserveBox(
  slug: string,
  box: { tier: EditionTier; sizeUpper: string; sizeLower: string; items: EditionItemInput[] },
): Promise<ReserveResult> {
  const run = reservationQueue.then(() => sendReservation(slug, box));
  reservationQueue = run;
  return run;
}

async function sendReservation(
  slug: string,
  box: { tier: EditionTier; sizeUpper: string; sizeLower: string; items: EditionItemInput[] },
): Promise<ReserveResult> {
  try {
    const response = await fetch(`/api/editions/${encodeURIComponent(slug)}/reservation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tier: box.tier,
        sizeUpper: box.sizeUpper || undefined,
        sizeLower: box.sizeLower || undefined,
        items: box.items.map((i) => ({ variantId: i.variantId, quantity: i.quantity })),
      }),
    });
    const data = await response.json().catch(() => ({}));

    if (response.status === 201 && typeof data.reservationId === 'string') {
      return {
        ok: true,
        reservation: {
          reservationId: data.reservationId,
          expiresAt: data.expiresAt,
          tier: data.tier,
          sizeUpper: data.sizeUpper ?? null,
          sizeLower: data.sizeLower ?? null,
          items: data.items,
        },
      };
    }

    return {
      ok: false,
      error: typeof data.error === 'string' ? data.error : NETWORK_ERROR,
      soldOut: response.status === 409 && Array.isArray(data.soldOut) ? data.soldOut : [],
    };
  } catch {
    return { ok: false, error: NETWORK_ERROR, soldOut: [] };
  }
}

/** The names of sold-out items as shown to the customer. */
export function soldOutNames(soldOut: SoldOutItem[]): string[] {
  return soldOut.map((item) => formatVariantName(item));
}

/**
 * Release the visitor's own hold (DELETE /api/editions/[slug]/reservation), for when the
 * customer leaves "Избери сам" for "Остави избора на нас": a staff-pick order must not be
 * refused because of the customer's own hold. Runs in the same queue as reserveBox, so a
 * reservation still being made is released too. Returns whether the hold is gone; never throws.
 */
export function releaseReservation(slug: string): Promise<boolean> {
  const run = reservationQueue.then(() => sendRelease(slug));
  reservationQueue = run;
  return run;
}

async function sendRelease(slug: string): Promise<boolean> {
  try {
    const response = await fetch(`/api/editions/${encodeURIComponent(slug)}/reservation`, {
      method: 'DELETE',
    });
    return response.ok;
  } catch {
    return false;
  }
}

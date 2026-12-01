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

export type ReserveResult = (
  | { ok: true; reservation: ReservationMade }
  | { ok: false; error: string; soldOut: SoldOutItem[] }
) & {
  /** Numbers the requests of this tab in the order they were made (see releaseIfLatest) */
  requestId: number;
};

const NETWORK_ERROR = 'Няма връзка със сървъра. Опитай отново.';

/**
 * Reservation requests of this browser tab run one at a time, in the order they were made:
 * the answer of an older request can then never arrive after (and overwrite) a newer one.
 */
let reservationQueue: Promise<unknown> = Promise.resolve();
let lastRequestId = 0;

/** Reserve a whole box. Never throws: a failure is returned as `{ ok: false }`. */
export function reserveBox(
  slug: string,
  box: { tier: EditionTier; sizeUpper: string; sizeLower: string; items: EditionItemInput[] },
): Promise<ReserveResult> {
  const requestId = ++lastRequestId;
  const run = reservationQueue.then(async () => ({ ...(await sendReservation(slug, box)), requestId }));
  reservationQueue = run;
  return run;
}

/**
 * Give back the hold of a request whose answer nobody uses any more (the customer left the page).
 * Skipped when a newer request was made meanwhile: the visitor has one hold, and that
 * newer request replaces or owns it.
 */
export function releaseIfLatest(slug: string, requestId: number): void {
  reservationQueue = reservationQueue.then(async () => {
    if (requestId !== lastRequestId) return;
    try {
      await fetch(`/api/editions/${encodeURIComponent(slug)}/reservation`, { method: 'DELETE' });
    } catch {
      // the hold runs out by itself after 15 minutes
    }
  });
}

async function sendReservation(
  slug: string,
  box: { tier: EditionTier; sizeUpper: string; sizeLower: string; items: EditionItemInput[] },
): Promise<
  | { ok: true; reservation: ReservationMade }
  | { ok: false; error: string; soldOut: SoldOutItem[] }
> {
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

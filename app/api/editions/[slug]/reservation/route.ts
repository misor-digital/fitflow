import { type NextRequest, NextResponse } from 'next/server';
import { getEditionBySlug } from '@/lib/data/editions';
import { ReservationError, holdsActiveReservation, releaseInventoryReservation, reserveInventory } from '@/lib/data/inventory-reservations';
import {
  INVALID_REQUEST_MESSAGE,
  MAX_SELECTION_ITEMS,
  UNAVAILABLE_MESSAGE,
  validateSelfPickSelection,
  type SelectionInputItem,
} from '@/lib/editions/selection';
import {
  getOrCreateReservationToken,
  readReservationToken,
  setReservationCookie,
} from '@/lib/editions/reservation-cookie';
import { EDITION_TIERS } from '@/lib/editions/tiers';
import type { EditionTier } from '@/lib/supabase/types';
import { EDITION_NOT_FOUND_MESSAGE, rateLimitReservations, rejectForeignRequest, SERVER_ERROR_MESSAGE } from '../../_shared';

const NO_STORE = { 'Cache-Control': 'no-store' };

function json(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

interface ReservationBody {
  tier: EditionTier;
  sizeUpper: string | null;
  sizeLower: string | null;
  items: SelectionInputItem[];
}

/** Check the types of the body (the rules are checked by validateSelfPickSelection). */
async function readBody(request: NextRequest): Promise<ReservationBody | null> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;

  if (typeof body.tier !== 'string' || !EDITION_TIERS.includes(body.tier as EditionTier)) return null;

  const sizes: Array<string | null> = [];
  for (const key of ['sizeUpper', 'sizeLower']) {
    const value = body[key];
    if (value === undefined || value === null) sizes.push(null);
    else if (typeof value === 'string' && value.length <= 20) sizes.push(value);
    else return null;
  }

  if (!Array.isArray(body.items) || body.items.length > MAX_SELECTION_ITEMS) return null;
  const items: SelectionInputItem[] = [];
  for (const entry of body.items as unknown[]) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null;
    const { variantId, quantity } = entry as Record<string, unknown>;
    if (typeof variantId !== 'string' || typeof quantity !== 'number') return null;
    items.push({ variantId, quantity });
  }

  return { tier: body.tier as EditionTier, sizeUpper: sizes[0], sizeLower: sizes[1], items };
}

// POST /api/editions/:slug/reservation - reserve a whole box for 15 minutes (all-or-nothing)
// Replaces the visitor's previous reservation. Never changes stock.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
): Promise<NextResponse> {
  try {
    const foreign = rejectForeignRequest(request, { requireJson: true });
    if (foreign) return foreign;

    const limited = await rateLimitReservations();
    if (limited) return limited;

    const body = await readBody(request);
    if (!body) return json({ error: INVALID_REQUEST_MESSAGE }, 400);

    const { slug } = await params;
    const edition = await getEditionBySlug(slug);
    if (!edition) return json({ error: EDITION_NOT_FOUND_MESSAGE }, 404);

    const selection = await validateSelfPickSelection({ edition, ...body });
    if (!selection.ok) return json({ error: selection.errors[0] }, 400);

    const token = await getOrCreateReservationToken();

    try {
      const reservation = await reserveInventory({
        token,
        editionId: edition.id,
        editionUpdatedAt: edition.updated_at,
        tier: selection.tier,
        sizeUpper: selection.sizeUpper,
        sizeLower: selection.sizeLower,
        slots: selection.slots,
        productIds: selection.productIds,
        items: selection.items.map((i) => ({ variantId: i.variantId, quantity: i.quantity })),
      });

      await setReservationCookie(token);
      return json(
        {
          reservationId: reservation.id,
          expiresAt: reservation.expires_at,
          tier: reservation.tier,
          sizeUpper: reservation.size_upper,
          sizeLower: reservation.size_lower,
          items: selection.items,
        },
        201,
      );
    } catch (err) {
      if (err instanceof ReservationError) {
        if (err.code === 'EDITION_INACTIVE') return json({ error: UNAVAILABLE_MESSAGE }, 409);
        if (err.code === 'EDITION_CHANGED') return json({ error: err.message }, 409);
        if (err.code === 'SOLD_OUT') {
          const soldOut = selection.items
            .filter((i) => err.variantIds.includes(i.variantId))
            .map((i) => ({
              variantId: i.variantId,
              productName: i.productName,
              variantLabel: i.variantLabel,
              size: i.size,
            }));
          return json({ error: err.message, soldOut }, 409);
        }
      }
      throw err;
    }
  } catch (err) {
    console.error('POST /api/editions/[slug]/reservation error:', err);
    return json({ error: SERVER_ERROR_MESSAGE }, 500);
  }
}

// DELETE /api/editions/:slug/reservation - release the visitor's active reservation FOR THIS EDITION
// (204 also when there is none, when it belongs to another edition, or the slug is unknown)
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
): Promise<NextResponse> {
  try {
    const foreign = rejectForeignRequest(request);
    if (foreign) return foreign;

    // Nothing to release without the visitor's cookie: answer before the reservation quota,
    // so a first-time visitor is never blocked by a release that has nothing to do
    const token = await readReservationToken();
    if (!token) return new NextResponse(null, { status: 204, headers: NO_STORE });

    // A release that has nothing to do (unknown slug, or the cookie's hold belongs to another
    // edition) answers 204 before the quota: only an actual release counts against it. The
    // release itself stays the atomic, edition-scoped database function.
    const { slug } = await params;
    const edition = await getEditionBySlug(slug);
    if (!edition || !(await holdsActiveReservation(token, edition.id))) {
      return new NextResponse(null, { status: 204, headers: NO_STORE });
    }

    const limited = await rateLimitReservations();
    if (limited) return limited;

    await releaseInventoryReservation(token, edition.id);

    return new NextResponse(null, { status: 204, headers: NO_STORE });
  } catch (err) {
    console.error('DELETE /api/editions/[slug]/reservation error:', err);
    return json({ error: SERVER_ERROR_MESSAGE }, 500);
  }
}

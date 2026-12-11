/**
 * Inventory reservations data access layer
 * Server-only wrappers around the reservation functions of the database.
 * A reservation never changes stock and never writes movements.
 */

import 'server-only';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type {
  EditionTier,
  InventoryReservationRow,
  ReservationSlotSnapshot,
} from '@/lib/supabase';

/** How long a reservation holds the items, in minutes. */
export const RESERVATION_TTL_MINUTES = 15;

export type ReservationErrorCode = 'SOLD_OUT' | 'EDITION_INACTIVE' | 'EDITION_CHANGED' | 'DB_ERROR';

export class ReservationError extends Error {
  readonly code: ReservationErrorCode;
  /** For SOLD_OUT: the variants that are no longer available */
  readonly variantIds: string[];

  constructor(code: ReservationErrorCode, message: string, variantIds: string[] = []) {
    super(message);
    this.name = 'ReservationError';
    this.code = code;
    this.variantIds = variantIds;
  }
}

const UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function toReservationError(context: string, error: unknown): ReservationError {
  const message =
    typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message: unknown }).message)
      : '';

  if (message.includes('EDITION_INACTIVE')) {
    return new ReservationError('EDITION_INACTIVE', 'Тази кутия в момента не е достъпна.');
  }
  if (message.includes('EDITION_CHANGED')) {
    return new ReservationError('EDITION_CHANGED', 'Кутията току-що беше променена. Моля, презареди страницата.');
  }
  const soldOut = /SOLD_OUT:(.*)$/.exec(message);
  if (soldOut) {
    return new ReservationError(
      'SOLD_OUT',
      'Някои продукти вече не са налични.',
      (soldOut[1].match(UUID_IN_TEXT) ?? []).map((id) => id.toLowerCase()),
    );
  }

  console.error(`Reservations: ${context}:`, error);
  return new ReservationError('DB_ERROR', 'Грешка при резервирането. Опитайте отново.');
}

export interface ReserveInventoryInput {
  token: string;
  editionId: string;
  /** The edition's `updated_at` as read when the selection was validated */
  editionUpdatedAt: string;
  tier: EditionTier;
  sizeUpper: string | null;
  sizeLower: string | null;
  /** Snapshot of the tier's slots */
  slots: ReservationSlotSnapshot[];
  /** Snapshot of the edition's product limit; null = no limit */
  productIds: string[] | null;
  items: Array<{ variantId: string; quantity: number }>;
}

/**
 * Reserve a whole box for 15 minutes, all-or-nothing. Replaces the token's
 * previous active reservation. Throws ReservationError (SOLD_OUT with the
 * variant ids, EDITION_INACTIVE, EDITION_CHANGED or DB_ERROR); then nothing was changed.
 */
export async function reserveInventory(input: ReserveInventoryInput): Promise<InventoryReservationRow> {
  const { data, error } = await supabaseAdmin.rpc('reserve_inventory', {
    p_token: input.token,
    p_edition_id: input.editionId,
    p_tier: input.tier,
    p_size_upper: input.sizeUpper,
    p_size_lower: input.sizeLower,
    p_edition_slots: input.slots,
    p_edition_product_ids: input.productIds,
    p_items: input.items.map((i) => ({ variant_id: i.variantId, quantity: i.quantity })),
    p_expected_edition_updated_at: input.editionUpdatedAt,
    p_ttl_minutes: RESERVATION_TTL_MINUTES,
  });
  if (error) throw toReservationError('reserving', error);
  return data as InventoryReservationRow;
}

/**
 * Whether the token holds an active reservation made for this edition (a cheap read, used to
 * tell a release that has something to do from one that is a no-op).
 */
export async function holdsActiveReservation(token: string, editionId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('inventory_reservations')
    .select('id')
    .eq('token', token)
    .eq('edition_id', editionId)
    .eq('status', 'active')
    .limit(1);
  if (error) throw toReservationError('reading the hold', error);
  return (data ?? []).length > 0;
}

/**
 * Release the token's active reservation, but only if it was made for this edition
 * (nothing happens otherwise, so a hold for another box is never touched).
 * Returns whether one was released.
 */
export async function releaseInventoryReservation(token: string, editionId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.rpc('release_inventory_reservation', {
    p_token: token,
    p_edition_id: editionId,
  });
  if (error) throw toReservationError('releasing', error);
  return data === true;
}

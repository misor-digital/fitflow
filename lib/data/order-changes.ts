/**
 * Order changes - Data Access Layer
 *
 * Change history recorded for every edit or cancellation after checkout, the
 * staff review queue built on it, and the one-time codes and short unlocks
 * that let a guest change or cancel their order.
 */

import 'server-only';

import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type {
  OrderChangeInsert,
  OrderChangeRow,
  OrderChangeType,
  OrderRow,
} from '@/lib/supabase/types';

// ============================================================================
// Saving edits
// ============================================================================

export interface ApplyOrderChangeParams {
  orderId: string;
  /** `updated_at` of the order the change was computed from. */
  expectedUpdatedAt: string;
  updates: Record<string, unknown>;
  changes: Omit<OrderChangeInsert, 'order_id'>[];
  /** Refuse while a waybill exists or is being created (delivery edits). */
  requiresNoShipment: boolean;
  /** Thank-you popup: the one-time token must still match and be valid. */
  personalizationToken?: string | null;
}

/**
 * Save an edit and its history rows in one transaction.
 * Returns null when the order is no longer editable, changed since it was
 * read, has a waybill (for delivery edits), or the token no longer matches.
 */
export async function applyOrderChange(params: ApplyOrderChangeParams): Promise<OrderRow | null> {
  const { data, error } = await supabaseAdmin.rpc('apply_order_change', {
    p_order_id: params.orderId,
    p_expected_updated_at: params.expectedUpdatedAt,
    p_updates: params.updates,
    p_changes: params.changes as unknown as Record<string, unknown>[],
    p_requires_no_shipment: params.requiresNoShipment,
    p_personalization_token: params.personalizationToken ?? null,
  });

  if (error) {
    console.error('Error applying order change:', error);
    throw new Error('Failed to save the order change.');
  }

  const rows = (data ?? []) as unknown as OrderRow[];
  return rows[0] ?? null;
}

/** Record change rows that were not saved through applyOrderChange (e.g. cancellations). */
export async function recordOrderChanges(rows: OrderChangeInsert[]): Promise<void> {
  if (rows.length === 0) return;
  const { error } = await supabaseAdmin.from('order_changes').insert(rows);
  if (error) {
    console.error('Error recording order changes:', error);
    throw new Error('Failed to record the order change.');
  }
}

/** Undo the "also applied to the subscription" mark when the subscription update failed. */
export async function clearChangesSubscriptionMark(
  orderId: string,
  subscriptionId: string,
  since: string,
): Promise<void> {
  const { error } = await supabaseAdmin
    .from('order_changes')
    .update({ applied_to_subscription_id: null })
    .eq('order_id', orderId)
    .eq('applied_to_subscription_id', subscriptionId)
    .gte('created_at', since);
  if (error) {
    console.error('Error clearing subscription mark on order changes:', error);
  }
}

// ============================================================================
// Review queue
// ============================================================================

/** A change row with the order it belongs to, for the staff queue. */
export interface OrderChangeWithOrder extends OrderChangeRow {
  order: Pick<OrderRow, 'id' | 'order_number' | 'status' | 'customer_first_name' | 'customer_last_name' | 'customer_email'> | null;
}

/** Changes made by customers and guests (staff changes are reviewed when made). */
export async function getOrderChangesForReview(options: {
  reviewed: boolean;
  type?: OrderChangeType;
  limit?: number;
}): Promise<OrderChangeWithOrder[]> {
  let query = supabaseAdmin
    .from('order_changes')
    .select('*, order:orders(id, order_number, status, customer_first_name, customer_last_name, customer_email)')
    .neq('author_type', 'staff');

  query = options.reviewed ? query.not('reviewed_at', 'is', null) : query.is('reviewed_at', null);
  if (options.type) query = query.eq('change_type', options.type);

  const { data, error } = await query
    .order(options.reviewed ? 'reviewed_at' : 'created_at', { ascending: !options.reviewed })
    .limit(options.limit ?? 200);

  if (error) {
    console.error('Error fetching order changes for review:', error);
    throw new Error('Failed to load order changes.');
  }

  const rows = (data ?? []) as unknown as OrderChangeWithOrder[];
  // Cancellations first, then oldest first (newest reviewed first for history).
  return rows.sort((a, b) => {
    const ac = a.change_type === 'cancellation' ? 0 : 1;
    const bc = b.change_type === 'cancellation' ? 0 : 1;
    return ac - bc;
  });
}

/** Unreviewed customer changes, cancellations counted separately. */
export async function getUnreviewedOrderChangeCounts(): Promise<{ cancellations: number; other: number }> {
  const base = () =>
    supabaseAdmin
      .from('order_changes')
      .select('id', { count: 'exact', head: true })
      .is('reviewed_at', null)
      .neq('author_type', 'staff');

  const [cancellations, other] = await Promise.all([
    base().eq('change_type', 'cancellation'),
    base().neq('change_type', 'cancellation'),
  ]);

  if (cancellations.error || other.error) {
    console.error('Error counting unreviewed order changes:', cancellations.error ?? other.error);
    return { cancellations: 0, other: 0 };
  }
  return { cancellations: cancellations.count ?? 0, other: other.count ?? 0 };
}

/** Per-order summary of unreviewed customer changes, for the orders list. */
export async function getUnreviewedChangesByOrders(
  orderIds: string[],
): Promise<Record<string, { count: number; hasCancellation: boolean }>> {
  const result: Record<string, { count: number; hasCancellation: boolean }> = {};
  if (orderIds.length === 0) return result;

  const { data, error } = await supabaseAdmin
    .from('order_changes')
    .select('order_id, change_type')
    .in('order_id', orderIds)
    .is('reviewed_at', null)
    .neq('author_type', 'staff');

  if (error) {
    console.error('Error fetching unreviewed changes by order:', error);
    return result;
  }

  for (const row of data ?? []) {
    const entry = (result[row.order_id] ??= { count: 0, hasCancellation: false });
    entry.count++;
    if (row.change_type === 'cancellation') entry.hasCancellation = true;
  }
  return result;
}

/** All changes of one order, newest first. */
export async function getOrderChangesByOrder(orderId: string): Promise<OrderChangeRow[]> {
  const { data, error } = await supabaseAdmin
    .from('order_changes')
    .select('*')
    .eq('order_id', orderId)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error fetching order changes:', error);
    return [];
  }
  return (data ?? []) as OrderChangeRow[];
}

/** Display names of staff members, for "reviewed by". */
export async function getStaffNames(ids: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return {};
  const { data, error } = await supabaseAdmin
    .from('user_profiles')
    .select('id, first_name, last_name')
    .in('id', unique);
  if (error) {
    console.error('Error fetching staff names:', error);
    return {};
  }
  return Object.fromEntries((data ?? []).map((p) => [p.id, `${p.first_name} ${p.last_name}`.trim()]));
}

/**
 * Mark changes as reviewed by a staff member. Already reviewed rows keep
 * their first reviewer. Returns the number of rows marked now.
 */
export async function markOrderChangesReviewed(ids: string[], staffUserId: string): Promise<number> {
  if (ids.length === 0) return 0;
  const { data, error } = await supabaseAdmin
    .from('order_changes')
    .update({ reviewed_at: new Date().toISOString(), reviewed_by: staffUserId })
    .in('id', ids)
    .is('reviewed_at', null)
    .select('id');

  if (error) {
    console.error('Error marking order changes reviewed:', error);
    throw new Error('Failed to mark changes as reviewed.');
  }
  return data?.length ?? 0;
}

// ============================================================================
// Guest codes and unlocks
// ============================================================================

/** How long an emailed code stays valid. */
export const GUEST_CODE_TTL_MINUTES = 10;
/** Wrong attempts allowed per code. */
export const GUEST_CODE_MAX_ATTEMPTS = 5;
/** How long a correct code keeps the browser unlocked for the order. */
export const GUEST_SESSION_TTL_MINUTES = 30;

/** Codes sent for an order since the given time (for rate limiting). */
export async function countGuestCodesSince(orderId: string, since: Date): Promise<number> {
  const { count, error } = await supabaseAdmin
    .from('order_guest_codes')
    .select('id', { count: 'exact', head: true })
    .eq('order_id', orderId)
    .gte('created_at', since.toISOString());
  if (error) {
    console.error('Error counting guest codes:', error);
    return Number.POSITIVE_INFINITY;
  }
  return count ?? 0;
}

/** Create a new code for the order. Earlier unused codes stop working. */
export async function createGuestCode(orderId: string): Promise<string> {
  const now = new Date().toISOString();
  await supabaseAdmin
    .from('order_guest_codes')
    .update({ used_at: now })
    .eq('order_id', orderId)
    .is('used_at', null);

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const { error } = await supabaseAdmin.from('order_guest_codes').insert({
    order_id: orderId,
    code,
    expires_at: new Date(Date.now() + GUEST_CODE_TTL_MINUTES * 60_000).toISOString(),
  });
  if (error) {
    console.error('Error creating guest code:', error);
    throw new Error('Failed to create the code.');
  }
  return code;
}

function codesMatch(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Check a code for the order and use it up when correct. Each wrong attempt
 * counts against the current code; after too many it no longer works.
 */
export async function verifyGuestCode(
  orderId: string,
  code: string,
): Promise<'ok' | 'invalid' | 'expired'> {
  const { data: current, error } = await supabaseAdmin
    .from('order_guest_codes')
    .select('*')
    .eq('order_id', orderId)
    .is('used_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error('Error reading guest code:', error);
    return 'invalid';
  }
  if (!current) return 'expired';
  if (new Date(current.expires_at) < new Date() || current.attempts >= GUEST_CODE_MAX_ATTEMPTS) {
    return 'expired';
  }

  if (!codesMatch(current.code, code)) {
    await supabaseAdmin
      .from('order_guest_codes')
      .update({ attempts: current.attempts + 1 })
      .eq('id', current.id)
      .eq('attempts', current.attempts);
    return 'invalid';
  }

  // Use it up; a parallel request that already used it gets no row back.
  const { data: used } = await supabaseAdmin
    .from('order_guest_codes')
    .update({ used_at: new Date().toISOString() })
    .eq('id', current.id)
    .is('used_at', null)
    .lt('attempts', GUEST_CODE_MAX_ATTEMPTS)
    .select('id');

  return used && used.length > 0 ? 'ok' : 'invalid';
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Start an unlock for the order and return the value to keep in the guest's cookie. */
export async function createGuestSession(orderId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + GUEST_SESSION_TTL_MINUTES * 60_000);
  const { error } = await supabaseAdmin.from('order_guest_sessions').insert({
    order_id: orderId,
    token_hash: hashToken(token),
    expires_at: expiresAt.toISOString(),
  });
  if (error) {
    console.error('Error creating guest session:', error);
    throw new Error('Failed to unlock the order.');
  }
  return { token, expiresAt };
}

/** Return the expiry when the cookie value unlocks this order and has not expired. */
export async function getGuestSessionExpiry(orderId: string, token: string): Promise<string | null> {
  if (!token) return null;
  const { data, error } = await supabaseAdmin
    .from('order_guest_sessions')
    .select('order_id, expires_at')
    .eq('token_hash', hashToken(token))
    .maybeSingle();
  if (error) {
    console.error('Error reading guest session:', error);
    throw new Error('Failed to check order access.');
  }
  if (!data || data.order_id !== orderId || new Date(data.expires_at) <= new Date()) return null;
  return data.expires_at;
}

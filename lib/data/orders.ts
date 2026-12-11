/**
 * Order data access layer
 * Server-only functions for creating and querying orders
 */

import 'server-only';
import { cache } from 'react';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getUpcomingCycle } from './delivery-cycles';
import type {
  OrderRow,
  OrderInsert,
  OrderUpdate,
  OrderStatus,
  OrderStatusHistoryRow,
  OrderStatusHistoryInsert,
  OrderItemRow,
  EditionTier,
} from '@/lib/supabase/types';
import { IMMEDIATE_ORDER_TYPES, IMMEDIATE_SCOPE } from '@/lib/order/immediate';
import {
  validatePromoCode,
  incrementPromoCodeUsage,
  decrementPromoCodeUsage,
} from './promo';
import { calculatePrice } from './catalog';
import { equalsIgnoreCase, toExactIlikePattern } from '@/lib/utils/like-pattern';
import { staleReservationBefore } from '@/lib/delivery/speedy/reservation';

/** Messages for a refused status change of an immediate order (shown to staff, status 409). */
export const ORDER_CANCELLED_MESSAGE = 'Отказана поръчка не може да бъде променяна.';
export const ORDER_NOT_CANCELLABLE_MESSAGE = 'Поръчката вече е изпратена и не може да бъде отказана.';
export const ORDER_STATUS_CHANGED_MESSAGE = 'Статусът на поръчката току-що беше променен. Презаредете страницата.';
/** A staff-pick order cannot be shipped or delivered before staff assigned its items (status 409). */
export const ORDER_NOT_ASSIGNED_MESSAGE = 'Първо подредете съдържанието на кутията.';

/**
 * A status change of an immediate order was refused because of the order's
 * current state: it is cancelled (its stock was already returned, it never
 * reopens), it already shipped (cancelling would return shipped items to stock),
 * or its status changed after it was read. The message is meant for staff.
 */
export class OrderStatusConflictError extends Error {
  constructor(message = 'The order changed before its status could be updated.') {
    super(message);
    this.name = 'OrderStatusConflictError';
  }
}

export type ImmediateOrderErrorCode = 'SOLD_OUT' | 'RESERVATION_NOT_FOUND';

/**
 * create_immediate_order refused the order and wrote nothing.
 * SOLD_OUT carries the variants that are no longer available (or no longer
 * eligible as reserved).
 */
export class ImmediateOrderError extends Error {
  readonly code: ImmediateOrderErrorCode;
  readonly variantIds: string[];

  constructor(code: ImmediateOrderErrorCode, variantIds: string[] = []) {
    super(code);
    this.name = 'ImmediateOrderError';
    this.code = code;
    this.variantIds = variantIds;
  }
}

const UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** PostgREST filter value for `order_type NOT IN (the immediate types)` */
const IMMEDIATE_TYPES_FILTER = `(${IMMEDIATE_ORDER_TYPES.join(',')})`;

// ============================================================================
// Write operations
// ============================================================================

/**
 * Create a new order and record the initial "pending" status history entry.
 * Returns the created order row (includes auto-generated `order_number`).
 */
export async function createOrder(data: OrderInsert): Promise<OrderRow> {
  const { data: order, error } = await supabaseAdmin
    .from('orders')
    .insert(data)
    .select()
    .single();

  if (error) {
    console.error('Error creating order:', error);
    throw new Error('Failed to create order.');
  }

  // Record the initial status history entry
  const historyEntry: OrderStatusHistoryInsert = {
    order_id: order.id,
    from_status: null,
    to_status: 'pending',
  };

  const { error: historyError } = await supabaseAdmin
    .from('order_status_history')
    .insert(historyEntry);

  if (historyError) {
    console.error('Error creating initial status history:', historyError);
    // Non-fatal - the order was already created successfully
  }

  return order;
}

export interface UpdateOrderStatusOptions {
  /** Only write while no waybill exists or is being created (cancellations). */
  requireNoShipment?: boolean;
}

/**
 * Create an immediate "Избери сам" order from the visitor's reservation, in ONE
 * database transaction: the order, its item lines, the stock movements, the
 * consumed reservation and the first status history entry. The items are taken
 * from the reservation inside the database, never from the caller.
 *
 * `orderData` carries the customer, address snapshot, box type, prices, promo,
 * delivery fee, `edition_id` and the ship-by / deliver-by dates; the database
 * forces the order type, no cycle, no personalization, and copies the sizes and
 * the edition snapshot from the reservation.
 *
 * Throws ImmediateOrderError (SOLD_OUT with the variant ids, or
 * RESERVATION_NOT_FOUND); then nothing was written.
 */
export async function createImmediateSelfPickOrder(
  orderData: OrderInsert,
  tier: EditionTier,
  reservationToken: string,
  reservationId: string,
): Promise<OrderRow> {
  const { data, error } = await supabaseAdmin.rpc('create_immediate_order', {
    p_order: { ...orderData, tier },
    p_reservation_token: reservationToken,
    p_reservation_id: reservationId,
  });

  if (error) {
    const message = error.message ?? '';
    if (message.includes('RESERVATION_NOT_FOUND')) {
      throw new ImmediateOrderError('RESERVATION_NOT_FOUND');
    }
    const soldOut = /SOLD_OUT:(.*)$/.exec(message);
    if (soldOut) {
      throw new ImmediateOrderError(
        'SOLD_OUT',
        (soldOut[1].match(UUID_IN_TEXT) ?? []).map((id) => id.toLowerCase()),
      );
    }
    console.error('Error creating immediate order:', error);
    throw new Error('Failed to create order.');
  }

  return data as OrderRow;
}

export type StaffPickOrderErrorCode = 'CAPACITY' | 'EDITION_UNAVAILABLE' | 'EDITION_CHANGED';

/**
 * create_staff_pick_order refused the order and wrote nothing. CAPACITY carries the
 * categories that cannot be filled (too little stock after the hold-back, among the
 * edition's products, or in the customer's sizes).
 */
export class StaffPickOrderError extends Error {
  readonly code: StaffPickOrderErrorCode;
  readonly categoryIds: string[];

  constructor(code: StaffPickOrderErrorCode, categoryIds: string[] = []) {
    super(code);
    this.name = 'StaffPickOrderError';
    this.code = code;
    this.categoryIds = categoryIds;
  }
}

/**
 * Create an immediate "Остави избора на нас" order WITHOUT items, in ONE database
 * transaction under the inventory lock: the order and its first status history
 * entry. The order holds back capacity per category (from `edition_slots`) until
 * staff assign items; no stock is taken now.
 *
 * `orderData` carries the customer, address snapshot, box type, prices, promo,
 * delivery fee, sizes, `edition_id`, `edition_slots`, `edition_product_ids` and the
 * ship-by / deliver-by dates; `editionUpdatedAt` is the edition revision those
 * were built from. The database forces the order type, no cycle and no personalization.
 *
 * Throws StaffPickOrderError (CAPACITY, EDITION_UNAVAILABLE or EDITION_CHANGED); then nothing was written.
 */
export async function createImmediateStaffPickOrder(
  orderData: OrderInsert,
  editionUpdatedAt: string,
): Promise<OrderRow> {
  const { data, error } = await supabaseAdmin.rpc('create_staff_pick_order', {
    p_order: { ...orderData, expected_edition_updated_at: editionUpdatedAt },
  });

  if (error) {
    const message = error.message ?? '';
    const capacity = /CAPACITY:(.*)$/.exec(message);
    if (capacity) {
      throw new StaffPickOrderError(
        'CAPACITY',
        (capacity[1].match(UUID_IN_TEXT) ?? []).map((id) => id.toLowerCase()),
      );
    }
    if (message.includes('EDITION_INACTIVE')) throw new StaffPickOrderError('EDITION_UNAVAILABLE');
    if (message.includes('EDITION_CHANGED')) throw new StaffPickOrderError('EDITION_CHANGED');
    console.error('Error creating staff-pick order:', error);
    throw new Error('Failed to create order.');
  }

  return data as OrderRow;
}

/** The item lines of an immediate order, sorted by category name, then product name. */
export async function getOrderItems(orderId: string): Promise<OrderItemRow[]> {
  const { data, error } = await supabaseAdmin
    .from('order_items')
    .select('*')
    .eq('order_id', orderId)
    .order('category_name', { ascending: true })
    .order('product_name', { ascending: true })
    .order('variant_label', { ascending: true });

  if (error) {
    console.error('Error fetching order items:', error);
    throw new Error('Failed to fetch order items.');
  }

  return data ?? [];
}

/**
 * Which of the given orders have at least one item line. Used to keep a staff-pick
 * order whose items were not assigned yet away from the courier. One row per order
 * (the item count is embedded, like in the dispatch queue), so a batch never comes
 * near the API's row cap, however many lines the orders have. Read in batches.
 */
export async function getOrderIdsWithItems(orderIds: string[]): Promise<Set<string>> {
  const withItems = new Set<string>();
  const BATCH = 100;
  for (let i = 0; i < orderIds.length; i += BATCH) {
    const { data, error } = await supabaseAdmin
      .from('orders')
      .select('id, order_items(count)')
      .in('id', orderIds.slice(i, i + BATCH));
    if (error) {
      console.error('Error checking order items:', error);
      throw new Error('Failed to fetch order items.');
    }
    for (const row of data ?? []) {
      const count = (row as { order_items?: Array<{ count: number }> }).order_items?.[0]?.count ?? 0;
      if (count > 0) withItems.add(row.id);
    }
  }
  return withItems;
}

/**
 * The item lines of several immediate orders in ONE query (for the admin orders
 * page, no query per order). Same sort order as getOrderItems; every requested
 * order id has an entry, empty when the order has no items.
 */
export async function getOrderItemsByOrders(
  orderIds: string[],
): Promise<Record<string, OrderItemRow[]>> {
  const result: Record<string, OrderItemRow[]> = {};
  for (const id of orderIds) result[id] = [];
  if (orderIds.length === 0) return result;

  const { data, error } = await supabaseAdmin
    .from('order_items')
    .select('*')
    .in('order_id', orderIds)
    .order('category_name', { ascending: true })
    .order('product_name', { ascending: true })
    .order('variant_label', { ascending: true });

  if (error) {
    console.error('Error fetching order items for orders:', error);
    throw new Error('Failed to fetch order items.');
  }

  for (const item of data ?? []) result[item.order_id]?.push(item);
  return result;
}

/** What a variant is called for a customer: product, variant label and size. */
export interface VariantDescription {
  variantId: string;
  productName: string;
  variantLabel: string;
  size: string | null;
}

/**
 * Names of variants, to tell a customer which items are gone. Variants that do
 * not exist are left out.
 */
export async function describeVariants(variantIds: string[]): Promise<VariantDescription[]> {
  if (variantIds.length === 0) return [];

  const { data: variants, error } = await supabaseAdmin
    .from('inventory_variants')
    .select('id, product_id, label, size')
    .in('id', variantIds);
  if (error) {
    console.error('Error fetching variants:', error);
    throw new Error('Failed to fetch variants.');
  }

  const productIds = [...new Set((variants ?? []).map((v) => v.product_id))];
  const { data: products, error: productsError } = productIds.length
    ? await supabaseAdmin.from('inventory_products').select('id, name').in('id', productIds)
    : { data: [], error: null };
  if (productsError) {
    console.error('Error fetching products:', productsError);
    throw new Error('Failed to fetch products.');
  }

  const productNames = new Map((products ?? []).map((p) => [p.id, p.name]));
  return (variants ?? []).map((v) => ({
    variantId: v.id,
    productName: productNames.get(v.product_id) ?? '',
    variantLabel: v.label,
    size: v.size,
  }));
}

/**
 * The order's current status, read straight from the database every time (not
 * memoized like getOrderById), for re-checking after a refused status change.
 */
export async function readOrderStatus(orderId: string): Promise<OrderStatus | null> {
  const { data, error } = await supabaseAdmin
    .from('orders')
    .select('status')
    .eq('id', orderId)
    .maybeSingle();

  if (error) {
    console.error('Error reading order status:', error);
    return null;
  }

  return (data?.status as OrderStatus | undefined) ?? null;
}

/**
 * Update an order's status and record the transition in status history.
 *
 * The DB auto-trigger has been removed so history entries are managed exclusively
 * here, giving full control over `changed_by` and `notes`.
 *
 * The write only succeeds while the order still has the status that was read
 * (and, with `requireNoShipment`, has no waybill); otherwise it throws
 * OrderStatusConflictError and records nothing.
 */
export async function updateOrderStatus(
  orderId: string,
  newStatus: OrderStatus,
  changedBy: string | null = null,
  notes: string | null = null,
  expectedFromStatus: OrderStatus | null = null,
  options: UpdateOrderStatusOptions = {},
): Promise<OrderRow> {
  // 1. Fetch current order to get current status
  const { data: current, error: fetchError } = await supabaseAdmin
    .from('orders')
    .select('status, order_type')
    .eq('id', orderId)
    .single();

  if (fetchError || !current) {
    console.error('Error fetching order for status update:', fetchError);
    throw new Error('Order not found.');
  }

  const fromStatus = expectedFromStatus ?? current.status;

  // 2. Build update payload
  const updatePayload: OrderUpdate = { status: newStatus };

  // Set shipped_at when transitioning to 'shipped'
  if (newStatus === 'shipped') {
    updatePayload.shipped_at = new Date().toISOString();
  }

  // Only update while the status still matches the value that was validated.
  let update = supabaseAdmin
    .from('orders')
    .update(updatePayload)
    .eq('id', orderId)
    .eq('status', fromStatus);

  if (options.requireNoShipment) {
    update = update
      .is('speedy_waybill_id', null)
      .or(`speedy_shipment_started_at.is.null,speedy_shipment_started_at.lt."${staleReservationBefore()}"`);
  }

  const { data: updated, error: updateError } = await update.select().maybeSingle();
  if (updateError) {
    const message = updateError.message ?? '';
    if (message.includes('ORDER_CANCELLED')) {
      throw new OrderStatusConflictError(ORDER_CANCELLED_MESSAGE);
    }
    if (message.includes('ORDER_NOT_CANCELLABLE')) {
      throw new OrderStatusConflictError(ORDER_NOT_CANCELLABLE_MESSAGE);
    }
    if (message.includes('INVALID_TRANSITION')) {
      throw new OrderStatusConflictError(ORDER_STATUS_CHANGED_MESSAGE);
    }
    if (message.includes('NOT_ASSIGNED')) {
      throw new OrderStatusConflictError(ORDER_NOT_ASSIGNED_MESSAGE);
    }
    console.error('Error updating order status:', updateError);
    throw new Error('Failed to update order status.');
  }
  if (!updated) {
    throw new OrderStatusConflictError(ORDER_STATUS_CHANGED_MESSAGE);
  }

  // 3. Record status transition in history
  const historyEntry: OrderStatusHistoryInsert = {
    order_id: orderId,
    from_status: fromStatus,
    to_status: newStatus,
    changed_by: changedBy,
    notes,
  };

  const { error: historyError } = await supabaseAdmin
    .from('order_status_history')
    .insert(historyEntry);

  if (historyError) {
    console.error('Error recording status history:', historyError);
    // Non-fatal - the status was already updated successfully
  }

  return updated;
}

/**
 * Atomically update an order status and its history row, optionally requiring
 * the status observed by the caller and the absence of an active shipment.
 */
export async function transitionOrderStatus(params: {
  orderId: string;
  newStatus: OrderStatus;
  changedBy: string | null;
  notes: string | null;
  expectedStatus: OrderStatus;
  requireNoShipment?: boolean;
}): Promise<OrderRow> {
  const { data, error } = await supabaseAdmin.rpc('transition_order_status', {
    p_order_id: params.orderId,
    p_new_status: params.newStatus,
    p_changed_by: params.changedBy,
    p_notes: params.notes,
    p_expected_status: params.expectedStatus,
    p_require_no_shipment: params.requireNoShipment ?? false,
  });

  if (error) {
    console.error('Error updating order status:', error);
    throw new Error('Failed to update order status.');
  }

  const updated = data?.[0];
  if (!updated) {
    throw new OrderStatusConflictError();
  }

  return updated as OrderRow;
}

/**
 * Apply, replace, or remove a promo code on an existing order.
 *
 * Security: Only callable by admin (enforced at API layer).
 * Constraint: Only orders in 'pending' or 'confirmed' status can be modified.
 *
 * Flow:
 *   1. Fetch order, validate status
 *   2. Validate the new promo code (if applying)
 *   3. Recalculate price via authoritative calculatePrice()
 *   4. Update order row with new pricing
 *   5. Decrement old promo usage (if replacing/removing)
 *   6. Increment new promo usage (if applying/replacing)
 *   7. Record audit trail in order_price_history
 */
export async function applyPromoToOrder(
  orderId: string,
  promoCode: string | null,
  adminUserId: string,
  notes?: string,
): Promise<OrderRow> {
  // 1. Fetch the current order
  const order = await getOrderById(orderId);
  if (!order) {
    throw new Error('Order not found.');
  }

  // 2. Only allow on mutable orders (not yet being processed/shipped/delivered)
  const MUTABLE_STATUSES: OrderStatus[] = ['pending', 'confirmed'];
  if (!MUTABLE_STATUSES.includes(order.status)) {
    throw new Error(
      `Cannot modify pricing on an order with status "${order.status}". ` +
        `Only pending or confirmed orders can be updated.`,
    );
  }

  // 3. Normalize codes for comparison
  const oldCode = order.promo_code?.trim().toUpperCase() ?? null;
  const newCode = promoCode?.trim().toUpperCase() || null;

  // 4. Prevent no-op
  if (oldCode === newCode) {
    throw new Error('This promo code is already applied to the order.');
  }

  // 5. Validate the new promo code (skip for removal)
  if (newCode) {
    // Admin-applied: skip per-user limit (don't pass userId) but enforce
    // enabled, date range, and global usage cap
    const validatedPromo = await validatePromoCode(newCode);
    if (!validatedPromo) {
      throw new Error(
        `Promo code "${newCode}" is invalid, disabled, expired, or exhausted.`,
      );
    }
  }

  // 6. Recalculate price using the authoritative server-side price calculator
  const priceInfo = await calculatePrice(order.box_type, newCode ?? undefined);

  // 7. Determine change type for audit
  let changeType: string;
  if (oldCode && newCode) changeType = 'promo_replaced';
  else if (newCode) changeType = 'promo_applied';
  else changeType = 'promo_removed';

  // 8. Update order row with new pricing
  const updatePayload: OrderUpdate = {
    promo_code: newCode,
    discount_percent:
      priceInfo.discountPercent > 0 ? priceInfo.discountPercent : null,
    original_price_eur: priceInfo.originalPriceEur,
    final_price_eur: priceInfo.finalPriceEur,
  };

  const { data: updated, error: updateError } = await supabaseAdmin
    .from('orders')
    .update(updatePayload)
    .eq('id', orderId)
    .select()
    .single();

  if (updateError || !updated) {
    console.error('Error updating order pricing:', updateError);
    throw new Error('Failed to update order pricing.');
  }

  // 9. Decrement old promo usage (if replacing or removing an existing promo)
  if (oldCode) {
    try {
      await decrementPromoCodeUsage(
        oldCode,
        order.user_id ?? undefined,
        orderId,
      );
    } catch (err) {
      // Non-fatal: the order was already updated, log and continue
      console.error('Failed to decrement old promo usage:', err);
    }
  }

  // 10. Increment new promo usage (if applying or replacing)
  if (newCode) {
    await incrementPromoCodeUsage(
      newCode,
      order.user_id ?? undefined,
      orderId,
    );
  }

  // 11. Record audit trail
  const { error: historyError } = await supabaseAdmin
    .from('order_price_history')
    .insert({
      order_id: orderId,
      changed_by: adminUserId,
      change_type: changeType,
      prev_promo_code: order.promo_code,
      prev_discount_percent: order.discount_percent,
      prev_original_price_eur: order.original_price_eur,
      prev_final_price_eur: order.final_price_eur,
      new_promo_code: newCode,
      new_discount_percent:
        priceInfo.discountPercent > 0 ? priceInfo.discountPercent : null,
      new_original_price_eur: priceInfo.originalPriceEur,
      new_final_price_eur: priceInfo.finalPriceEur,
      notes: notes?.trim().slice(0, 1000) || null,
    });

  if (historyError) {
    console.error('Error recording price change history:', historyError);
    // Non-fatal - the order was already updated successfully
  }

  return updated;
}

// ============================================================================
// Read operations (cached per request via React.cache)
// ============================================================================

/**
 * Get an order by its UUID.
 */
export const getOrderById = cache(async (orderId: string): Promise<OrderRow | null> => {
  const { data, error } = await supabaseAdmin
    .from('orders')
    .select('*')
    .eq('id', orderId)
    .single();

  if (error) {
    if (error.code === 'PGRST116') {
      return null;
    }
    console.error('Error fetching order:', error);
    return null;
  }

  return data;
});

/**
 * Get an order by its human-readable order number.
 */
export const getOrderByNumber = cache(
  async (orderNumber: string): Promise<OrderRow | null> => {
    const { data, error } = await supabaseAdmin
      .from('orders')
      .select('*')
      .eq('order_number', orderNumber)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return null;
      }
      console.error('Error fetching order by number:', error);
      return null;
    }

    return data;
  },
);

/**
 * Get an order by order number + email combo for guest order tracking.
 * The email must match exactly, ignoring letter case and surrounding
 * whitespace: `%`, `_` and `*` in the input are not wildcards.
 * NOT cached - security-sensitive operation.
 */
export async function getOrderByNumberAndEmail(
  orderNumber: string,
  email: string,
): Promise<OrderRow | null> {
  const trimmedEmail = email.trim();
  if (!trimmedEmail) {
    return null;
  }

  const { data, error } = await supabaseAdmin
    .from('orders')
    .select('*')
    .eq('order_number', orderNumber)
    .ilike('customer_email', toExactIlikePattern(trimmedEmail))
    .single();

  if (error) {
    if (error.code === 'PGRST116') {
      return null;
    }
    console.error('Error fetching order by number and email:', error);
    return null;
  }

  // `*` is mapped to a one-character wildcard in the pattern, so only then
  // compare exactly; otherwise the database's case-insensitive match decides.
  if (trimmedEmail.includes('*') && !equalsIgnoreCase(data.customer_email, trimmedEmail)) {
    return null;
  }

  return data;
}

/**
 * Get all orders for a user, newest first.
 */
export const getOrdersByUser = cache(async (userId: string): Promise<OrderRow[]> => {
  const { data, error } = await supabaseAdmin
    .from('orders')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error fetching user orders:', error);
    return [];
  }

  return data ?? [];
});

/**
 * Get status history for an order, chronological order.
 */
export const getOrderStatusHistory = cache(
  async (orderId: string): Promise<OrderStatusHistoryRow[]> => {
    const { data, error } = await supabaseAdmin
      .from('order_status_history')
      .select('*')
      .eq('order_id', orderId)
      .order('created_at', { ascending: true });

    if (error) {
      console.error('Error fetching order status history:', error);
      return [];
    }

    return data ?? [];
  },
);

/**
 * Batch-fetch status histories for multiple orders in a single query.
 * Returns a map of orderId → history entries (chronological).
 */
export async function getOrderStatusHistoryBatch(
  orderIds: string[],
): Promise<Record<string, OrderStatusHistoryRow[]>> {
  const result: Record<string, OrderStatusHistoryRow[]> = {};
  if (orderIds.length === 0) return result;

  const { data, error } = await supabaseAdmin
    .from('order_status_history')
    .select('*')
    .in('order_id', orderIds)
    .order('created_at', { ascending: true });

  if (error) {
    console.error('Error batch-fetching order status history:', error);
    return result;
  }

  // Group by order_id
  for (const row of data ?? []) {
    if (!result[row.order_id]) {
      result[row.order_id] = [];
    }
    result[row.order_id].push(row);
  }

  // Ensure every requested ID has an entry (even if empty)
  for (const id of orderIds) {
    if (!result[id]) result[id] = [];
  }

  return result;
}

/**
 * Get total order count - for admin dashboard.
 * Optionally scoped to a delivery cycle, or to the immediate orders (IMMEDIATE_SCOPE).
 */
export const getOrdersCount = cache(
  async (cycleId?: string): Promise<number> => {
    let query = supabaseAdmin
      .from('orders')
      .select('*', { count: 'exact', head: true });

    if (cycleId === IMMEDIATE_SCOPE) query = query.in('order_type', [...IMMEDIATE_ORDER_TYPES]);
    else if (cycleId) query = query.eq('delivery_cycle_id', cycleId);

    const { count, error } = await query;

    if (error) {
      console.error('Error counting orders:', error);
      return 0;
    }

    return count ?? 0;
  },
);

/**
 * Get paginated orders with optional filters - for admin order management.
 * `search` matches against order_number, customer_email, customer_first_name, and customer_last_name.
 */
export const getOrdersPaginated = cache(
  async (
    page: number,
    perPage: number,
    filters?: { status?: OrderStatus; boxType?: string; search?: string; cycleId?: string },
  ): Promise<{ orders: OrderRow[]; total: number }> => {
    const from = (page - 1) * perPage;
    const to = from + perPage - 1;

    let query = supabaseAdmin.from('orders').select('*', { count: 'exact' });

    // Apply filters
    if (filters?.status) {
      query = query.eq('status', filters.status);
    }
    if (filters?.boxType) {
      query = query.eq('box_type', filters.boxType);
    }
    if (filters?.cycleId === IMMEDIATE_SCOPE) {
      query = query.in('order_type', [...IMMEDIATE_ORDER_TYPES]);
    } else if (filters?.cycleId) {
      query = query.eq('delivery_cycle_id', filters.cycleId);
    }
    if (filters?.search) {
      const search = `%${filters.search}%`;
      query = query.or(
        `order_number.ilike.${search},customer_email.ilike.${search},customer_first_name.ilike.${search},customer_last_name.ilike.${search}`,
      );
    }

    const { data, error, count } = await query
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) {
      console.error('Error fetching paginated orders:', error);
      throw new Error('Failed to load orders.');
    }

    return {
      orders: data ?? [],
      total: count ?? 0,
    };
  },
);

// ============================================================================
// Orphaned Orders (no assigned cycle)
// ============================================================================

/**
 * Count pending/processing orders with no assigned delivery_cycle_id.
 * Immediate orders never belong to a cycle, so they are not orphans.
 */
export async function getOrphanedOrderCount(): Promise<number> {
  const { count, error } = await supabaseAdmin
    .from('orders')
    .select('*', { count: 'exact', head: true })
    .is('delivery_cycle_id', null)
    .not('order_type', 'in', IMMEDIATE_TYPES_FILTER)
    .in('status', ['pending', 'processing']);

  if (error) {
    console.error('Error counting orphaned orders:', error);
    return 0;
  }

  return count ?? 0;
}

/**
 * Assign all orphaned pending/processing orders to the earliest upcoming cycle.
 * Immediate orders are left alone: they ship on their own, without a cycle.
 * Returns the count of updated orders and the target cycle info.
 * Throws if no upcoming cycle exists.
 */
export async function backfillOrphanedOrders(): Promise<{
  count: number;
  cycleId: string;
  cycleDate: string;
}> {
  const targetCycle = await getUpcomingCycle();
  if (!targetCycle) {
    throw new Error('Няма предстоящ цикъл. Създайте нов цикъл първо.');
  }

  const { data, error } = await supabaseAdmin
    .from('orders')
    .update({ delivery_cycle_id: targetCycle.id })
    .is('delivery_cycle_id', null)
    .not('order_type', 'in', IMMEDIATE_TYPES_FILTER)
    .in('status', ['pending', 'processing'])
    .select('id');

  if (error) {
    console.error('Error backfilling orphaned orders:', error);
    throw new Error('Неуспешно назначаване на поръчки към цикъл.');
  }

  return {
    count: data?.length ?? 0,
    cycleId: targetCycle.id,
    cycleDate: targetCycle.delivery_date,
  };
}

/**
 * Immediate orders ("Специални кутии"): orders that ship on their own, without
 * a delivery cycle. "Ships immediately" is defined by the order type, and this
 * is the one place that says which types those are.
 *
 * NOTE: No 'server-only' import - this module is shared between server and
 * client code.
 */

export const IMMEDIATE_ORDER_TYPES = ['immediate-self-pick', 'immediate-staff-pick'] as const;

export type ImmediateOrderType = (typeof IMMEDIATE_ORDER_TYPES)[number];

/**
 * The value that stands for "the special boxes, without a cycle" where a cycle
 * is chosen: the dispatch scope and the cycle filter of the admin orders list.
 */
export const IMMEDIATE_SCOPE = 'immediate';

/**
 * The special boxes dispatch queue lists at most this many orders (earliest
 * ship-by date first); bulk actions act on exactly the listed ones.
 */
export const IMMEDIATE_QUEUE_LIMIT = 100;

/** Whether an order type ships on its own (special box) instead of with a delivery cycle. */
export function isImmediateOrderType(type: string | null | undefined): type is ImmediateOrderType {
  return IMMEDIATE_ORDER_TYPES.some((t) => t === type);
}

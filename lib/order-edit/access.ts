/**
 * Who may change an order after checkout, and what they see.
 *
 * - The logged-in owner of the order (`orders.user_id`).
 * - A guest (order without account) whose browser was unlocked for this order
 *   by a correct one-time code (cookie per order, checked against the DB).
 */

import 'server-only';

import { cookies } from 'next/headers';
import { verifySession } from '@/lib/auth/dal';
import { getOrderByNumber } from '@/lib/data';
import { getGuestSessionExpiry, GUEST_SESSION_TTL_MINUTES } from '@/lib/data/order-changes';
import { getDeliveryPricingMap } from '@/lib/delivery/pricing';
import { isPremiumBox, type BoxTypeId } from '@/lib/catalog';
import {
  buildOrderPreferenceRows,
  hasShipmentInProgress,
  isOrderEditable,
  ORDER_STATUS_LABELS,
} from '@/lib/order';
import { resolveEmailLabelsSafe } from '@/lib/email/labels';
import type { OrderRow, SubscriptionRow } from '@/lib/supabase/types';
import { canEditPreferences, getCarryOverSubscription } from './service';
import type { DeliveryMethodId, OrderManageView } from './types';

export const ORDER_NUMBER_REGEX = /^FF-\d{6}-[A-Z0-9]{6}$/;

/** Cookie that unlocks one order for a guest; scoped to the order API. */
export function guestCookieName(orderId: string): string {
  return `ff_order_edit_${orderId.replace(/-/g, '')}`;
}

export const GUEST_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'strict' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/api/order',
  maxAge: GUEST_SESSION_TTL_MINUTES * 60,
};

export type OrderAccess = { order: OrderRow } & (
  | { mode: 'customer'; userId: string }
  | { mode: 'guest'; userId: null; sessionExpiresAt: string }
);

/** The order and how the caller may act on it, or null when they may not. */
export async function resolveOrderAccess(orderNumber: string): Promise<OrderAccess | null> {
  if (!ORDER_NUMBER_REGEX.test(orderNumber)) return null;
  const order = await getOrderByNumber(orderNumber);
  if (!order) return null;

  if (order.user_id) {
    const session = await verifySession();
    return session && session.userId === order.user_id
      ? { order, mode: 'customer', userId: session.userId }
      : null;
  }

  const token = (await cookies()).get(guestCookieName(order.id))?.value;
  const sessionExpiresAt = token ? await getGuestSessionExpiry(order.id, token) : null;
  if (sessionExpiresAt) {
    return { order, mode: 'guest', userId: null, sessionExpiresAt };
  }
  return null;
}

/** The editable view of an order for the customer editors. */
export async function buildOrderManageView(
  access: OrderAccess,
  subscription?: SubscriptionRow | null,
): Promise<OrderManageView> {
  const { order } = access;
  const sub = subscription === undefined ? await getCarryOverSubscription(order, access.userId) : subscription;
  const canEdit = isOrderEditable(order.status);
  const deliveryLocked = hasShipmentInProgress(order);
  const fees = await getDeliveryPricingMap();
  const labels = await resolveEmailLabelsSafe();

  return {
    orderNumber: order.order_number,
    status: order.status,
    statusLabel: ORDER_STATUS_LABELS[order.status],
    updatedAt: order.updated_at,
    boxType: order.box_type,
    isPremium: isPremiumBox(order.box_type as BoxTypeId),
    mode: access.mode,
    canEdit,
    canEditPreferences: canEditPreferences(order),
    deliveryLocked,
    canCancel: canEdit && !deliveryLocked,
    contact: {
      firstName: order.customer_first_name,
      lastName: order.customer_last_name,
      phone: order.customer_phone,
    },
    delivery: {
      method: order.delivery_method ?? 'address',
      addressId: order.address_id,
      address: order.shipping_address,
      feeEur: Number(order.delivery_fee_eur ?? 0),
    },
    preferences: {
      sports: order.sports,
      sport_other: order.sport_other,
      colors: order.colors,
      flavors: order.flavors,
      flavor_other: order.flavor_other,
      dietary: order.dietary,
      dietary_other: order.dietary_other,
      size_upper: order.size_upper,
      size_lower: order.size_lower,
      additional_notes: order.additional_notes,
    },
    finalPriceEur: Number(order.final_price_eur ?? 0),
    subscription: sub ? { number: sub.subscription_number } : null,
    deliveryFees: fees as Partial<Record<DeliveryMethodId, number>>,
    preferenceRows: buildOrderPreferenceRows(order, labels),
  };
}

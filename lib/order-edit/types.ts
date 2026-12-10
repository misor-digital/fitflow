/**
 * Shapes shared between the order editing API and the customer editors.
 * NOTE: No 'server-only' import - used by client components.
 */

import type { OrderChangeLine, OrderChangeType, OrderStatus, ShippingAddressSnapshot } from '@/lib/supabase/types';

export type DeliveryMethodId = 'address' | 'speedy_office' | 'speedy_automat';

/** What a customer (or unlocked guest) sees and may change on an order. */
export interface OrderManageView {
  orderNumber: string;
  status: OrderStatus;
  statusLabel: string;
  /** Sent back with a save so changes made in the meantime are not overwritten. */
  updatedAt: string;
  boxType: string;
  isPremium: boolean;
  mode: 'customer' | 'guest';
  /** Pending or confirmed. */
  canEdit: boolean;
  /** False for boxes with fixed contents. */
  canEditPreferences: boolean;
  /** A waybill exists or is being created: delivery and cancellation are refused. */
  deliveryLocked: boolean;
  canCancel: boolean;
  contact: { firstName: string; lastName: string; phone: string | null };
  delivery: {
    method: DeliveryMethodId;
    addressId: string | null;
    address: ShippingAddressSnapshot;
    feeEur: number;
  };
  preferences: {
    sports: string[] | null;
    sport_other: string | null;
    colors: string[] | null;
    flavors: string[] | null;
    flavor_other: string | null;
    dietary: string[] | null;
    dietary_other: string | null;
    size_upper: string | null;
    size_lower: string | null;
    additional_notes: string | null;
  };
  finalPriceEur: number;
  /** Set when changes may also be saved to the order's subscription. */
  subscription: { number: string } | null;
  /** Current delivery fee per method, for showing the effect of a method change. */
  deliveryFees: Partial<Record<DeliveryMethodId, number>>;
  /** Preferences as displayed on the order pages (labels resolved). */
  preferenceRows: { label: string; value: string }[];
}

export type OrderEditSection = 'preferences' | 'contact' | 'delivery';

/** One kind of change in a preview or a saved edit. */
export interface OrderEditPreviewChange {
  type: OrderChangeType;
  typeLabel: string;
  lines: OrderChangeLine[];
}

export interface OrderEditPreview {
  changes: OrderEditPreviewChange[];
  totalBefore: string;
  totalAfter: string;
  /** "Тази поръчка и абонамента" may be offered for this edit. */
  subscriptionOffered: boolean;
  subscriptionNumber: string | null;
}

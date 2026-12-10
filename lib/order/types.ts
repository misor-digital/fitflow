/**
 * Canonical Order Domain Types
 *
 * Single source of truth for all order-related types.
 * Box/personalization types are imported from @/lib/catalog.
 */

import type { BoxTypeId, PriceInfo, PriceDisplayInfo, PricesMap } from '@/lib/catalog';
import type { OrderStatus, ShippingAddressSnapshot } from '@/lib/supabase/types';

// Re-export for convenience
export type { OrderStatus, ShippingAddressSnapshot };
export type { BoxTypeId, PriceInfo, PriceDisplayInfo, PricesMap };

// ============================================================================
// Delivery Method
// ============================================================================

/** Delivery method discriminator */
export type DeliveryMethod = 'address' | 'speedy_office' | 'speedy_automat';

/** Selected Speedy office data from the widget */
export interface SpeedyOfficeSelection {
  id: string;       // Speedy office ID from widget postMessage
  name: string;     // Office name (e.g. "София - Офис Витоша")
  address: string;  // Full address string from widget
}

// ============================================================================
// Address Input
// ============================================================================

/** Raw address input from the form */
export interface AddressInput {
  label: string;
  firstName: string;
  lastName: string;
  phone: string;
  city: string;
  postalCode: string;
  streetAddress: string;
  buildingEntrance: string;
  floor: string;
  apartment: string;
  deliveryNotes: string;
  isDefault: boolean;
}

// ============================================================================
// Order User Input
// ============================================================================

/**
 * Complete user input collected across all order steps.
 * Extends concept of UserInput with address + auth awareness.
 */
export interface OrderUserInput {
  // Step 1: Box Selection
  boxType: BoxTypeId | null;
  frequency: string; // 'monthly' | 'seasonal'

  // Step 2: Personalization
  wantsPersonalization: boolean | null;
  sports: string[];
  sportOther: string;
  colors: string[];
  flavors: string[];
  flavorOther: string;
  sizeUpper: string;
  sizeLower: string;
  dietary: string[];
  dietaryOther: string;
  additionalNotes: string;

  // Step 3: Identity & Address
  isGuest: boolean;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  selectedAddressId: string | null;  // for authenticated users with saved addresses
  address: AddressInput;             // inline address (new or guest)
  deliveryMethod: DeliveryMethod;
  speedyOffice: SpeedyOfficeSelection | null;

  // Promo
  promoCode: string | null;

  // Conversion (null for fresh orders)
  conversionToken: string | null;

  // Delivery cycle (for mystery box orders)
  deliveryCycleId: string | null;
  orderType: string | null; // 'onetime-mystery' | 'onetime-revealed' | null

  // Admin: place order on behalf of a customer (null for self-orders)
  onBehalfOfUserId: string | null;

  // Special box ("Специални кутии"): set while the customer builds or orders an edition
  editionSlug: string | null;
  editionName: string | null;
  editionMode: 'self_pick' | 'staff_pick' | null;
  editionTier: 'standard' | 'premium' | null;
  editionItems: EditionItemInput[];
  editionComment: string;
  /** Sizes chosen in the wizard; they become sizeUpper/sizeLower only when a reservation is accepted */
  editionSizeUpper: string;
  editionSizeLower: string;
  editionDeliveryWorkingDays: number | null;
  /** The reservation this order will be placed with, and when it runs out (ISO) */
  reservationId: string | null;
  reservationExpiresAt: string | null;
}

/** One chosen item of a special box, with the names the customer sees. */
export interface EditionItemInput {
  variantId: string;
  quantity: number;
  productName: string;
  variantLabel: string;
  size: string | null;
  categoryName: string;
}

// ============================================================================
// Derived State
// ============================================================================

/** Order step identifiers */
export type OrderStep = 1 | 2 | 3 | 4;

export interface OrderDerivedState {
  // Box characteristics (delegated to catalog helpers)
  isPremium: boolean;
  isSubscription: boolean;

  // Auth requirements
  requiresAuth: boolean;      // true for subscription boxes
  canCheckoutAsGuest: boolean; // true for one-time boxes only

  // Step validity
  isStep1Valid: boolean;
  isStep2Valid: boolean;
  isStep3Valid: boolean;
  isStep4Valid: boolean; // all prior steps valid = can confirm
  isComplete: boolean;

  // Address state
  hasSelectedAddress: boolean;
  hasInlineAddress: boolean;
}

// ============================================================================
// Persist Data (snake_case for Supabase)
// ============================================================================

export interface OrderPersistData {
  user_id: string | null;
  customer_email: string;
  customer_first_name: string;
  customer_last_name: string;
  customer_phone: string | null;
  shipping_address: ShippingAddressSnapshot;
  address_id: string | null;
  delivery_method: DeliveryMethod;
  box_type: string;
  wants_personalization: boolean;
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
  promo_code: string | null;
  discount_percent: number | null;
  original_price_eur: number | null;
  final_price_eur: number | null;
  converted_from_preorder_id: string | null;
}

// ============================================================================
// API Types
// ============================================================================

export interface OrderApiRequest {
  // Identity
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  isGuest: boolean;

  // Address
  selectedAddressId?: string | null;
  address?: AddressInput;
  // Delivery method
  deliveryMethod?: DeliveryMethod;
  speedyOffice?: SpeedyOfficeSelection | null;

  // Box
  boxType: BoxTypeId;
  wantsPersonalization: boolean;

  // Personalization
  preferences?: {
    sports?: string[];
    sportOther?: string;
    colors?: string[];
    flavors?: string[];
    flavorOther?: string;
    dietary?: string[];
    dietaryOther?: string;
    additionalNotes?: string;
  };
  sizes?: {
    upper?: string;
    lower?: string;
  };

  // Promo
  promoCode?: string | null;

  // Conversion
  conversionToken?: string | null;

  // Delivery cycle
  deliveryCycleId?: string | null;
  orderType?: string | null;

  // Admin: place order on behalf of a customer
  onBehalfOfUserId?: string | null;

  // Special box (immediate orders): the items come from the reservation, never from here
  editionSlug?: string;
  reservationId?: string;
  comment?: string;
}

export interface OrderSubmitResponse {
  success: boolean;
  orderId?: string;
  orderNumber?: string;
  message?: string;
  error?: string;
}

// ============================================================================
// Subscription API
// ============================================================================

/** Payload shape for POST /api/subscription */
export interface SubscriptionApiRequest {
  boxType: string;
  frequency: string;
  wantsPersonalization: boolean;
  preferences?: {
    sports?: string[];
    sportOther?: string;
    colors?: string[];
    flavors?: string[];
    flavorOther?: string;
    dietary?: string[];
    dietaryOther?: string;
    additionalNotes?: string;
  };
  sizes?: { upper?: string; lower?: string };
  addressId: string;
  promoCode?: string | null;
  onBehalfOfUserId?: string | null;
}

// ============================================================================
// Order Tracking
// ============================================================================

export interface OrderTrackingData {
  orderNumber: string;
  status: OrderStatus;
  customerFirstName: string;
  customerLastName: string;
  boxType: string;
  boxTypeName: string;
  shippingAddress: ShippingAddressSnapshot;
  deliveryMethod: 'address' | 'speedy_office' | 'speedy_automat';
  finalPriceEur: number | null;
  deliveryFeeEur: number | null;
  deliveryCycleName: string | null;
  createdAt: string;
  preferences: Array<{ label: string; value: string }>;
  statusHistory: Array<{
    fromStatus: OrderStatus | null;
    toStatus: OrderStatus;
    notes: string | null;
    createdAt: string;
  }>;
}

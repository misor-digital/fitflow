/**
 * Database types for Supabase
 * 
 * Update using: supabase gen types typescript
 */

export type BoxType = 
  | 'monthly-standard' 
  | 'monthly-premium' 
  | 'monthly-premium-monthly' 
  | 'monthly-premium-seasonal' 
  | 'onetime-standard' 
  | 'onetime-premium';

// ============================================================================
// Preorders Table
// ============================================================================

export type PreorderConversionStatus = 'pending' | 'converted' | 'expired';

export interface PreorderInsert {
  first_name: string;
  last_name: string;
  email: string;
  phone?: string | null;
  box_type: BoxType;
  wants_personalization: boolean;
  sports?: string[] | null;
  sport_other?: string | null;
  colors?: string[] | null;
  flavors?: string[] | null;
  flavor_other?: string | null;
  size_upper?: string | null;
  size_lower?: string | null;
  dietary?: string[] | null;
  dietary_other?: string | null;
  additional_notes?: string | null;
  // Promo code fields
  promo_code?: string | null;
  discount_percent?: number | null;
  original_price_eur?: number | null;
  final_price_eur?: number | null;
  // Linking
  user_id?: string | null;
}

export interface Preorder extends PreorderInsert {
  id: string;
  order_id: string;
  user_id: string | null;
  // Conversion tracking (added in Phase 1)
  conversion_token: string | null;
  conversion_token_expires_at: string | null;
  conversion_status: PreorderConversionStatus;
  converted_to_order_id: string | null;
  // GDPR email consent (added in Phase E1)
  email_consent: boolean;
  email_consent_at: string | null;
  created_at: string;
  updated_at: string;
}

// ============================================================================
// Box Types Table
// ============================================================================

export interface BoxTypeRow {
  id: string;
  name: string;
  description: string | null;
  price_eur: number;
  is_subscription: boolean;
  is_premium: boolean;
  frequency: string | null;
  sort_order: number;
  is_enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface BoxTypeInsert {
  id: string;
  name: string;
  description?: string | null;
  price_eur: number;
  is_subscription?: boolean;
  is_premium?: boolean;
  frequency?: string | null;
  sort_order?: number;
  is_enabled?: boolean;
}

export interface BoxTypeUpdate {
  id?: string;
  name?: string;
  description?: string | null;
  price_eur?: number;
  is_subscription?: boolean;
  is_premium?: boolean;
  frequency?: string | null;
  sort_order?: number;
  is_enabled?: boolean;
}

// ============================================================================
// Promo Codes Table
// ============================================================================

export interface PromoCodeRow {
  id: string;
  code: string;
  discount_percent: number;
  description: string | null;
  is_enabled: boolean;
  starts_at: string | null;
  ends_at: string | null;
  max_uses: number | null;
  current_uses: number;
  min_order_value_eur: number | null;
  applicable_box_types: string[] | null;
  max_uses_per_user: number | null;
  default_max_cycles: number | null;
  created_at: string;
  updated_at: string;
}

export interface PromoCodeInsert {
  code: string;
  discount_percent: number;
  description?: string | null;
  is_enabled?: boolean;
  starts_at?: string | null;
  ends_at?: string | null;
  max_uses?: number | null;
  current_uses?: number;
  min_order_value_eur?: number | null;
  applicable_box_types?: string[] | null;
  max_uses_per_user?: number | null;
  default_max_cycles?: number | null;
}

export interface PromoCodeUpdate {
  code?: string;
  discount_percent?: number;
  description?: string | null;
  is_enabled?: boolean;
  starts_at?: string | null;
  ends_at?: string | null;
  max_uses?: number | null;
  current_uses?: number;
  min_order_value_eur?: number | null;
  applicable_box_types?: string[] | null;
  max_uses_per_user?: number | null;
  default_max_cycles?: number | null;
}

export interface PromoCodeUsageRow {
  id: string;
  promo_code_id: string;
  user_id: string;
  order_id: string | null;
  used_at: string;
}

// ============================================================================
// Options Table
// ============================================================================

export type OptionSetId = 'sports' | 'colors' | 'flavors' | 'dietary' | 'sizes';

export interface OptionRow {
  id: string;
  option_set_id: string;
  label: string;
  value: string | null;
  sort_order: number;
  is_enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface OptionInsert {
  id: string;
  option_set_id: string;
  label: string;
  value?: string | null;
  sort_order?: number;
  is_enabled?: boolean;
}

export interface OptionUpdate {
  id?: string;
  option_set_id?: string;
  label?: string;
  value?: string | null;
  sort_order?: number;
  is_enabled?: boolean;
}

// ============================================================================
// Site Config Table
// ============================================================================

export interface SiteConfigRow {
  key: string;
  value: string;
  description: string | null;
  value_type: string;
  created_at: string;
  updated_at: string;
}

export interface SiteConfigInsert {
  key: string;
  value: string;
  description?: string | null;
  value_type?: string;
}

export interface SiteConfigUpdate {
  key?: string;
  value?: string;
  description?: string | null;
  value_type?: string;
}

// ============================================================================
// User Profiles Table
// ============================================================================

export type UserType = 'customer' | 'staff';

export type StaffRole =
  | 'super_admin'
  | 'admin'
  | 'manager'
  | 'warehouse'
  | 'marketing'
  | 'support'
  | 'finance'
  | 'content'
  | 'analyst';

export interface UserProfileRow {
  id: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  avatar_url: string | null;
  user_type: UserType;
  staff_role: StaffRole | null;
  is_subscriber: boolean;
  created_at: string;
  updated_at: string;
}

export interface UserProfileInsert {
  id: string;
  first_name: string;
  last_name: string;
  phone?: string | null;
  avatar_url?: string | null;
  user_type?: UserType;
  staff_role?: StaffRole | null;
  is_subscriber?: boolean;
}

export interface UserProfileUpdate {
  first_name?: string;
  last_name?: string;
  phone?: string | null;
  avatar_url?: string | null;
  user_type?: UserType;
  staff_role?: StaffRole | null;
  is_subscriber?: boolean;
}

// ============================================================================
// Admin Customer Listing (aggregated view)
// ============================================================================

/**
 * Customer profile enriched with aggregated stats and email.
 * Used exclusively by the admin customer listing page.
 * Personal fields (first_name, last_name, email, phone) are masked in the UI.
 */
export interface CustomerWithStats {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  avatar_url: string | null;
  is_subscriber: boolean;
  created_at: string;
  updated_at: string;
  /** Total number of orders placed by this customer */
  order_count: number;
  /** Whether the customer has at least one active subscription */
  has_active_subscription: boolean;
  /** ISO timestamp of the most recent order, or null if no orders */
  last_order_date: string | null;
}

// ============================================================================
// Addresses Table
// ============================================================================

export type OrderStatus = 'pending' | 'confirmed' | 'processing' | 'shipped' | 'delivered' | 'cancelled' | 'refunded';

export interface ShippingAddressSnapshot {
  first_name: string;
  last_name: string;
  phone: string | null;
  city: string;
  postal_code: string;
  street_address: string;
  building_entrance: string | null;
  floor: string | null;
  apartment: string | null;
  delivery_notes: string | null;
  // Speedy office/automat delivery fields (present when delivery_method != 'address')
  delivery_method?: 'address' | 'speedy_office' | 'speedy_automat';
  speedy_office_id?: string;
  speedy_office_name?: string;
  speedy_office_address?: string;
}

export interface AddressRow {
  id: string;
  user_id: string;
  label: string | null;
  first_name: string;
  last_name: string;
  phone: string | null;
  city: string | null;
  postal_code: string | null;
  street_address: string | null;
  building_entrance: string | null;
  floor: string | null;
  apartment: string | null;
  delivery_notes: string | null;
  delivery_method: 'address' | 'speedy_office' | 'speedy_automat';
  speedy_office_id: string | null;
  speedy_office_name: string | null;
  speedy_office_address: string | null;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface AddressInsert {
  user_id: string;
  label?: string | null;
  first_name: string;
  last_name: string;
  phone?: string | null;
  city?: string | null;
  postal_code?: string | null;
  street_address?: string | null;
  building_entrance?: string | null;
  floor?: string | null;
  apartment?: string | null;
  delivery_notes?: string | null;
  delivery_method?: 'address' | 'speedy_office' | 'speedy_automat';
  speedy_office_id?: string | null;
  speedy_office_name?: string | null;
  speedy_office_address?: string | null;
  is_default?: boolean;
}

export interface AddressUpdate {
  label?: string | null;
  first_name?: string;
  last_name?: string;
  phone?: string | null;
  city?: string | null;
  postal_code?: string | null;
  street_address?: string | null;
  building_entrance?: string | null;
  floor?: string | null;
  apartment?: string | null;
  delivery_notes?: string | null;
  delivery_method?: 'address' | 'speedy_office' | 'speedy_automat';
  speedy_office_id?: string | null;
  speedy_office_name?: string | null;
  speedy_office_address?: string | null;
  is_default?: boolean;
}

// ============================================================================
// Orders Table
// ============================================================================

// Order type discriminator
export type OrderType =
  | 'subscription'
  | 'onetime-mystery'
  | 'onetime-revealed'
  | 'direct'
  | 'immediate-self-pick'
  | 'immediate-staff-pick';

/** One slot of a tier as stored on an immediate order (snapshot at order time) */
export interface EditionSlotSnapshot {
  category_id: string;
  category_name: string;
  quantity: number;
  is_sized: boolean;
}

export interface OrderRow {
  id: string;
  order_number: string;
  user_id: string | null;
  customer_email: string;
  customer_first_name: string;
  customer_last_name: string;
  customer_phone: string | null;
  shipping_address: ShippingAddressSnapshot;
  address_id: string | null;
  delivery_method: 'address' | 'speedy_office' | 'speedy_automat';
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
  status: OrderStatus;
  delivery_cycle_id: string | null;
  order_type: string; // OrderType
  subscription_id: string | null;
  converted_from_preorder_id: string | null;
  subscription_conversion_token: string | null;
  subscription_conversion_token_expires_at: string | null;
  subscription_conversion_status: string | null; // NULL | 'pending' | 'converted' | 'expired'
  converted_to_subscription_id: string | null;
  personalization_token: string | null;
  personalization_token_expires_at: string | null;
  shipped_at: string | null;       // TIMESTAMPTZ as ISO string, set when status → shipped
  delivery_fee_eur: number;
  delivery_fee_actual_eur: number | null;
  speedy_waybill_id: string | null;
  speedy_parcel_ids: string[] | null;
  speedy_created_at: string | null;
  speedy_status: string | null;
  speedy_status_code: number | null;
  speedy_last_tracked_at: string | null;
  speedy_sender_mode: SpeedySenderMode | null;
  speedy_pickup_request_id: string | null;
  speedy_pickup_requested_at: string | null;
  /** Immediate orders: the special box (edition) the order was placed on */
  edition_id: string | null;
  /** Immediate orders: last working day to hand the parcel to the courier (YYYY-MM-DD) */
  ship_by_date: string | null;
  /** Immediate orders: the working day by which the parcel must arrive (YYYY-MM-DD) */
  deliver_by_date: string | null;
  /** Immediate orders: snapshot of the tier's slots at order time */
  edition_slots: EditionSlotSnapshot[] | null;
  /** Immediate orders: snapshot of the edition's product limit; null = no limit */
  edition_product_ids: string[] | null;
  /** Set while a waybill is being created; older than 15 minutes counts as abandoned. */
  speedy_shipment_started_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrderInsert {
  user_id?: string | null;
  customer_email: string;
  customer_first_name: string;
  customer_last_name: string;
  customer_phone?: string | null;
  shipping_address: ShippingAddressSnapshot;
  address_id?: string | null;
  delivery_method?: 'address' | 'speedy_office' | 'speedy_automat';
  box_type: string;
  wants_personalization: boolean;
  sports?: string[] | null;
  sport_other?: string | null;
  colors?: string[] | null;
  flavors?: string[] | null;
  flavor_other?: string | null;
  dietary?: string[] | null;
  dietary_other?: string | null;
  size_upper?: string | null;
  size_lower?: string | null;
  additional_notes?: string | null;
  promo_code?: string | null;
  discount_percent?: number | null;
  original_price_eur?: number | null;
  final_price_eur?: number | null;
  status?: OrderStatus;
  subscription_id?: string | null;
  converted_from_preorder_id?: string | null;
  delivery_cycle_id?: string | null;
  order_type?: string;
  subscription_conversion_token?: string | null;
  subscription_conversion_token_expires_at?: string | null;
  subscription_conversion_status?: string | null;
  converted_to_subscription_id?: string | null;
  personalization_token?: string | null;
  personalization_token_expires_at?: string | null;
  delivery_fee_eur?: number;
  speedy_waybill_id?: string | null;
  speedy_parcel_ids?: string[] | null;
  speedy_created_at?: string | null;
  speedy_status?: string | null;
  speedy_status_code?: number | null;
  speedy_last_tracked_at?: string | null;
  speedy_sender_mode?: SpeedySenderMode | null;
  speedy_pickup_request_id?: string | null;
  speedy_pickup_requested_at?: string | null;
  edition_id?: string | null;
  ship_by_date?: string | null;
  deliver_by_date?: string | null;
  edition_slots?: EditionSlotSnapshot[] | null;
  edition_product_ids?: string[] | null;
}

export interface OrderUpdate {
  user_id?: string | null;
  status?: OrderStatus;
  shipping_address?: ShippingAddressSnapshot;
  address_id?: string | null;
  shipped_at?: string | null;
  delivery_cycle_id?: string | null;
  // Pricing / promo fields (admin-only mutations via applyPromoToOrder)
  promo_code?: string | null;
  discount_percent?: number | null;
  original_price_eur?: number | null;
  final_price_eur?: number | null;
  // Subscription conversion fields
  subscription_conversion_token?: string | null;
  subscription_conversion_token_expires_at?: string | null;
  subscription_conversion_status?: string | null;
  converted_to_subscription_id?: string | null;
  // Post-checkout personalization (thank-you page)
  personalization_token?: string | null;
  personalization_token_expires_at?: string | null;
  // Personalization preference columns (updated post-checkout)
  wants_personalization?: boolean;
  sports?: string[] | null;
  sport_other?: string | null;
  colors?: string[] | null;
  flavors?: string[] | null;
  flavor_other?: string | null;
  dietary?: string[] | null;
  dietary_other?: string | null;
  size_upper?: string | null;
  size_lower?: string | null;
  additional_notes?: string | null;
  delivery_fee_eur?: number;
  delivery_fee_actual_eur?: number | null;
  speedy_waybill_id?: string | null;
  speedy_parcel_ids?: string[] | null;
  speedy_created_at?: string | null;
  speedy_status?: string | null;
  speedy_status_code?: number | null;
  speedy_last_tracked_at?: string | null;
  speedy_sender_mode?: SpeedySenderMode | null;
  speedy_pickup_request_id?: string | null;
  speedy_pickup_requested_at?: string | null;
  // Immediate orders (special boxes)
  edition_id?: string | null;
  ship_by_date?: string | null;
  deliver_by_date?: string | null;
  edition_slots?: EditionSlotSnapshot[] | null;
  edition_product_ids?: string[] | null;
  speedy_shipment_started_at?: string | null;
}

// ============================================================================
// Speedy Pickup Requests Table (courier pickup from sender address)
// ============================================================================

/** How the parcel reaches Speedy: courier pickup from sender address or office drop-off */
export type SpeedySenderMode = 'pickup' | 'dropoff';

export type SpeedyPickupRequestStatus = 'pending' | 'requested' | 'failed';

export interface SpeedyPickupRequestRow {
  id: string;
  status: SpeedyPickupRequestStatus;
  delivery_cycle_id: string | null;
  speedy_order_ids: number[] | null;
  pickup_date: string; // DATE as YYYY-MM-DD
  visit_end_time: string; // HH:mm
  contact_name: string | null;
  phone_number: string | null;
  pickup_period_from: string | null;
  pickup_period_to: string | null;
  shipment_count: number;
  visit_fee_eur: number | null;
  error_message: string | null;
  requested_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface SpeedyPickupRequestInsert {
  id?: string;
  status?: SpeedyPickupRequestStatus;
  delivery_cycle_id?: string | null;
  speedy_order_ids?: number[] | null;
  pickup_date: string;
  visit_end_time: string;
  contact_name?: string | null;
  phone_number?: string | null;
  pickup_period_from?: string | null;
  pickup_period_to?: string | null;
  shipment_count?: number;
  visit_fee_eur?: number | null;
  error_message?: string | null;
  requested_by?: string | null;
}

export interface SpeedyPickupRequestUpdate {
  status?: SpeedyPickupRequestStatus;
  speedy_order_ids?: number[] | null;
  pickup_period_from?: string | null;
  pickup_period_to?: string | null;
  shipment_count?: number;
  error_message?: string | null;
}

// ============================================================================
// Inventory Tables (stock for immediate boxes)
// ============================================================================

/** Which half of a garment set a product is (only in sized categories) */
export type GarmentPart = 'top' | 'bottom';

/** Where a staff-defined category property applies */
export type InventoryPropertyAppliesTo = 'product' | 'variant';

/** Why a stock quantity changed. order/assignment/cancellation are written only by database functions. */
export type InventoryMovementReason =
  | 'restock'
  | 'correction'
  | 'write_off'
  | 'order'
  | 'assignment'
  | 'cancellation';

export interface InventoryCategoryRow {
  id: string;
  name: string;
  sort_order: number;
  is_sized: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface InventoryCategoryInsert {
  id?: string;
  name: string;
  sort_order?: number;
  is_sized?: boolean;
  is_active?: boolean;
}

export interface InventoryCategoryUpdate {
  name?: string;
  sort_order?: number;
  is_sized?: boolean;
  is_active?: boolean;
}

export interface InventoryCategoryPropertyRow {
  id: string;
  category_id: string;
  label: string;
  applies_to: InventoryPropertyAppliesTo;
  sort_order: number;
  created_at: string;
}

export interface InventoryCategoryPropertyInsert {
  id?: string;
  category_id: string;
  label: string;
  applies_to: InventoryPropertyAppliesTo;
  sort_order?: number;
}

export interface InventoryCategoryPropertyUpdate {
  label?: string;
  sort_order?: number;
}

export interface InventoryProductRow {
  id: string;
  category_id: string;
  name: string;
  description: string | null;
  image_url: string | null;
  is_vegan: boolean;
  garment_part: GarmentPart | null;
  /** Staff-defined property values keyed by property id */
  properties: Record<string, string>;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface InventoryProductInsert {
  id?: string;
  category_id: string;
  name: string;
  description?: string | null;
  image_url?: string | null;
  is_vegan?: boolean;
  garment_part?: GarmentPart | null;
  properties?: Record<string, string>;
  is_active?: boolean;
  sort_order?: number;
}

export interface InventoryProductUpdate {
  name?: string;
  description?: string | null;
  image_url?: string | null;
  is_vegan?: boolean;
  garment_part?: GarmentPart | null;
  properties?: Record<string, string>;
  is_active?: boolean;
  sort_order?: number;
}

export interface InventoryVariantRow {
  id: string;
  product_id: string;
  /** Flavour or colour name; may be empty */
  label: string;
  colour_hex: string | null;
  /** Value from the sizes option set; only for products in sized categories */
  size: string | null;
  image_url: string | null;
  /** Staff-defined property values keyed by property id */
  properties: Record<string, string>;
  /** Changes only through record_inventory_movement() */
  quantity: number;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

/** No `quantity`: new variants start at 0 and stock arrives through movements. */
export interface InventoryVariantInsert {
  id?: string;
  product_id: string;
  label?: string;
  colour_hex?: string | null;
  size?: string | null;
  image_url?: string | null;
  properties?: Record<string, string>;
  is_active?: boolean;
  sort_order?: number;
}

/** No `quantity`: it can only change through record_inventory_movement(). */
export interface InventoryVariantUpdate {
  label?: string;
  colour_hex?: string | null;
  size?: string | null;
  image_url?: string | null;
  properties?: Record<string, string>;
  is_active?: boolean;
  sort_order?: number;
}

/** Append-only stock ledger row */
export interface InventoryMovementRow {
  id: string;
  /** Monotonic write order; sort history by this, not created_at */
  seq: number;
  variant_id: string;
  delta: number;
  quantity_after: number;
  reason: InventoryMovementReason;
  note: string | null;
  order_id: string | null;
  created_by: string | null;
  created_at: string;
}

// ============================================================================
// Edition Tables (special boxes "Специални кутии")
// ============================================================================

/** Ways to order an edition: choose items yourself, or leave the choice to staff */
export type EditionMode = 'self_pick' | 'staff_pick';

/** Box tier; maps to the onetime-standard / onetime-premium box type */
export type EditionTier = 'standard' | 'premium';

export interface EditionRow {
  id: string;
  slug: string;
  name: string;
  intro: string | null;
  is_active: boolean;
  archived_at: string | null;
  modes: EditionMode[];
  tiers: EditionTier[];
  /** Arrival deadline in Bulgarian working days */
  delivery_working_days: number;
  /** Style preset id; validated in code against the registry in lib/editions/presets.ts */
  preset: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface EditionInsert {
  id?: string;
  slug: string;
  name: string;
  intro?: string | null;
  is_active?: boolean;
  modes: EditionMode[];
  tiers: EditionTier[];
  delivery_working_days?: number;
  preset?: string;
  sort_order?: number;
}

export interface EditionUpdate {
  slug?: string;
  name?: string;
  intro?: string | null;
  is_active?: boolean;
  modes?: EditionMode[];
  tiers?: EditionTier[];
  delivery_working_days?: number;
  preset?: string;
  sort_order?: number;
}

export interface EditionSlotRow {
  id: string;
  edition_id: string;
  tier: EditionTier;
  category_id: string;
  quantity: number;
  sort_order: number;
}

export interface EditionSlotInsert {
  id?: string;
  edition_id: string;
  tier: EditionTier;
  category_id: string;
  quantity: number;
  sort_order?: number;
}

export interface EditionSlotUpdate {
  tier?: EditionTier;
  category_id?: string;
  quantity?: number;
  sort_order?: number;
}

export interface EditionProductRow {
  edition_id: string;
  product_id: string;
}

/** A customer notice of an edition, for chosen tiers and ways of ordering, in the ticked places */
export interface EditionMessageRow {
  id: string;
  edition_id: string;
  body: string;
  tiers: EditionTier[];
  modes: EditionMode[];
  show_on_page: boolean;
  show_in_checkout: boolean;
  show_in_email: boolean;
  sort_order: number;
  created_at: string;
}

export interface EditionMessageInsert {
  id?: string;
  edition_id: string;
  body: string;
  tiers: EditionTier[];
  modes: EditionMode[];
  show_on_page?: boolean;
  show_in_checkout?: boolean;
  show_in_email?: boolean;
  sort_order?: number;
}

// ============================================================================
// Inventory Reservation Tables (short holds on stock; never change quantity)
// ============================================================================

export type InventoryReservationStatus = 'active' | 'consumed' | 'released';

/** One slot of a tier as stored in a reservation's snapshot */
export interface ReservationSlotSnapshot {
  category_id: string;
  category_name: string;
  quantity: number;
  is_sized: boolean;
}

export interface InventoryReservationRow {
  id: string;
  /** Random token from the visitor's httpOnly cookie */
  token: string;
  edition_id: string;
  tier: EditionTier;
  size_upper: string | null;
  size_lower: string | null;
  /** Snapshot of the tier's slots when the reservation was made */
  edition_slots: ReservationSlotSnapshot[];
  /** Snapshot of the edition's product limit list; null = no limit */
  edition_product_ids: string[] | null;
  status: InventoryReservationStatus;
  expires_at: string;
  order_id: string | null;
  created_at: string;
}

export interface InventoryReservationInsert {
  id?: string;
  token: string;
  edition_id: string;
  tier: EditionTier;
  size_upper?: string | null;
  size_lower?: string | null;
  edition_slots: ReservationSlotSnapshot[];
  edition_product_ids?: string[] | null;
  status?: InventoryReservationStatus;
  expires_at: string;
  order_id?: string | null;
}

export interface InventoryReservationUpdate {
  status?: InventoryReservationStatus;
  expires_at?: string;
  order_id?: string | null;
}

export interface InventoryReservationItemRow {
  reservation_id: string;
  variant_id: string;
  quantity: number;
}

/** One row of inventory_variant_availability() */
export interface InventoryVariantAvailabilityRow {
  variant_id: string;
  quantity: number;
  reserved: number;
  available: number;
}

/** One row of inventory_category_availability() */
export interface InventoryCategoryAvailabilityRow {
  category_id: string;
  available: number;
}

/** One row of inventory_category_holdback() */
export interface InventoryCategoryHoldbackRow {
  category_id: string;
  held: number;
}

/** One row of inventory_staff_pick_free(): eligible units minus the full hold of all unassigned staff-pick orders */
export interface InventoryStaffPickFreeRow {
  category_id: string;
  free: number;
}

// ============================================================================
// Order Items Table (item lines of immediate orders)
// ============================================================================

export type OrderItemSource = 'customer' | 'staff';

/** One item line of an immediate order; names, label, size and colour are a snapshot at order time */
export interface OrderItemRow {
  id: string;
  order_id: string;
  variant_id: string | null;
  product_id: string | null;
  category_id: string | null;
  category_name: string;
  product_name: string;
  variant_label: string;
  size: string | null;
  colour_hex: string | null;
  quantity: number;
  source: OrderItemSource;
  added_by: string | null;
  /** Set when the line's stock was returned on cancellation */
  restocked_at: string | null;
  created_at: string;
}

// ============================================================================
// Order Price History Table (audit trail for admin promo/pricing changes)
// ============================================================================

export interface OrderPriceHistoryRow {
  id: string;
  order_id: string;
  changed_by: string | null;
  change_type: string;
  prev_promo_code: string | null;
  prev_discount_percent: number | null;
  prev_original_price_eur: number | null;
  prev_final_price_eur: number | null;
  new_promo_code: string | null;
  new_discount_percent: number | null;
  new_original_price_eur: number | null;
  new_final_price_eur: number | null;
  notes: string | null;
  created_at: string;
}

export interface OrderPriceHistoryInsert {
  order_id: string;
  changed_by?: string | null;
  change_type: string;
  prev_promo_code?: string | null;
  prev_discount_percent?: number | null;
  prev_original_price_eur?: number | null;
  prev_final_price_eur?: number | null;
  new_promo_code?: string | null;
  new_discount_percent?: number | null;
  new_original_price_eur?: number | null;
  new_final_price_eur?: number | null;
  notes?: string | null;
}

// ============================================================================
// Order Status History Table
// ============================================================================

export interface OrderStatusHistoryRow {
  id: string;
  order_id: string;
  from_status: OrderStatus | null;
  to_status: OrderStatus;
  changed_by: string | null;
  notes: string | null;
  created_at: string;
}

export interface OrderStatusHistoryInsert {
  order_id: string;
  from_status?: OrderStatus | null;
  to_status: OrderStatus;
  changed_by?: string | null;
  notes?: string | null;
}

// ============================================================================
// Order Changes Table (post-checkout changes, reviewed by staff)
// ============================================================================

export type OrderChangeType =
  | 'cancellation'
  | 'delivery'
  | 'dietary_sizes'
  | 'personalization'
  | 'notes'
  | 'contact';

export type OrderChangeAuthorType = 'guest' | 'customer' | 'staff';

/** One displayed line of a change: field label with old and new value. */
export interface OrderChangeLine {
  label: string;
  old: string;
  new: string;
}

export interface OrderChangeRow {
  id: string;
  order_id: string;
  change_type: OrderChangeType;
  lines: OrderChangeLine[];
  old_values: Record<string, unknown>;
  new_values: Record<string, unknown>;
  author_type: OrderChangeAuthorType;
  author_user_id: string | null;
  author_name: string;
  author_email: string;
  applied_to_subscription_id: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  created_at: string;
}

export interface OrderChangeInsert {
  order_id: string;
  change_type: OrderChangeType;
  lines?: OrderChangeLine[];
  old_values?: Record<string, unknown>;
  new_values?: Record<string, unknown>;
  author_type: OrderChangeAuthorType;
  author_user_id?: string | null;
  author_name: string;
  author_email: string;
  applied_to_subscription_id?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
}

export interface OrderChangeUpdate {
  applied_to_subscription_id?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
}

export interface OrderGuestCodeRow {
  id: string;
  order_id: string;
  code: string;
  attempts: number;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export interface OrderGuestCodeInsert {
  order_id: string;
  code: string;
  expires_at: string;
}

export interface OrderGuestSessionRow {
  id: string;
  order_id: string;
  token_hash: string;
  expires_at: string;
  created_at: string;
}

export interface OrderGuestSessionInsert {
  order_id: string;
  token_hash: string;
  expires_at: string;
}

// ============================================================================
// Delivery Confirmation Reminders Table
// ============================================================================

export interface DeliveryConfirmationReminderRow {
  id: string;
  order_id: string;
  reminder_number: number;         // 1, 2, or 3
  sent_at: string;                 // TIMESTAMPTZ as ISO string
}

export interface DeliveryConfirmationReminderInsert {
  order_id: string;
  reminder_number: number;
  sent_at?: string;                // Defaults to NOW() in DB
}

// ============================================================================
// Delivery Cycle Types
// ============================================================================

export type DeliveryCycleStatus = 'upcoming' | 'delivered' | 'archived';

export interface DeliveryCycleRow {
  id: string;
  delivery_date: string;        // DATE as ISO string
  order_cutoff_at: string;      // TIMESTAMPTZ as ISO string
  status: DeliveryCycleStatus;
  title: string | null;
  description: string | null;
  is_revealed: boolean;
  revealed_at: string | null;   // TIMESTAMPTZ as ISO string
  created_at: string;
  updated_at: string;
}

export interface DeliveryCycleInsert {
  delivery_date: string;
  order_cutoff_at: string;      // TIMESTAMPTZ as ISO string
  status?: DeliveryCycleStatus;
  title?: string | null;
  description?: string | null;
  is_revealed?: boolean;
}

export interface DeliveryCycleUpdate {
  delivery_date?: string;
  order_cutoff_at?: string;     // TIMESTAMPTZ as ISO string
  status?: DeliveryCycleStatus;
  title?: string | null;
  description?: string | null;
  is_revealed?: boolean;
  revealed_at?: string | null;
}

/** Lightweight cycle data for dropdown selectors */
export interface CycleDropdownOption {
  id: string;
  delivery_date: string;
  status: DeliveryCycleStatus;
  title: string | null;
}

export interface DeliveryCycleItemRow {
  id: string;
  delivery_cycle_id: string;
  name: string;
  description: string | null;
  image_url: string | null;
  category: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface DeliveryCycleItemInsert {
  delivery_cycle_id: string;
  name: string;
  description?: string | null;
  image_url?: string | null;
  category?: string | null;
  sort_order?: number;
}

export interface DeliveryCycleItemUpdate {
  name?: string;
  description?: string | null;
  image_url?: string | null;
  category?: string | null;
  sort_order?: number;
}

// ============================================================================
// Subscription Types
// ============================================================================

export type SubscriptionStatus = 'active' | 'paused' | 'cancelled' | 'expired';

export interface SubscriptionRow {
  id: string;
  subscription_number: string;
  user_id: string;
  box_type: string;
  status: SubscriptionStatus;
  frequency: string;                // 'monthly' | 'seasonal'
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
  base_price_eur: number;
  current_price_eur: number;
  promo_max_cycles: number | null;
  promo_cycles_used: number;
  default_address_id: string | null;
  started_at: string;
  first_cycle_id: string | null;
  last_delivered_cycle_id: string | null;
  paused_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface SubscriptionInsert {
  user_id: string;
  box_type: string;
  status?: SubscriptionStatus;
  frequency?: string;
  wants_personalization?: boolean;
  sports?: string[] | null;
  sport_other?: string | null;
  colors?: string[] | null;
  flavors?: string[] | null;
  flavor_other?: string | null;
  dietary?: string[] | null;
  dietary_other?: string | null;
  size_upper?: string | null;
  size_lower?: string | null;
  additional_notes?: string | null;
  promo_code?: string | null;
  discount_percent?: number | null;
  base_price_eur: number;
  current_price_eur: number;
  promo_max_cycles?: number | null;
  promo_cycles_used?: number;
  default_address_id?: string | null;
  first_cycle_id?: string | null;
}

export interface SubscriptionUpdate {
  status?: SubscriptionStatus;
  frequency?: string;
  wants_personalization?: boolean;
  sports?: string[] | null;
  sport_other?: string | null;
  colors?: string[] | null;
  flavors?: string[] | null;
  flavor_other?: string | null;
  dietary?: string[] | null;
  dietary_other?: string | null;
  size_upper?: string | null;
  size_lower?: string | null;
  additional_notes?: string | null;
  default_address_id?: string | null;
  first_cycle_id?: string | null;
  last_delivered_cycle_id?: string | null;
  paused_at?: string | null;
  cancelled_at?: string | null;
  cancellation_reason?: string | null;
  promo_code?: string | null;
  discount_percent?: number | null;
  base_price_eur?: number;
  current_price_eur?: number;
  promo_max_cycles?: number | null;
  promo_cycles_used?: number;
}

export interface SubscriptionHistoryRow {
  id: string;
  subscription_id: string;
  action: string;
  details: Record<string, unknown> | null;
  performed_by: string | null;
  created_at: string;
}

export interface SubscriptionHistoryInsert {
  subscription_id: string;
  action: string;
  details?: Record<string, unknown> | null;
  performed_by?: string | null;
}

// ============================================================================
// Email Campaign Types
// ============================================================================

export type EmailCampaignTypeEnum = 'one-off' | 'promotional' | 'lifecycle';
export type EmailCampaignStatusEnum = 'draft' | 'scheduled' | 'sending' | 'sent' | 'paused' | 'cancelled' | 'failed';
export type EmailRecipientStatusEnum = 'pending' | 'sent' | 'delivered' | 'opened' | 'clicked' | 'bounced' | 'failed' | 'skipped';
export type EmailLogStatusEnum = 'sent' | 'delivered' | 'opened' | 'clicked' | 'bounced' | 'failed' | 'spam' | 'blocked';
export type TargetListTypeEnum = 'preorder-holders' | 'subscribers' | 'all-customers' | 'custom-list';

export interface EmailCampaignRow {
  id: string;
  name: string;
  subject: string;
  template_id: number | null;
  html_content: string | null;
  campaign_type: EmailCampaignTypeEnum;
  status: EmailCampaignStatusEnum;
  target_list_type: TargetListTypeEnum;
  target_filter: Record<string, unknown>;
  params: Record<string, unknown>;
  scheduled_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  total_recipients: number;
  sent_count: number;
  failed_count: number;
  brevo_campaign_id: string | null;
  created_by: string;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface EmailCampaignInsert {
  name: string;
  subject: string;
  template_id?: number | null;
  html_content?: string | null;
  campaign_type: EmailCampaignTypeEnum;
  target_list_type: TargetListTypeEnum;
  target_filter?: Record<string, unknown>;
  params?: Record<string, unknown>;
  scheduled_at?: string | null;
  brevo_campaign_id?: string | null;
  created_by: string;
}

export interface EmailCampaignUpdate {
  name?: string;
  subject?: string;
  template_id?: number | null;
  html_content?: string | null;
  status?: EmailCampaignStatusEnum;
  target_filter?: Record<string, unknown>;
  params?: Record<string, unknown>;
  scheduled_at?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  total_recipients?: number;
  sent_count?: number;
  failed_count?: number;
  brevo_campaign_id?: string | null;
  updated_by?: string;
}

export interface EmailCampaignRecipientRow {
  id: string;
  campaign_id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  preorder_id: string | null;
  params: Record<string, unknown>;
  status: EmailRecipientStatusEnum;
  brevo_message_id: string | null;
  sent_at: string | null;
  error: string | null;
  variant_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface EmailCampaignRecipientInsert {
  campaign_id: string;
  email: string;
  first_name?: string | null;
  last_name?: string | null;
  preorder_id?: string | null;
  params?: Record<string, unknown>;
  variant_id?: string | null;
}

export interface EmailCampaignHistoryRow {
  id: string;
  campaign_id: string;
  action: string;
  changed_by: string;
  notes: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface EmailCampaignHistoryInsert {
  campaign_id: string;
  action: string;
  changed_by: string;
  notes?: string | null;
  metadata?: Record<string, unknown>;
}

export interface EmailSendLogRow {
  id: string;
  email_type: 'transactional' | 'campaign';
  email_category: string;
  recipient_email: string;
  recipient_name: string | null;
  subject: string | null;
  template_id: number | null;
  brevo_message_id: string | null;
  campaign_id: string | null;
  status: EmailLogStatusEnum;
  params: Record<string, unknown> | null;
  error: string | null;
  related_entity_type: string | null;
  related_entity_id: string | null;
  delivered_at: string | null;
  opened_at: string | null;
  clicked_at: string | null;
  unsubscribed_at: string | null;
  webhook_events: unknown[];
  created_at: string;
}

export interface EmailSendLogInsert {
  email_type: 'transactional' | 'campaign';
  email_category: string;
  recipient_email: string;
  recipient_name?: string | null;
  subject?: string | null;
  template_id?: number | null;
  brevo_message_id?: string | null;
  campaign_id?: string | null;
  status?: EmailLogStatusEnum;
  params?: Record<string, unknown> | null;
  error?: string | null;
  related_entity_type?: string | null;
  related_entity_id?: string | null;
  delivered_at?: string | null;
  opened_at?: string | null;
  clicked_at?: string | null;
  unsubscribed_at?: string | null;
  webhook_events?: unknown[];
}

export interface EmailMonthlyUsageRow {
  month: string;
  transactional_sent: number;
  campaign_sent: number;
  total_sent: number;
  monthly_limit: number;
  alert_sent_80: boolean;
  alert_sent_95: boolean;
}

// ============================================================================
// Email A/B Variant Types
// ============================================================================

export interface EmailABVariantRow {
  id: string;
  campaign_id: string;
  variant_label: string;
  subject: string | null;
  template_id: number | null;
  params: Record<string, unknown>;
  recipient_percentage: number;
  sent_count: number;
  delivered_count: number;
  opened_count: number;
  clicked_count: number;
  created_at: string;
}

export interface EmailABVariantInsert {
  campaign_id: string;
  variant_label: string;
  subject?: string | null;
  template_id?: number | null;
  params?: Record<string, unknown>;
  recipient_percentage: number;
}

export interface EmailABVariantUpdate {
  variant_label?: string;
  subject?: string | null;
  template_id?: number | null;
  params?: Record<string, unknown>;
  recipient_percentage?: number;
  sent_count?: number;
  delivered_count?: number;
  opened_count?: number;
  clicked_count?: number;
}

// ============================================================================
// Email Unsubscribe Types
// ============================================================================

export interface EmailUnsubscribeRow {
  id: string;
  email: string;
  source: string;
  campaign_id: string | null;
  reason: string | null;
  unsubscribed_at: string;
}

export interface EmailUnsubscribeInsert {
  email: string;
  source?: string;
  campaign_id?: string | null;
  reason?: string | null;
}

// ============================================================================
// Feedback Form Types
// ============================================================================

/** Supported field types in feedback form schemas */
export type FeedbackFieldType = 'rating' | 'text' | 'textarea' | 'select' | 'multi_select' | 'boolean' | 'nps';

export interface FeedbackFieldDefinition {
  id: string;
  type: FeedbackFieldType;
  label: string;
  required: boolean;
  image_url?: string | null;
  choices?: string[];
  options?: Record<string, unknown>;
  /** Client-only stable key for React - not persisted to the database. */
  _key?: string;
}

export interface FeedbackFormSchema {
  version: number;
  fields: FeedbackFieldDefinition[];
}

export interface FeedbackFormSettings {
  requireAuth?: boolean;
  allowMultiple?: boolean;
  thankYouMessage?: string;
  requireToken?: boolean;
}

export interface FeedbackFormRow {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  schema: FeedbackFormSchema;
  settings: FeedbackFormSettings;
  version: number;
  campaign_id: string | null;
  delivery_cycle_id: string | null;
  is_active: boolean;
  starts_at: string | null;
  ends_at: string | null;
  access_token: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface FeedbackFormInsert {
  slug: string;
  title: string;
  description?: string | null;
  schema: FeedbackFormSchema;
  settings?: FeedbackFormSettings;
  access_token?: string | null;
  campaign_id?: string | null;
  delivery_cycle_id?: string | null;
  is_active?: boolean;
  starts_at?: string | null;
  ends_at?: string | null;
  created_by: string;
}

export interface FeedbackFormUpdate {
  slug?: string;
  title?: string;
  description?: string | null;
  schema?: FeedbackFormSchema;
  settings?: FeedbackFormSettings;
  access_token?: string | null;
  version?: number;
  campaign_id?: string | null;
  delivery_cycle_id?: string | null;
  is_active?: boolean;
  starts_at?: string | null;
  ends_at?: string | null;
}

export interface FeedbackResponseRow {
  id: string;
  form_id: string;
  form_version: number;
  user_id: string | null;
  answers: Record<string, unknown>;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface FeedbackResponseInsert {
  form_id: string;
  form_version: number;
  user_id?: string | null;
  answers: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface FeedbackFormHistoryRow {
  id: string;
  form_id: string;
  action: string;
  changed_by: string;
  previous_schema: FeedbackFormSchema | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface FeedbackFormHistoryInsert {
  form_id: string;
  action: string;
  changed_by: string;
  previous_schema?: FeedbackFormSchema | null;
  metadata?: Record<string, unknown>;
}

// ============================================================================
// RPC Function Return Types
// ============================================================================

export interface BoxPriceInfo {
  box_type_id: string;
  box_type_name: string;
  original_price_eur: number;
  discount_percent: number;
  discount_amount_eur: number;
  final_price_eur: number;
}

// ============================================================================
// Database Schema Type (for Supabase client)
// ============================================================================

/**
 * Converts an interface to a plain mapped type so it satisfies
 * Record<string, unknown> in TypeScript 5.9+.
 * (TS 5.9 no longer considers interfaces assignable to index-signature types.)
 */
type ToRecord<T> = { [K in keyof T]: T[K] };

export interface Database {
  public: {
    Tables: {
      preorders: {
        Row: ToRecord<Preorder>;
        Insert: ToRecord<PreorderInsert>;
        Update: ToRecord<Partial<PreorderInsert> & {
          conversion_token?: string | null;
          conversion_token_expires_at?: string | null;
          conversion_status?: PreorderConversionStatus;
          converted_to_order_id?: string | null;
          email_consent?: boolean;
          email_consent_at?: string | null;
        }>;
        Relationships: [{
          foreignKeyName: 'preorders_converted_to_order_id_fkey';
          columns: ['converted_to_order_id'];
          referencedRelation: 'orders';
          referencedColumns: ['id'];
        }];
      };
      box_types: {
        Row: ToRecord<BoxTypeRow>;
        Insert: ToRecord<BoxTypeInsert>;
        Update: ToRecord<BoxTypeUpdate>;
        Relationships: [];
      };
      promo_codes: {
        Row: ToRecord<PromoCodeRow>;
        Insert: ToRecord<PromoCodeInsert>;
        Update: ToRecord<PromoCodeUpdate>;
        Relationships: [];
      };
      promo_code_usages: {
        Row: ToRecord<PromoCodeUsageRow>;
        Insert: Omit<ToRecord<PromoCodeUsageRow>, 'id' | 'used_at'> & { id?: string; used_at?: string };
        Update: Partial<ToRecord<PromoCodeUsageRow>>;
        Relationships: [
          {
            foreignKeyName: 'promo_code_usages_promo_code_id_fkey';
            columns: ['promo_code_id'];
            referencedRelation: 'promo_codes';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'promo_code_usages_user_id_fkey';
            columns: ['user_id'];
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'promo_code_usages_order_id_fkey';
            columns: ['order_id'];
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          }
        ];
      };
      options: {
        Row: ToRecord<OptionRow>;
        Insert: ToRecord<OptionInsert>;
        Update: ToRecord<OptionUpdate>;
        Relationships: [];
      };
      site_config: {
        Row: ToRecord<SiteConfigRow>;
        Insert: ToRecord<SiteConfigInsert>;
        Update: ToRecord<SiteConfigUpdate>;
        Relationships: [];
      };
      email_otp_verifications: {
        Row: {
          email: string;
          otp_hash: string;
          attempts: number;
          created_at: string;
          expires_at: string;
        };
        Insert: {
          email: string;
          otp_hash: string;
          attempts?: number;
          created_at?: string;
          expires_at: string;
        };
        Update: {
          email?: string;
          otp_hash?: string;
          attempts?: number;
          created_at?: string;
          expires_at?: string;
        };
        Relationships: [];
      };
      user_profiles: {
        Row: ToRecord<UserProfileRow>;
        Insert: ToRecord<UserProfileInsert>;
        Update: ToRecord<UserProfileUpdate>;
        Relationships: [{
          foreignKeyName: 'user_profiles_id_fkey';
          columns: ['id'];
          referencedRelation: 'users';
          referencedColumns: ['id'];
        }];
      };
      addresses: {
        Row: ToRecord<AddressRow>;
        Insert: ToRecord<AddressInsert>;
        Update: ToRecord<AddressUpdate>;
        Relationships: [{
          foreignKeyName: 'addresses_user_id_fkey';
          columns: ['user_id'];
          referencedRelation: 'users';
          referencedColumns: ['id'];
        }];
      };
      orders: {
        Row: ToRecord<OrderRow>;
        Insert: ToRecord<OrderInsert>;
        Update: ToRecord<OrderUpdate>;
        Relationships: [{
          foreignKeyName: 'orders_user_id_fkey';
          columns: ['user_id'];
          referencedRelation: 'users';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'orders_address_id_fkey';
          columns: ['address_id'];
          referencedRelation: 'addresses';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'orders_converted_from_preorder_id_fkey';
          columns: ['converted_from_preorder_id'];
          referencedRelation: 'preorders';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'orders_delivery_cycle_id_fkey';
          columns: ['delivery_cycle_id'];
          referencedRelation: 'delivery_cycles';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'orders_subscription_id_fkey';
          columns: ['subscription_id'];
          referencedRelation: 'subscriptions';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'orders_speedy_pickup_request_id_fkey';
          columns: ['speedy_pickup_request_id'];
          referencedRelation: 'speedy_pickup_requests';
          referencedColumns: ['id'];
        }];
      };
      speedy_pickup_requests: {
        Row: ToRecord<SpeedyPickupRequestRow>;
        Insert: ToRecord<SpeedyPickupRequestInsert>;
        Update: ToRecord<SpeedyPickupRequestUpdate>;
        Relationships: [{
          foreignKeyName: 'speedy_pickup_requests_delivery_cycle_id_fkey';
          columns: ['delivery_cycle_id'];
          referencedRelation: 'delivery_cycles';
          referencedColumns: ['id'];
        }];
      };
      inventory_categories: {
        Row: ToRecord<InventoryCategoryRow>;
        Insert: ToRecord<InventoryCategoryInsert>;
        Update: ToRecord<InventoryCategoryUpdate>;
        Relationships: [];
      };
      inventory_category_properties: {
        Row: ToRecord<InventoryCategoryPropertyRow>;
        Insert: ToRecord<InventoryCategoryPropertyInsert>;
        Update: ToRecord<InventoryCategoryPropertyUpdate>;
        Relationships: [{
          foreignKeyName: 'inventory_category_properties_category_id_fkey';
          columns: ['category_id'];
          referencedRelation: 'inventory_categories';
          referencedColumns: ['id'];
        }];
      };
      inventory_products: {
        Row: ToRecord<InventoryProductRow>;
        Insert: ToRecord<InventoryProductInsert>;
        Update: ToRecord<InventoryProductUpdate>;
        Relationships: [{
          foreignKeyName: 'inventory_products_category_id_fkey';
          columns: ['category_id'];
          referencedRelation: 'inventory_categories';
          referencedColumns: ['id'];
        }];
      };
      inventory_variants: {
        Row: ToRecord<InventoryVariantRow>;
        Insert: ToRecord<InventoryVariantInsert>;
        Update: ToRecord<InventoryVariantUpdate>;
        Relationships: [{
          foreignKeyName: 'inventory_variants_product_id_fkey';
          columns: ['product_id'];
          referencedRelation: 'inventory_products';
          referencedColumns: ['id'];
        }];
      };
      inventory_movements: {
        Row: ToRecord<InventoryMovementRow>;
        // Rows are written only by record_inventory_movement(); the ledger is append-only
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [{
          foreignKeyName: 'inventory_movements_variant_id_fkey';
          columns: ['variant_id'];
          referencedRelation: 'inventory_variants';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'inventory_movements_order_id_fkey';
          columns: ['order_id'];
          referencedRelation: 'orders';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'inventory_movements_created_by_fkey';
          columns: ['created_by'];
          referencedRelation: 'users';
          referencedColumns: ['id'];
        }];
      };
      editions: {
        Row: ToRecord<EditionRow>;
        Insert: ToRecord<EditionInsert>;
        Update: ToRecord<EditionUpdate>;
        Relationships: [];
      };
      edition_slots: {
        Row: ToRecord<EditionSlotRow>;
        Insert: ToRecord<EditionSlotInsert>;
        Update: ToRecord<EditionSlotUpdate>;
        Relationships: [{
          foreignKeyName: 'edition_slots_edition_id_fkey';
          columns: ['edition_id'];
          referencedRelation: 'editions';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'edition_slots_category_id_fkey';
          columns: ['category_id'];
          referencedRelation: 'inventory_categories';
          referencedColumns: ['id'];
        }];
      };
      edition_products: {
        Row: ToRecord<EditionProductRow>;
        Insert: ToRecord<EditionProductRow>;
        Update: Partial<ToRecord<EditionProductRow>>;
        Relationships: [{
          foreignKeyName: 'edition_products_edition_id_fkey';
          columns: ['edition_id'];
          referencedRelation: 'editions';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'edition_products_product_id_fkey';
          columns: ['product_id'];
          referencedRelation: 'inventory_products';
          referencedColumns: ['id'];
        }];
      };
      edition_messages: {
        Row: ToRecord<EditionMessageRow>;
        Insert: ToRecord<EditionMessageInsert>;
        Update: Partial<ToRecord<EditionMessageInsert>>;
        Relationships: [{
          foreignKeyName: 'edition_messages_edition_id_fkey';
          columns: ['edition_id'];
          referencedRelation: 'editions';
          referencedColumns: ['id'];
        }];
      };
      inventory_reservations: {
        Row: ToRecord<InventoryReservationRow>;
        Insert: ToRecord<InventoryReservationInsert>;
        Update: ToRecord<InventoryReservationUpdate>;
        Relationships: [{
          foreignKeyName: 'inventory_reservations_edition_id_fkey';
          columns: ['edition_id'];
          referencedRelation: 'editions';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'inventory_reservations_order_id_fkey';
          columns: ['order_id'];
          referencedRelation: 'orders';
          referencedColumns: ['id'];
        }];
      };
      inventory_reservation_items: {
        Row: ToRecord<InventoryReservationItemRow>;
        Insert: ToRecord<InventoryReservationItemRow>;
        Update: Partial<ToRecord<InventoryReservationItemRow>>;
        Relationships: [{
          foreignKeyName: 'inventory_reservation_items_reservation_id_fkey';
          columns: ['reservation_id'];
          referencedRelation: 'inventory_reservations';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'inventory_reservation_items_variant_id_fkey';
          columns: ['variant_id'];
          referencedRelation: 'inventory_variants';
          referencedColumns: ['id'];
        }];
      };
      order_items: {
        Row: ToRecord<OrderItemRow>;
        // Rows are written only by create_immediate_order() and assign_order_items()
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [{
          foreignKeyName: 'order_items_order_id_fkey';
          columns: ['order_id'];
          referencedRelation: 'orders';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'order_items_variant_id_fkey';
          columns: ['variant_id'];
          referencedRelation: 'inventory_variants';
          referencedColumns: ['id'];
        }];
      };
      delivery_cycles: {
        Row: ToRecord<DeliveryCycleRow>;
        Insert: ToRecord<DeliveryCycleInsert>;
        Update: ToRecord<DeliveryCycleUpdate>;
        Relationships: [];
      };
      delivery_cycle_items: {
        Row: ToRecord<DeliveryCycleItemRow>;
        Insert: ToRecord<DeliveryCycleItemInsert>;
        Update: ToRecord<DeliveryCycleItemUpdate>;
        Relationships: [{
          foreignKeyName: 'delivery_cycle_items_delivery_cycle_id_fkey';
          columns: ['delivery_cycle_id'];
          referencedRelation: 'delivery_cycles';
          referencedColumns: ['id'];
        }];
      };
      order_price_history: {
        Row: ToRecord<OrderPriceHistoryRow>;
        Insert: ToRecord<OrderPriceHistoryInsert>;
        Update: ToRecord<Partial<OrderPriceHistoryInsert>>;
        Relationships: [{
          foreignKeyName: 'order_price_history_order_id_fkey';
          columns: ['order_id'];
          referencedRelation: 'orders';
          referencedColumns: ['id'];
        }];
      };
      order_status_history: {
        Row: ToRecord<OrderStatusHistoryRow>;
        Insert: ToRecord<OrderStatusHistoryInsert>;
        Update: ToRecord<Partial<OrderStatusHistoryInsert>>;
        Relationships: [{
          foreignKeyName: 'order_status_history_order_id_fkey';
          columns: ['order_id'];
          referencedRelation: 'orders';
          referencedColumns: ['id'];
        }];
      };
      order_changes: {
        Row: ToRecord<OrderChangeRow>;
        Insert: ToRecord<OrderChangeInsert>;
        Update: ToRecord<OrderChangeUpdate>;
        Relationships: [{
          foreignKeyName: 'order_changes_order_id_fkey';
          columns: ['order_id'];
          referencedRelation: 'orders';
          referencedColumns: ['id'];
        }];
      };
      order_guest_codes: {
        Row: ToRecord<OrderGuestCodeRow>;
        Insert: ToRecord<OrderGuestCodeInsert>;
        Update: ToRecord<Partial<OrderGuestCodeRow>>;
        Relationships: [{
          foreignKeyName: 'order_guest_codes_order_id_fkey';
          columns: ['order_id'];
          referencedRelation: 'orders';
          referencedColumns: ['id'];
        }];
      };
      order_guest_sessions: {
        Row: ToRecord<OrderGuestSessionRow>;
        Insert: ToRecord<OrderGuestSessionInsert>;
        Update: ToRecord<Partial<OrderGuestSessionRow>>;
        Relationships: [{
          foreignKeyName: 'order_guest_sessions_order_id_fkey';
          columns: ['order_id'];
          referencedRelation: 'orders';
          referencedColumns: ['id'];
        }];
      };
      delivery_confirmation_reminders: {
        Row: ToRecord<DeliveryConfirmationReminderRow>;
        Insert: ToRecord<DeliveryConfirmationReminderInsert>;
        Update: ToRecord<Partial<DeliveryConfirmationReminderInsert>>;
        Relationships: [{
          foreignKeyName: 'delivery_confirmation_reminders_order_id_fkey';
          columns: ['order_id'];
          referencedRelation: 'orders';
          referencedColumns: ['id'];
        }];
      };
      subscriptions: {
        Row: ToRecord<SubscriptionRow>;
        Insert: ToRecord<SubscriptionInsert>;
        Update: ToRecord<SubscriptionUpdate>;
        Relationships: [{
          foreignKeyName: 'subscriptions_user_id_fkey';
          columns: ['user_id'];
          referencedRelation: 'users';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'subscriptions_default_address_id_fkey';
          columns: ['default_address_id'];
          referencedRelation: 'addresses';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'subscriptions_first_cycle_id_fkey';
          columns: ['first_cycle_id'];
          referencedRelation: 'delivery_cycles';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'subscriptions_last_delivered_cycle_id_fkey';
          columns: ['last_delivered_cycle_id'];
          referencedRelation: 'delivery_cycles';
          referencedColumns: ['id'];
        }];
      };
      subscription_history: {
        Row: ToRecord<SubscriptionHistoryRow>;
        Insert: ToRecord<SubscriptionHistoryInsert>;
        Update: ToRecord<Partial<SubscriptionHistoryInsert>>;
        Relationships: [{
          foreignKeyName: 'subscription_history_subscription_id_fkey';
          columns: ['subscription_id'];
          referencedRelation: 'subscriptions';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'subscription_history_performed_by_fkey';
          columns: ['performed_by'];
          referencedRelation: 'users';
          referencedColumns: ['id'];
        }];
      };
      email_campaigns: {
        Row: ToRecord<EmailCampaignRow>;
        Insert: ToRecord<EmailCampaignInsert>;
        Update: ToRecord<EmailCampaignUpdate>;
        Relationships: [{
          foreignKeyName: 'email_campaigns_created_by_fkey';
          columns: ['created_by'];
          referencedRelation: 'users';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'email_campaigns_updated_by_fkey';
          columns: ['updated_by'];
          referencedRelation: 'users';
          referencedColumns: ['id'];
        }];
      };
      email_campaign_recipients: {
        Row: ToRecord<EmailCampaignRecipientRow>;
        Insert: ToRecord<EmailCampaignRecipientInsert>;
        Update: ToRecord<Partial<EmailCampaignRecipientInsert> & {
          status?: EmailRecipientStatusEnum;
          brevo_message_id?: string | null;
          sent_at?: string | null;
          error?: string | null;
        }>;
        Relationships: [{
          foreignKeyName: 'email_campaign_recipients_campaign_id_fkey';
          columns: ['campaign_id'];
          referencedRelation: 'email_campaigns';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'email_campaign_recipients_preorder_id_fkey';
          columns: ['preorder_id'];
          referencedRelation: 'preorders';
          referencedColumns: ['id'];
        }];
      };
      email_campaign_history: {
        Row: ToRecord<EmailCampaignHistoryRow>;
        Insert: ToRecord<EmailCampaignHistoryInsert>;
        Update: ToRecord<Partial<EmailCampaignHistoryInsert>>;
        Relationships: [{
          foreignKeyName: 'email_campaign_history_campaign_id_fkey';
          columns: ['campaign_id'];
          referencedRelation: 'email_campaigns';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'email_campaign_history_changed_by_fkey';
          columns: ['changed_by'];
          referencedRelation: 'users';
          referencedColumns: ['id'];
        }];
      };
      email_send_log: {
        Row: ToRecord<EmailSendLogRow>;
        Insert: ToRecord<EmailSendLogInsert>;
        Update: ToRecord<Partial<EmailSendLogInsert>>;
        Relationships: [{
          foreignKeyName: 'email_send_log_campaign_id_fkey';
          columns: ['campaign_id'];
          referencedRelation: 'email_campaigns';
          referencedColumns: ['id'];
        }];
      };
      email_monthly_usage: {
        Row: ToRecord<EmailMonthlyUsageRow>;
        Insert: ToRecord<Omit<EmailMonthlyUsageRow, 'total_sent'>>;
        Update: ToRecord<Partial<Omit<EmailMonthlyUsageRow, 'total_sent'>>>;
        Relationships: [];
      };
      email_ab_variants: {
        Row: ToRecord<EmailABVariantRow>;
        Insert: ToRecord<EmailABVariantInsert>;
        Update: ToRecord<EmailABVariantUpdate>;
        Relationships: [{
          foreignKeyName: 'email_ab_variants_campaign_id_fkey';
          columns: ['campaign_id'];
          referencedRelation: 'email_campaigns';
          referencedColumns: ['id'];
        }];
      };
      email_unsubscribes: {
        Row: ToRecord<EmailUnsubscribeRow>;
        Insert: ToRecord<EmailUnsubscribeInsert>;
        Update: ToRecord<Partial<EmailUnsubscribeInsert>>;
        Relationships: [{
          foreignKeyName: 'email_unsubscribes_campaign_id_fkey';
          columns: ['campaign_id'];
          referencedRelation: 'email_campaigns';
          referencedColumns: ['id'];
        }];
      };
      feedback_forms: {
        Row: ToRecord<FeedbackFormRow>;
        Insert: ToRecord<FeedbackFormInsert>;
        Update: ToRecord<FeedbackFormUpdate>;
        Relationships: [{
          foreignKeyName: 'feedback_forms_campaign_id_fkey';
          columns: ['campaign_id'];
          referencedRelation: 'email_campaigns';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'feedback_forms_delivery_cycle_id_fkey';
          columns: ['delivery_cycle_id'];
          referencedRelation: 'delivery_cycles';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'feedback_forms_created_by_fkey';
          columns: ['created_by'];
          referencedRelation: 'users';
          referencedColumns: ['id'];
        }];
      };
      feedback_responses: {
        Row: ToRecord<FeedbackResponseRow>;
        Insert: ToRecord<FeedbackResponseInsert>;
        Update: ToRecord<Partial<FeedbackResponseInsert>>;
        Relationships: [{
          foreignKeyName: 'feedback_responses_form_id_fkey';
          columns: ['form_id'];
          referencedRelation: 'feedback_forms';
          referencedColumns: ['id'];
        }];
      };
      feedback_form_history: {
        Row: ToRecord<FeedbackFormHistoryRow>;
        Insert: ToRecord<FeedbackFormHistoryInsert>;
        Update: ToRecord<Partial<FeedbackFormHistoryInsert>>;
        Relationships: [{
          foreignKeyName: 'feedback_form_history_form_id_fkey';
          columns: ['form_id'];
          referencedRelation: 'feedback_forms';
          referencedColumns: ['id'];
        }, {
          foreignKeyName: 'feedback_form_history_changed_by_fkey';
          columns: ['changed_by'];
          referencedRelation: 'users';
          referencedColumns: ['id'];
        }];
      };
      delivery_pricing: {
        Row: {
          id: string;
          delivery_method: string;
          price_eur: number;
          label_bg: string;
          is_active: boolean;
          updated_at: string;
        };
        Insert: {
          id?: string;
          delivery_method: string;
          price_eur: number;
          label_bg: string;
          is_active?: boolean;
          updated_at?: string;
        };
        Update: {
          delivery_method?: string;
          price_eur?: number;
          label_bg?: string;
          is_active?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      calculate_box_prices: {
        Args: { p_promo_code: string | null };
        Returns: BoxPriceInfo[];
      };
      check_rate_limit: {
        Args: { p_key: string; p_max_requests: number; p_window_seconds: number };
        Returns: boolean;
      };
      increment_promo_usage: {
        Args: { p_code: string; p_user_id?: string; p_order_id?: string };
        Returns: undefined;
      };
      decrement_promo_usage: {
        Args: { p_code: string; p_user_id?: string | null; p_order_id?: string | null };
        Returns: undefined;
      };
      check_user_promo_usage: {
        Args: { p_code: string; p_user_id: string };
        Returns: number;
      };
      increment_email_usage: {
        Args: { p_type: string; p_count?: number };
        Returns: { current_total: number; current_limit: number; is_over_limit: boolean }[];
      };
      record_inventory_movement: {
        Args: {
          p_variant_id: string;
          p_delta: number;
          p_reason: InventoryMovementReason;
          p_note: string | null;
          p_order_id: string | null;
          p_actor: string | null;
        };
        Returns: InventoryMovementRow;
      };
      inventory_variant_availability: {
        Args: { p_exclude_token?: string | null };
        Returns: InventoryVariantAvailabilityRow[];
      };
      inventory_category_holdback: {
        /** p_exclude_order_id leaves that order's own hold-back out */
        Args: { p_exclude_order_id?: string | null };
        Returns: InventoryCategoryHoldbackRow[];
      };
      inventory_staff_pick_free: {
        /** Without sizes the storefront counts every size; create_staff_pick_order passes both */
        Args: { p_product_ids?: string[] | null; p_size_upper?: string | null; p_size_lower?: string | null };
        Returns: InventoryStaffPickFreeRow[];
      };
      inventory_category_availability: {
        /** Available units minus the capacity held back by unassigned staff-pick orders */
        Args: { p_exclude_token?: string | null; p_exclude_order_id?: string | null };
        Returns: InventoryCategoryAvailabilityRow[];
      };
      reserve_inventory: {
        Args: {
          p_token: string;
          p_edition_id: string;
          p_tier: EditionTier;
          p_size_upper: string | null;
          p_size_lower: string | null;
          p_edition_slots: ReservationSlotSnapshot[];
          /** null = the edition has no product limit */
          p_edition_product_ids: string[] | null;
          p_items: { variant_id: string; quantity: number }[];
          /** The edition's updated_at the caller validated against; EDITION_CHANGED when it differs */
          p_expected_edition_updated_at: string;
          p_ttl_minutes?: number;
        };
        /** Raises EDITION_INACTIVE, EDITION_CHANGED, or SOLD_OUT:<variant ids, comma separated> */
        Returns: InventoryReservationRow;
      };
      release_inventory_reservation: {
        Args: { p_token: string; p_edition_id: string };
        /** Whether a reservation was released (only the token's active one for that edition) */
        Returns: boolean;
      };
      create_immediate_order: {
        Args: {
          /** The order as the route built it, plus `tier`; see the function's comment */
          p_order: Record<string, unknown>;
          p_reservation_token: string;
          p_reservation_id: string;
        };
        /** Raises RESERVATION_NOT_FOUND or SOLD_OUT:<variant ids, comma separated> */
        Returns: OrderRow;
      };
      create_staff_pick_order: {
        Args: {
          /** The order as the route built it, plus the edition snapshot; see the function's comment */
          p_order: Record<string, unknown>;
        };
        /** Raises EDITION_INACTIVE, EDITION_CHANGED or CAPACITY:<category ids, comma separated> */
        Returns: OrderRow;
      };
      assign_order_items: {
        Args: {
          p_order_id: string;
          p_items: { variant_id: string; quantity: number }[];
          p_actor: string;
        };
        /** Raises NOT_ASSIGNABLE, INVALID_ITEMS or SOLD_OUT:<variant ids, comma separated> */
        Returns: OrderItemRow[];
      };
      save_edition: {
        Args: {
          p_id: string | null;
          /** Create: every field. Update: only the fields to change. */
          p_fields: Record<string, unknown>;
          /** null keeps the stored slots on update */
          p_slots: Record<string, unknown>[] | null;
          /** null keeps the stored limit list on update */
          p_product_ids: string[] | null;
          /** Raises STALE_EDITION when it differs from the edition's updated_at */
          p_expected_updated_at?: string | null;
        };
        /** The saved edition as JSON (see get_editions_full), read under the edition row lock */
        Returns: unknown;
      };
      set_edition_active: {
        Args: {
          p_id: string;
          p_active: boolean;
          p_expected_updated_at?: string | null;
        };
        /** The edition as JSON (see get_editions_full), read under the edition row lock */
        Returns: unknown;
      };
      set_edition_archived: {
        Args: {
          p_id: string;
          p_archived: boolean;
          p_expected_updated_at?: string | null;
        };
        /** The edition as JSON after archiving or restoring under the edition row lock */
        Returns: unknown;
      };
      get_editions_full: {
        Args: { p_id?: string | null; p_slug?: string | null };
        /** JSON array of editions with `slots`, `product_ids` and `messages`; see lib/data/editions.ts */
        Returns: unknown;
      };
      save_edition_messages: {
        Args: {
          p_edition_id: string;
          /** [{ body, tiers, modes, show_on_page, show_in_checkout, show_in_email }] in display order */
          p_messages: Record<string, unknown>[];
        };
        /** The saved messages (JSON array). Raises EDITION_NOT_FOUND or TOO_MANY_MESSAGES; never changes the edition */
        Returns: unknown;
      };
      get_orders_needing_delivery_action: {
        Args: { delay_days: number };
        Returns: { order_id: string; reminder_count: number; last_sent_at: string | null }[];
      };
      transition_order_status: {
        Args: {
          p_order_id: string;
          p_new_status: OrderStatus;
          p_changed_by: string | null;
          p_notes: string | null;
          p_expected_status: OrderStatus | null;
          p_require_no_shipment: boolean;
        };
        Returns: ToRecord<OrderRow>[];
      };
      apply_order_change: {
        Args: {
          p_order_id: string;
          p_expected_updated_at: string;
          p_updates: Record<string, unknown>;
          p_changes: Record<string, unknown>[];
          p_requires_no_shipment?: boolean;
          p_personalization_token?: string | null;
        };
        Returns: ToRecord<OrderRow>[];
      };
    };
    Enums: {
      box_type: BoxType;
      user_type: UserType;
      staff_role: StaffRole;
      order_status: OrderStatus;
      preorder_conversion_status: PreorderConversionStatus;
      delivery_cycle_status: DeliveryCycleStatus;
      subscription_status: SubscriptionStatus;
      email_campaign_type: EmailCampaignTypeEnum;
      email_campaign_status: EmailCampaignStatusEnum;
      email_recipient_status: EmailRecipientStatusEnum;
      email_log_status: EmailLogStatusEnum;
      target_list_type: TargetListTypeEnum;
    };
    CompositeTypes: Record<string, never>;
  };
}

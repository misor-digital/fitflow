/**
 * Order Formatting
 *
 * Format order data for display. Reuses price formatting from @/lib/catalog/format.
 */

import type { AddressRow, OrderStatus, ShippingAddressSnapshot } from '@/lib/supabase/types';
import { getLabelOrKey, displayLabels, nonEmptyString } from '@/lib/utils/labels';

/** Compose a display name from first + last name parts. */
export function displayName(firstName: string, lastName: string): string {
  return `${firstName} ${lastName}`.trim();
}

// ============================================================================
// Order Status Labels (Bulgarian)
// ============================================================================

/** Bulgarian labels for each order status */
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: 'Изчакваща',
  confirmed: 'Потвърдена',
  processing: 'В обработка',
  shipped: 'Изпратена',
  delivered: 'Доставена',
  cancelled: 'Отказана',
  refunded: 'Възстановена',
};

/** Tailwind text color classes for status badges */
export const ORDER_STATUS_COLORS: Record<OrderStatus, string> = {
  pending: 'text-yellow-600',
  confirmed: 'text-blue-600',
  processing: 'text-indigo-600',
  shipped: 'text-purple-600',
  delivered: 'text-green-600',
  cancelled: 'text-red-600',
  refunded: 'text-gray-600',
};

// ============================================================================
// Status Formatting
// ============================================================================

/**
 * Get the Bulgarian label for an order status
 */
export function formatOrderStatus(status: OrderStatus): string {
  return ORDER_STATUS_LABELS[status];
}

/**
 * Format an order number for display.
 * Currently identity function - exists for future formatting changes.
 */
export function formatOrderNumber(orderNumber: string): string {
  return orderNumber;
}

// ============================================================================
// Address Formatting
// ============================================================================

/**
 * Format a shipping address as a multiline string.
 *
 * Example output:
 *   Иван Иванов
 *   ул. Витоша 1, Вход А, ет. 3, ап. 12
 *   1000 София
 */
export function formatShippingAddress(address: ShippingAddressSnapshot): string {
  // Speedy office / automat delivery
  if ((address.delivery_method === 'speedy_office' || address.delivery_method === 'speedy_automat') && address.speedy_office_name) {
    const lines: string[] = [];
    lines.push(`${address.first_name} ${address.last_name}`.trim());
    const label = address.delivery_method === 'speedy_automat' ? 'Speedy автомат' : 'Speedy офис';
    lines.push(`${label}: ${address.speedy_office_name}`);
    if (address.speedy_office_address) {
      lines.push(address.speedy_office_address);
    }
    if (address.phone) {
      lines.push(`Тел: ${address.phone}`);
    }
    return lines.join('\n');
  }

  // Address delivery (existing logic)
  const lines: string[] = [];

  // Line 1: Full name
  lines.push(`${address.first_name} ${address.last_name}`.trim());

  // Line 2: Street + optional building details
  const streetParts: string[] = [address.street_address];
  if (address.building_entrance) streetParts.push(`Вход ${address.building_entrance}`);
  if (address.floor) streetParts.push(`ет. ${address.floor}`);
  if (address.apartment) streetParts.push(`ап. ${address.apartment}`);
  lines.push(streetParts.join(', '));

  // Line 3: Postal code + city
  lines.push(`${address.postal_code} ${address.city}`);

  return lines.join('\n');
}

/**
 * Format a shipping address as a single line for table rows.
 *
 * Example output:
 *   ул. Витоша 1, 1000 София
 */
export function formatShippingAddressOneLine(address: ShippingAddressSnapshot): string {
  // Speedy office / automat delivery
  if ((address.delivery_method === 'speedy_office' || address.delivery_method === 'speedy_automat') && address.speedy_office_name) {
    const label = address.delivery_method === 'speedy_automat' ? 'Speedy автомат' : 'Speedy офис';
    return `${label}: ${address.speedy_office_name}`;
  }

  // Address delivery (existing logic)
  const parts: string[] = [address.street_address];
  if (address.building_entrance) parts.push(`Вход ${address.building_entrance}`);
  if (address.floor) parts.push(`ет. ${address.floor}`);
  if (address.apartment) parts.push(`ап. ${address.apartment}`);
  parts.push(`${address.postal_code} ${address.city}`);
  return parts.join(', ');
}

// ============================================================================
// Preference Rows (tracking page / account order page)
// ============================================================================

/** Label maps needed to display an order's preferences. */
export interface OrderPreferenceLabels {
  sports: Record<string, string>;
  flavors: Record<string, string>;
  dietary: Record<string, string>;
  colors: Record<string, string>;
  sizes: Record<string, string>;
}

/** Snake_case order fields that describe the customer's preferences. */
export interface OrderPreferenceFields {
  wants_personalization?: boolean | null;
  dietary?: string[] | null;
  dietary_other?: string | null;
  size_upper?: string | null;
  size_lower?: string | null;
  sports?: string[] | null;
  sport_other?: string | null;
  colors?: string[] | null;
  flavors?: string[] | null;
  flavor_other?: string | null;
  additional_notes?: string | null;
}

export interface OrderPreferenceRow {
  label: string;
  value: string;
}

/** Labels of the string entries, with the "other" text in brackets after the "other" entry. */
function joinLabelsWithOther(list: unknown, map: Record<string, string>, other: unknown): string {
  const otherText = nonEmptyString(other);
  return displayLabels(list, map, (id, label) =>
    id === 'other' && otherText && label.trim() ? `${label} (${otherText})` : label,
  ).join(', ');
}

/**
 * Build the ordered label/value rows shown to the customer for an order's preferences.
 * Dietary, sizes and notes are always shown when present; sports, colours and flavours
 * only when `wants_personalization` is true. Empty rows are skipped.
 */
export function buildOrderPreferenceRows(
  order: OrderPreferenceFields,
  labels: OrderPreferenceLabels,
): OrderPreferenceRow[] {
  const rows: OrderPreferenceRow[] = [];
  const add = (label: string, value: string) => {
    if (value) rows.push({ label, value });
  };

  add('Хранителни ограничения', joinLabelsWithOther(order.dietary, labels.dietary, order.dietary_other));

  const sizeUpper = nonEmptyString(order.size_upper);
  const sizeLower = nonEmptyString(order.size_lower);
  add(
    'Размери',
    [
      sizeUpper && `Горна част: ${getLabelOrKey(labels.sizes, sizeUpper)}`,
      sizeLower && `Долна част: ${getLabelOrKey(labels.sizes, sizeLower)}`,
    ].filter(Boolean).join(' / '),
  );

  if (order.wants_personalization === true) {
    add('Спорт', joinLabelsWithOther(order.sports, labels.sports, order.sport_other));
    add('Цветове', displayLabels(order.colors, labels.colors).join(', '));
    add('Вкусове', joinLabelsWithOther(order.flavors, labels.flavors, order.flavor_other));
  }

  add('Бележки към поръчката', nonEmptyString(order.additional_notes));
  return rows;
}

// ============================================================================
// Saved Address Formatting (AddressRow & compatible shapes)
// ============================================================================

type DeliveryMethod = AddressRow['delivery_method'];
type SpeedyPickupMethod = Exclude<DeliveryMethod, 'address'>;

/** Display fields shared by `AddressRow` and `ShippingAddressSnapshot`. */
export interface AddressDisplayFields {
  delivery_method?: DeliveryMethod | null;
  speedy_office_name?: string | null;
  speedy_office_address?: string | null;
  street_address?: string | null;
  city?: string | null;
  postal_code?: string | null;
  building_entrance?: string | null;
  floor?: string | null;
  apartment?: string | null;
}

/** True for delivery methods that use a Speedy pickup point (office or automat). */
export function isSpeedyPickup(method: string | null | undefined): method is SpeedyPickupMethod {
  return method === 'speedy_office' || method === 'speedy_automat';
}

/** Speedy pickup point name, falling back to a generic office/automat label. */
export function speedyPointName(address: AddressDisplayFields): string {
  return address.speedy_office_name || (address.delivery_method === 'speedy_automat' ? 'Speedy автомат' : 'Speedy офис');
}

interface AddressOneLineOptions {
  /** Append entrance/floor/apartment for street addresses. Default: true. */
  includeBuildingDetails?: boolean;
  /** Returned when nothing displayable is available. Default: ''. */
  fallback?: string;
}

/**
 * Format a saved address as a single line.
 *
 * Example output:
 *   ЕЛХОВО - гр. ЕЛХОВО [8700] ул. ТЪРГОВСКА No 69
 *   ул. Витоша 1, София, 1000, вх. А, ет. 3, ап. 12
 */
export function formatAddressOneLine(
  address: AddressDisplayFields | null | undefined,
  { includeBuildingDetails = true, fallback = '' }: AddressOneLineOptions = {},
): string {
  if (!address) return fallback;

  if (isSpeedyPickup(address.delivery_method)) {
    const name = speedyPointName(address);
    return address.speedy_office_address ? `${name} - ${address.speedy_office_address}` : name;
  }

  const parts = [address.street_address, address.city, address.postal_code];
  if (includeBuildingDetails) {
    if (address.building_entrance) parts.push(`вх. ${address.building_entrance}`);
    if (address.floor) parts.push(`ет. ${address.floor}`);
    if (address.apartment) parts.push(`ап. ${address.apartment}`);
  }
  return parts.filter(Boolean).join(', ') || fallback;
}

/**
 * Split a saved address into a primary line (pickup point name or street line)
 * and an optional secondary line (pickup point address), for card layouts.
 */
export function formatAddressDisplay(address: AddressDisplayFields): { primary: string; secondary?: string } {
  if (isSpeedyPickup(address.delivery_method)) {
    return {
      primary: speedyPointName(address),
      secondary: address.speedy_office_address || undefined,
    };
  }
  return { primary: formatAddressOneLine(address) };
}

// ============================================================================
// Timeline Constants (shared by guest tracking page & account detail page)
// ============================================================================

/** All possible statuses in logical order for timeline rendering */
export const STATUS_ORDER: OrderStatus[] = [
  'pending',
  'confirmed',
  'processing',
  'shipped',
  'delivered',
];

/** Background colors for status badges (pill variant) */
export const STATUS_BG_COLORS: Record<OrderStatus, string> = {
  pending: 'bg-yellow-100',
  confirmed: 'bg-blue-100',
  processing: 'bg-indigo-100',
  shipped: 'bg-purple-100',
  delivered: 'bg-green-100',
  cancelled: 'bg-red-100',
  refunded: 'bg-gray-100',
};

// ============================================================================
// Order Type Labels (Bulgarian)
// ============================================================================

/** Bulgarian labels for each order type */
export const ORDER_TYPE_LABELS: Record<string, string> = {
  subscription: 'Абонаментна',
  'onetime-mystery': 'Мистери',
  'onetime-revealed': 'Разкрита',
  direct: 'Директна',
  'immediate-self-pick': 'Специална – по избор',
  'immediate-staff-pick': 'Специална – от нас',
};

/** Tailwind badge classes for each order type */
export const ORDER_TYPE_COLORS: Record<string, string> = {
  subscription: 'bg-blue-100 text-blue-700',
  'onetime-mystery': 'bg-purple-100 text-purple-700',
  'onetime-revealed': 'bg-pink-100 text-pink-700',
  direct: 'bg-orange-100 text-orange-700',
  'immediate-self-pick': 'bg-emerald-100 text-emerald-700',
  'immediate-staff-pick': 'bg-teal-100 text-teal-700',
};

// ============================================================================
// Delivery Method Formatting
// ============================================================================

/**
 * Get the Bulgarian label for a delivery method.
 */
export function formatDeliveryMethodLabel(method: 'address' | 'speedy_office' | 'speedy_automat' | undefined): string {
  switch (method) {
    case 'speedy_office':
      return 'Speedy офис';
    case 'speedy_automat':
      return 'Speedy автомат';
    case 'address':
    default:
      return 'До адрес';
  }
}

/**
 * Compute a display label for a saved address. Uses the user-set label if
 * present, otherwise derives one from the address data (office name or
 * city/street). This ensures the displayed name always reflects the current
 * address content, even when the address is edited.
 */
export function getAddressDisplayLabel(addr: {
  label?: string | null;
  delivery_method: 'address' | 'speedy_office' | 'speedy_automat';
  speedy_office_name?: string | null;
  city?: string | null;
  street_address?: string | null;
}): string {
  if (addr.label) return addr.label;

  if (addr.delivery_method === 'speedy_office' || addr.delivery_method === 'speedy_automat') {
    return addr.speedy_office_name || 'Speedy';
  }

  const parts = [addr.city, addr.street_address].filter(Boolean);
  return parts.join(' - ') || 'Адрес';
}

/**
 * Order changes after checkout: what may be changed, when, and how a change
 * is described to the customer and to staff.
 *
 * NOTE: No 'server-only' import - the labels and rules are shared with the
 * customer editors and the admin review queue.
 */

import type {
  OrderChangeLine,
  OrderChangeType,
  OrderRow,
  OrderStatus,
  ShippingAddressSnapshot,
} from '@/lib/supabase/types';
import { formatPriceEur } from '@/lib/catalog/format';
import {
  buildOrderPreferenceRows,
  formatDeliveryMethodLabel,
  formatShippingAddressOneLine,
  type OrderPreferenceLabels,
} from './format';

// ============================================================================
// Rules
// ============================================================================

/** Statuses in which a customer may still change or cancel an order. */
export const EDITABLE_ORDER_STATUSES: readonly OrderStatus[] = ['pending', 'confirmed'];

export function isOrderEditable(status: OrderStatus): boolean {
  return EDITABLE_ORDER_STATUSES.includes(status);
}

/** A waybill reservation older than this counts as abandoned (see apply_order_change). */
export const SHIPMENT_RESERVATION_MINUTES = 15;

/** True when a waybill exists or is being created for the order. */
export function hasShipmentInProgress(
  order: Pick<OrderRow, 'speedy_waybill_id' | 'speedy_shipment_started_at'>,
  now: Date = new Date(),
): boolean {
  if (order.speedy_waybill_id) return true;
  if (!order.speedy_shipment_started_at) return false;
  const started = new Date(order.speedy_shipment_started_at).getTime();
  return now.getTime() - started < SHIPMENT_RESERVATION_MINUTES * 60_000;
}

/** Maximum length of order notes (matches the order page). */
export const ORDER_NOTES_MAX_LENGTH = 500;

// ============================================================================
// Labels
// ============================================================================

export const ORDER_CHANGE_TYPE_LABELS: Record<OrderChangeType, string> = {
  cancellation: 'Отказ',
  delivery: 'Доставка',
  dietary_sizes: 'Хранителни ограничения и размери',
  personalization: 'Персонализация',
  notes: 'Бележки',
  contact: 'Контакт',
};

/** Order in which change types are listed (cancellations first). */
export const ORDER_CHANGE_TYPE_ORDER: readonly OrderChangeType[] = [
  'cancellation',
  'delivery',
  'contact',
  'dietary_sizes',
  'personalization',
  'notes',
];

/** Badge colours per change type; cancellations stand out in red. */
export const ORDER_CHANGE_TYPE_COLORS: Record<OrderChangeType, string> = {
  cancellation: 'bg-red-100 text-red-700',
  delivery: 'bg-blue-100 text-blue-700',
  contact: 'bg-gray-100 text-gray-700',
  dietary_sizes: 'bg-green-100 text-green-700',
  personalization: 'bg-purple-100 text-purple-700',
  notes: 'bg-amber-100 text-amber-800',
};

/** e.g. "Отказана от гост: Мария Иванова, maria@example.com" */
export function describeChangeAuthor(change: {
  change_type: OrderChangeType;
  author_type: 'guest' | 'customer' | 'staff';
  author_name: string;
  author_email: string;
}): string {
  const verb = change.change_type === 'cancellation' ? 'Отказана' : 'Променена';
  const who = change.author_type === 'guest' ? 'от гост' : change.author_type === 'customer' ? 'от клиента' : 'от служител';
  return `${verb} ${who}: ${change.author_name}, ${change.author_email}`;
}

// ============================================================================
// Diff
// ============================================================================

/** Order fields a customer may change after checkout. */
export interface EditableOrderFields {
  customer_first_name: string;
  customer_last_name: string;
  customer_phone: string | null;
  shipping_address: ShippingAddressSnapshot;
  address_id: string | null;
  delivery_method: OrderRow['delivery_method'];
  delivery_fee_eur: number;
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
}

/** Raw fields that belong to each kind of change. */
export const ORDER_CHANGE_FIELDS: Record<Exclude<OrderChangeType, 'cancellation'>, (keyof EditableOrderFields)[]> = {
  dietary_sizes: ['dietary', 'dietary_other', 'size_upper', 'size_lower'],
  personalization: ['wants_personalization', 'sports', 'sport_other', 'colors', 'flavors', 'flavor_other'],
  notes: ['additional_notes'],
  contact: ['customer_first_name', 'customer_last_name', 'customer_phone'],
  delivery: ['delivery_method', 'shipping_address', 'address_id', 'delivery_fee_eur'],
};

/** One kind of change in a save, ready to record and to show. */
export interface OrderChangeEntry {
  type: OrderChangeType;
  lines: OrderChangeLine[];
  oldValues: Record<string, unknown>;
  newValues: Record<string, unknown>;
}

const EMPTY = '—';

/** Which change type a preference row label belongs to. */
const PREFERENCE_ROW_TYPES: Record<string, OrderChangeType> = {
  'Хранителни ограничения': 'dietary_sizes',
  'Размери': 'dietary_sizes',
  'Спорт': 'personalization',
  'Цветове': 'personalization',
  'Вкусове': 'personalization',
  'Бележки към поръчката': 'notes',
};

function preferenceLines(
  before: EditableOrderFields,
  after: EditableOrderFields,
  labels: OrderPreferenceLabels,
): Map<OrderChangeType, OrderChangeLine[]> {
  // Describe every saved preference, not only those the flag would show.
  const toMap = (order: EditableOrderFields) =>
    new Map(buildOrderPreferenceRows({ ...order, wants_personalization: true }, labels).map((r) => [r.label, r.value]));
  const oldRows = toMap(before);
  const newRows = toMap(after);
  const result = new Map<OrderChangeType, OrderChangeLine[]>();
  for (const label of Object.keys(PREFERENCE_ROW_TYPES)) {
    const oldValue = oldRows.get(label) ?? EMPTY;
    const newValue = newRows.get(label) ?? EMPTY;
    if (oldValue === newValue) continue;
    const type = PREFERENCE_ROW_TYPES[label];
    result.set(type, [...(result.get(type) ?? []), { label, old: oldValue, new: newValue }]);
  }
  return result;
}

function addLine(lines: OrderChangeLine[], label: string, oldValue: string, newValue: string) {
  const o = oldValue.trim() || EMPTY;
  const n = newValue.trim() || EMPTY;
  if (o !== n) lines.push({ label, old: o, new: n });
}

function contactLines(before: EditableOrderFields, after: EditableOrderFields): OrderChangeLine[] {
  const lines: OrderChangeLine[] = [];
  addLine(
    lines,
    'Име',
    `${before.customer_first_name} ${before.customer_last_name}`,
    `${after.customer_first_name} ${after.customer_last_name}`,
  );
  addLine(lines, 'Телефон', before.customer_phone ?? '', after.customer_phone ?? '');
  return lines;
}

function deliveryLines(before: EditableOrderFields, after: EditableOrderFields): OrderChangeLine[] {
  const lines: OrderChangeLine[] = [];
  const b = before.shipping_address;
  const a = after.shipping_address;
  addLine(lines, 'Начин на доставка', formatDeliveryMethodLabel(before.delivery_method), formatDeliveryMethodLabel(after.delivery_method));
  addLine(lines, 'Получател', `${b.first_name} ${b.last_name}`, `${a.first_name} ${a.last_name}`);
  addLine(lines, 'Телефон на получателя', b.phone ?? '', a.phone ?? '');
  addLine(
    lines,
    'Адрес',
    formatShippingAddressOneLine({ ...b, delivery_method: before.delivery_method }),
    formatShippingAddressOneLine({ ...a, delivery_method: after.delivery_method }),
  );
  addLine(lines, 'Бележки за куриера', b.delivery_notes ?? '', a.delivery_notes ?? '');
  addLine(lines, 'Цена на доставката', formatPriceEur(Number(before.delivery_fee_eur)), formatPriceEur(Number(after.delivery_fee_eur)));
  return lines;
}

function pick(order: EditableOrderFields, keys: (keyof EditableOrderFields)[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((k) => [k, order[k] ?? null]));
}

/**
 * Compare an order before and after an edit. Returns one entry per kind of
 * change that has at least one visible difference, in display order.
 */
export function buildOrderChanges(
  before: EditableOrderFields,
  after: EditableOrderFields,
  labels: OrderPreferenceLabels,
): OrderChangeEntry[] {
  const byType = preferenceLines(before, after, labels);
  byType.set('contact', contactLines(before, after));
  byType.set('delivery', deliveryLines(before, after));

  return ORDER_CHANGE_TYPE_ORDER
    .filter((type): type is Exclude<OrderChangeType, 'cancellation'> => type !== 'cancellation')
    .filter((type) => (byType.get(type)?.length ?? 0) > 0)
    .map((type) => ({
      type,
      lines: byType.get(type)!,
      oldValues: pick(before, ORDER_CHANGE_FIELDS[type]),
      newValues: pick(after, ORDER_CHANGE_FIELDS[type]),
    }));
}

/** The fields of an order row that a customer edit may change. */
export function toEditableOrderFields(order: OrderRow): EditableOrderFields {
  return {
    customer_first_name: order.customer_first_name,
    customer_last_name: order.customer_last_name,
    customer_phone: order.customer_phone,
    shipping_address: order.shipping_address,
    address_id: order.address_id,
    delivery_method: order.delivery_method ?? 'address',
    delivery_fee_eur: Number(order.delivery_fee_eur ?? 0),
    wants_personalization: order.wants_personalization,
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
  };
}

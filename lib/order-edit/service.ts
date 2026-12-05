/**
 * Shared handling of changes to an order after checkout.
 *
 * Every edit path (thank-you popup, account order page, guest tracking page)
 * goes through `saveOrderEdit`: validate, diff, save and record in one
 * transaction (only while the order is still editable and unchanged), carry
 * eligible changes over to the subscription, and send one email.
 */

import 'server-only';

import { supabaseAdmin } from '@/lib/supabase/admin';
import { getAddressById, getSubscriptionById } from '@/lib/data';
import { updateSubscriptionAddress, updateSubscriptionPreferences } from '@/lib/data/subscriptions';
import { applyOrderChange, clearChangesSubscriptionMark } from '@/lib/data/order-changes';
import { revalidateDataTag, TAG_ORDERS, TAG_SUBSCRIPTIONS } from '@/lib/data/cache-tags';
import { getDeliveryFee } from '@/lib/delivery/pricing';
import { resolveEmailLabelsSafe } from '@/lib/email/labels';
import { validatePreferenceUpdate, type SubscriptionPreferencesUpdate } from '@/lib/subscription';
import { isPremiumBox, isValidPhone, type BoxTypeId } from '@/lib/catalog';
import {
  buildOrderChanges,
  deriveWantsPersonalizationSnake,
  hasShipmentInProgress,
  isOrderEditable,
  isSpeedyPickup,
  ORDER_CHANGE_FIELDS,
  ORDER_NOTES_MAX_LENGTH,
  toEditableOrderFields,
  type EditableOrderFields,
  type OrderChangeEntry,
} from '@/lib/order';
import {
  sanitizeAddressBody,
  validateAddressDomain,
  validateFieldLengths,
  validatePhone,
} from '@/lib/order/address-write';
import type {
  AddressRow,
  OrderChangeAuthorType,
  OrderRow,
  ShippingAddressSnapshot,
  SubscriptionRow,
} from '@/lib/supabase/types';
import { orderTotalLabel, sendOrderUpdatedEmail } from './notifications';

// ============================================================================
// Authors
// ============================================================================

export interface ChangeAuthor {
  type: OrderChangeAuthorType;
  userId: string | null;
  name: string;
  email: string;
}

/** The customer (or guest) as recorded on the order at the time of the change. */
export function orderCustomerAuthor(order: OrderRow, type: 'guest' | 'customer'): ChangeAuthor {
  return {
    type,
    userId: type === 'customer' ? order.user_id : null,
    name: `${order.customer_first_name} ${order.customer_last_name}`.trim(),
    email: order.customer_email,
  };
}

/** A staff member, from their own profile. */
export function staffAuthor(session: {
  userId: string;
  email: string;
  profile: { first_name: string; last_name: string };
}): ChangeAuthor {
  return {
    type: 'staff',
    userId: session.userId,
    name: `${session.profile.first_name} ${session.profile.last_name}`.trim(),
    email: session.email,
  };
}

// ============================================================================
// Errors
// ============================================================================

export type EditErrorCode =
  | 'invalid'
  | 'no_changes'
  | 'not_editable'
  | 'shipment'
  | 'conflict'
  | 'not_found';

export interface EditFailure {
  ok: false;
  status: number;
  code: EditErrorCode;
  error: string;
  errors?: string[];
}

export const EDIT_ERRORS: Record<Exclude<EditErrorCode, 'invalid'>, { status: number; error: string }> = {
  no_changes: { status: 400, error: 'Няма промени за запазване.' },
  not_editable: {
    status: 409,
    error: 'Поръчката вече се обработва или е отказана и не може да се променя.',
  },
  shipment: {
    status: 409,
    error: 'За поръчката вече се подготвя товарителница, затова доставката не може да се променя.',
  },
  conflict: {
    status: 409,
    error: 'Поръчката беше променена междувременно. Презареди страницата и опитай отново.',
  },
  not_found: { status: 404, error: 'Поръчката не е намерена.' },
};

export function editFailure(code: Exclude<EditErrorCode, 'invalid'>): EditFailure {
  return { ok: false, code, ...EDIT_ERRORS[code] };
}

function invalid(errors: string[]): EditFailure {
  return { ok: false, status: 400, code: 'invalid', error: errors[0], errors };
}

// ============================================================================
// Reading input for each section
// ============================================================================

export type EditSection = 'preferences' | 'contact' | 'delivery';

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const list = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length > 0 ? v.filter((x): x is string => typeof x === 'string') : null;

/** Revealed boxes have fixed contents: no preferences or notes. */
export function canEditPreferences(order: Pick<OrderRow, 'order_type'>): boolean {
  return order.order_type !== 'onetime-revealed';
}

function readPreferences(input: Record<string, unknown>, order: OrderRow): EditableOrderFields | EditFailure {
  if (!canEditPreferences(order)) {
    return invalid(['Съдържанието на тази кутия е фиксирано и предпочитанията не могат да се променят.']);
  }
  const premium = isPremiumBox(order.box_type as BoxTypeId);
  const prefs = {
    sports: list(input.sports),
    sport_other: str(input.sport_other),
    colors: premium ? list(input.colors) : null,
    flavors: list(input.flavors),
    flavor_other: str(input.flavor_other),
    dietary: list(input.dietary),
    dietary_other: str(input.dietary_other),
    size_upper: premium ? str(input.size_upper) : null,
    size_lower: premium ? str(input.size_lower) : null,
  };
  // "Other" text only counts while "other" is ticked.
  if (!prefs.sports?.includes('other')) prefs.sport_other = null;
  if (!prefs.flavors?.includes('other')) prefs.flavor_other = null;
  if (!prefs.dietary?.includes('other')) prefs.dietary_other = null;

  const wants = deriveWantsPersonalizationSnake(prefs);
  const validation = validatePreferenceUpdate({ wants_personalization: wants, ...prefs }, order.box_type);
  if (!validation.valid) return invalid(validation.errors);

  const base = toEditableOrderFields(order);
  const notesGiven = 'additional_notes' in input;
  const notes = notesGiven ? str(input.additional_notes) : base.additional_notes;
  if (notes && notes.length > ORDER_NOTES_MAX_LENGTH) {
    return invalid([`Бележките могат да бъдат до ${ORDER_NOTES_MAX_LENGTH} символа.`]);
  }

  return { ...base, ...prefs, wants_personalization: wants, additional_notes: notes };
}

function readContact(input: Record<string, unknown>, order: OrderRow): EditableOrderFields | EditFailure {
  const firstName = str(input.firstName);
  const lastName = str(input.lastName);
  const phone = str(input.phone);
  const errors: string[] = [];
  if (!firstName) errors.push('Името е задължително.');
  if (!lastName) errors.push('Фамилията е задължителна.');
  if ((firstName?.length ?? 0) > 100 || (lastName?.length ?? 0) > 100) {
    errors.push('Името и фамилията могат да бъдат до 100 символа.');
  }
  if (!phone) errors.push('Телефонът е задължителен.');
  else if (!isValidPhone(phone)) errors.push('Въведи валиден телефонен номер.');
  if (errors.length > 0) return invalid(errors);

  return {
    ...toEditableOrderFields(order),
    customer_first_name: firstName!,
    customer_last_name: lastName!,
    customer_phone: phone!,
  };
}

function snapshotFromAddress(address: AddressRow, deliveryNotes: string | null): ShippingAddressSnapshot {
  return {
    first_name: address.first_name,
    last_name: address.last_name,
    phone: address.phone,
    city: address.city ?? '',
    postal_code: address.postal_code ?? '',
    street_address: address.street_address ?? '',
    building_entrance: address.building_entrance,
    floor: address.floor,
    apartment: address.apartment,
    delivery_notes: deliveryNotes,
    delivery_method: address.delivery_method,
    speedy_office_id: address.speedy_office_id ?? undefined,
    speedy_office_name: address.speedy_office_name ?? undefined,
    speedy_office_address: address.speedy_office_address ?? undefined,
  };
}

async function readDelivery(
  input: Record<string, unknown>,
  order: OrderRow,
  userId: string | null,
): Promise<EditableOrderFields | EditFailure> {
  let snapshot: ShippingAddressSnapshot;
  let addressId: string | null;

  if (userId) {
    // Logged in: a saved address (new ones are added through /api/address first).
    const id = str(input.addressId);
    const address = id ? await getAddressById(id, userId) : null;
    if (!address) return invalid(['Избери адрес за доставка.']);
    const notesGiven = 'deliveryNotes' in input;
    const notes = notesGiven ? str(input.deliveryNotes) : address.delivery_notes;
    if (notes && notes.length > 500) return invalid(['Бележките за куриера могат да бъдат до 500 символа.']);
    snapshot = snapshotFromAddress(address, notes);
    addressId = address.id;
  } else {
    // Guest: same validation as saved addresses, only the order's snapshot changes.
    const sanitized = sanitizeAddressBody(input);
    const errors = [
      ...validateFieldLengths(sanitized),
      ...validatePhone(sanitized.phone),
      ...validateAddressDomain(sanitized).errors,
    ];
    if (errors.length > 0) return invalid(errors.map((e) => e.message));
    const pickup = isSpeedyPickup(sanitized.deliveryMethod);
    snapshot = {
      first_name: sanitized.firstName!,
      last_name: sanitized.lastName!,
      phone: sanitized.phone ?? null,
      city: pickup ? '' : sanitized.city!,
      postal_code: pickup ? '' : sanitized.postalCode!,
      street_address: pickup ? '' : sanitized.streetAddress!,
      building_entrance: pickup ? null : sanitized.buildingEntrance || null,
      floor: pickup ? null : sanitized.floor || null,
      apartment: pickup ? null : sanitized.apartment || null,
      delivery_notes: sanitized.deliveryNotes || null,
      delivery_method: sanitized.deliveryMethod,
      ...(pickup
        ? {
            speedy_office_id: sanitized.speedyOfficeId!,
            speedy_office_name: sanitized.speedyOfficeName!,
            speedy_office_address: sanitized.speedyOfficeAddress || '',
          }
        : {}),
    };
    addressId = null;
  }

  const method = snapshot.delivery_method ?? 'address';
  const base = toEditableOrderFields(order);
  // The fee is recalculated only when the method changes.
  const fee = method === base.delivery_method ? base.delivery_fee_eur : await getDeliveryFee(method);

  return {
    ...base,
    shipping_address: snapshot,
    address_id: addressId,
    delivery_method: method,
    delivery_fee_eur: fee,
  };
}

/** Build the order's values after the requested edit, validating the input. */
export async function readEditInput(
  section: EditSection,
  input: Record<string, unknown>,
  order: OrderRow,
  userId: string | null,
): Promise<EditableOrderFields | EditFailure> {
  switch (section) {
    case 'preferences':
      return readPreferences(input, order);
    case 'contact':
      return readContact(input, order);
    case 'delivery':
      return readDelivery(input, order, userId);
  }
}

export function isEditFailure(value: unknown): value is EditFailure {
  return typeof value === 'object' && value !== null && (value as EditFailure).ok === false;
}

// ============================================================================
// Subscription carry-over
// ============================================================================

/** Change types that may also be saved to the order's subscription. */
const CARRY_OVER_TYPES = new Set(['dietary_sizes', 'personalization', 'delivery']);

/** The order's subscription when changes may carry over to it (active or paused, same owner). */
export async function getCarryOverSubscription(
  order: OrderRow,
  userId: string | null,
): Promise<SubscriptionRow | null> {
  if (!order.subscription_id || !userId || order.user_id !== userId) return null;
  const sub = await getSubscriptionById(order.subscription_id, userId);
  if (!sub || (sub.status !== 'active' && sub.status !== 'paused')) return null;
  return sub;
}

export function canCarryOver(changes: OrderChangeEntry[]): boolean {
  return changes.some((c) => CARRY_OVER_TYPES.has(c.type));
}

function subscriptionPreferences(after: EditableOrderFields): SubscriptionPreferencesUpdate {
  return {
    wants_personalization: after.wants_personalization,
    sports: after.sports,
    sport_other: after.sport_other,
    colors: after.colors,
    flavors: after.flavors,
    flavor_other: after.flavor_other,
    dietary: after.dietary,
    dietary_other: after.dietary_other,
    size_upper: after.size_upper,
    size_lower: after.size_lower,
  };
}

// ============================================================================
// Save
// ============================================================================

export interface SaveOrderEditParams {
  /** The order as read at the start of the request. */
  order: OrderRow;
  after: EditableOrderFields;
  author: ChangeAuthor;
  /** Also save eligible changes to this subscription. */
  subscription?: SubscriptionRow | null;
  /** Thank-you popup: the token must still match; it is cleared with the save. */
  personalizationToken?: string | null;
  /** Compute and validate only. */
  dryRun?: boolean;
}

export interface SaveOrderEditSuccess {
  ok: true;
  saved: boolean;
  order: OrderRow;
  changes: OrderChangeEntry[];
  totalBefore: string;
  totalAfter: string;
  /** null when nothing was meant to carry over. */
  subscriptionUpdated: boolean | null;
}

/** Fresh read, bypassing the per-request cache of getOrderById. */
async function readOrder(orderId: string): Promise<OrderRow | null> {
  const { data } = await supabaseAdmin.from('orders').select('*').eq('id', orderId).maybeSingle();
  return (data as OrderRow | null) ?? null;
}

/** Explain why apply_order_change refused the write. */
async function explainRefusal(orderId: string, deliveryChanged: boolean, token?: string | null): Promise<EditFailure> {
  const current = await readOrder(orderId);
  if (!current) return editFailure('not_found');
  if (!isOrderEditable(current.status)) return editFailure('not_editable');
  if (deliveryChanged && hasShipmentInProgress(current)) return editFailure('shipment');
  if (token && current.personalization_token !== token) return editFailure('not_found');
  return editFailure('conflict');
}

export async function saveOrderEdit(params: SaveOrderEditParams): Promise<SaveOrderEditSuccess | EditFailure> {
  const { order, after, author, personalizationToken } = params;

  if (!isOrderEditable(order.status)) return editFailure('not_editable');

  const labels = await resolveEmailLabelsSafe();
  const changes = buildOrderChanges(toEditableOrderFields(order), after, labels);
  const deliveryChanged = changes.some((c) => c.type === 'delivery');

  if (deliveryChanged && hasShipmentInProgress(order)) return editFailure('shipment');
  // The thank-you popup may save without changes: it still uses up the token.
  if (changes.length === 0 && !personalizationToken) return editFailure('no_changes');

  const subscription = params.subscription && canCarryOver(changes) ? params.subscription : null;
  const carried = subscription ? changes.filter((c) => CARRY_OVER_TYPES.has(c.type)) : [];
  const carriesPreferences = carried.some((c) => c.type !== 'delivery');
  const carriesAddress = carried.some((c) => c.type === 'delivery');

  if (subscription && carriesPreferences) {
    const validation = validatePreferenceUpdate(subscriptionPreferences(after), subscription.box_type);
    if (!validation.valid) return invalid(validation.errors);
  }
  if (subscription && carriesAddress && !after.address_id) {
    return invalid(['За абонамента избери запазен адрес.']);
  }

  const totalBefore = orderTotalLabel(order);
  const totalAfter = orderTotalLabel({ final_price_eur: order.final_price_eur, delivery_fee_eur: after.delivery_fee_eur });

  if (params.dryRun) {
    return {
      ok: true, saved: false, order, changes, totalBefore, totalAfter,
      subscriptionUpdated: subscription ? false : null,
    };
  }

  const updates: Record<string, unknown> = {};
  for (const change of changes) {
    if (change.type === 'cancellation') continue;
    for (const key of ORDER_CHANGE_FIELDS[change.type]) updates[key] = after[key];
  }
  if (personalizationToken) {
    updates.personalization_token = null;
    updates.personalization_token_expires_at = null;
  }

  const startedAt = new Date(Date.now() - 1000).toISOString();
  const saved = await applyOrderChange({
    orderId: order.id,
    expectedUpdatedAt: order.updated_at,
    updates,
    changes: changes.map((c) => ({
      change_type: c.type,
      lines: c.lines,
      old_values: c.oldValues,
      new_values: c.newValues,
      author_type: author.type,
      author_user_id: author.userId,
      author_name: author.name,
      author_email: author.email,
      applied_to_subscription_id: subscription && CARRY_OVER_TYPES.has(c.type) ? subscription.id : null,
    })),
    requiresNoShipment: deliveryChanged,
    personalizationToken,
  });

  if (!saved) return explainRefusal(order.id, deliveryChanged, personalizationToken);

  let subscriptionUpdated: boolean | null = null;
  if (subscription && author.userId) {
    try {
      if (carriesPreferences) {
        await updateSubscriptionPreferences(subscription.id, author.userId, subscriptionPreferences(after));
      }
      if (carriesAddress) {
        await updateSubscriptionAddress(subscription.id, author.userId, after.address_id!);
      }
      subscriptionUpdated = true;
    } catch (err) {
      console.error('Order saved, but the subscription could not be updated:', err);
      subscriptionUpdated = false;
      await clearChangesSubscriptionMark(order.id, subscription.id, startedAt);
    }
  }

  revalidateDataTag(TAG_ORDERS, ...(subscriptionUpdated ? [TAG_SUBSCRIPTIONS] : []));

  if (changes.length > 0) {
    await sendOrderUpdatedEmail({
      order: saved,
      lines: changes.flatMap((c) => c.lines),
      totalBefore,
      totalAfter: orderTotalLabel(saved),
      subscriptionNumber: subscriptionUpdated ? subscription!.subscription_number : null,
    });
  }

  return { ok: true, saved: true, order: saved, changes, totalBefore, totalAfter: orderTotalLabel(saved), subscriptionUpdated };
}

/**
 * Server-side check of a "Избери сам" selection against an edition: the box
 * structure (slots), the sizes and the products. The browser is never trusted;
 * the reservation function only guarantees stock, this guarantees the box.
 */

import 'server-only';
import type { EditionTier, ReservationSlotSnapshot } from '@/lib/supabase/types';
import type { Edition } from '@/lib/data/editions';
import { getOptions } from '@/lib/data/catalog';
import { fillableTiers, getSelectionVariants, tierSlots } from '@/lib/data/edition-storefront';
import { MAX_SELF_PICK_BOX_ITEMS } from '@/lib/editions/tiers';

export const UNAVAILABLE_MESSAGE = 'Тази кутия в момента не е достъпна.';
export const SIZES_MESSAGE = 'Избери размер за горна и долна част.';
export const PRODUCTS_UNAVAILABLE_MESSAGE = 'Някои от избраните продукти не са достъпни.';
export const WRONG_SIZE_MESSAGE = 'Избраното облекло не е в твоя размер.';
export const INCOMPLETE_BOX_MESSAGE = 'Попълни всички места в кутията.';
export const INVALID_REQUEST_MESSAGE = 'Невалиден формат на заявката.';

/** More than this in one request is never a real box. */
export const MAX_SELECTION_ITEMS = MAX_SELF_PICK_BOX_ITEMS;
const MAX_ITEM_QUANTITY = 1000;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

export interface SelectionInputItem {
  variantId: string;
  quantity: number;
}

/** A normalized item with the names the customer sees. */
export interface ValidatedSelectionItem {
  variantId: string;
  quantity: number;
  productName: string;
  variantLabel: string;
  size: string | null;
  categoryName: string;
}

export type SelectionResult =
  | {
      ok: true;
      tier: EditionTier;
      /** null when the tier needs no sizes */
      sizeUpper: string | null;
      sizeLower: string | null;
      /** Duplicates merged, in the order given */
      items: ValidatedSelectionItem[];
      /** Snapshot of the tier's slots, to store with the reservation */
      slots: ReservationSlotSnapshot[];
      /** Snapshot of the edition's product limit; null = no limit */
      productIds: string[] | null;
    }
  | { ok: false; errors: string[] };

function fail(...errors: string[]): SelectionResult {
  return { ok: false, errors };
}

export type StaffPickRequestResult =
  | {
      ok: true;
      tier: EditionTier;
      /** null when the tier needs no sizes */
      sizeUpper: string | null;
      sizeLower: string | null;
      /** Snapshot of the tier's slots, to store with the order */
      slots: ReservationSlotSnapshot[];
      /** Snapshot of the edition's product limit; null = no limit */
      productIds: string[] | null;
    }
  | { ok: false; error: string };

/**
 * Check a "Остави избора на нас" request: the edition is active and offers
 * staff_pick and the tier (every slot category active), and a tier with a sized
 * category comes with a valid top and bottom size (otherwise sizes are ignored).
 * Whether the stock can fill the box is decided by the database when the order is made.
 */
export async function validateStaffPickRequest(params: {
  edition: Edition;
  tier: EditionTier;
  sizeUpper?: string | null;
  sizeLower?: string | null;
}): Promise<StaffPickRequestResult> {
  const { edition, tier } = params;

  if (
    !edition.is_active ||
    !edition.modes.includes('staff_pick') ||
    !fillableTiers(edition).includes(tier)
  ) {
    return { ok: false, error: UNAVAILABLE_MESSAGE };
  }

  const slots = tierSlots(edition, tier);
  const needsSizes = slots.some((s) => s.is_sized);

  let sizeUpper: string | null = null;
  let sizeLower: string | null = null;
  if (needsSizes) {
    const sizeIds = new Set((await getOptions('sizes')).map((s) => s.id));
    if (
      typeof params.sizeUpper !== 'string' ||
      typeof params.sizeLower !== 'string' ||
      !sizeIds.has(params.sizeUpper) ||
      !sizeIds.has(params.sizeLower)
    ) {
      return { ok: false, error: SIZES_MESSAGE };
    }
    sizeUpper = params.sizeUpper;
    sizeLower = params.sizeLower;
  }

  return {
    ok: true,
    tier,
    sizeUpper,
    sizeLower,
    slots: slots.map((s) => ({
      category_id: s.category_id,
      category_name: s.category_name,
      quantity: s.quantity,
      is_sized: s.is_sized,
    })),
    productIds: edition.product_ids.length > 0 ? [...edition.product_ids] : null,
  };
}

/**
 * Check a self-pick selection. Rules:
 * - the edition is active, offers self_pick and the tier, and the tier can be
 *   filled (every slot category active);
 * - a tier with a sized category needs a valid top and bottom size; otherwise
 *   sizes are ignored;
 * - every item is an active variant of an active product in one of the tier's
 *   slot categories (and on the edition's product list, when it has one);
 * - garments are in the customer's size for their part (top / bottom);
 * - per slot category the quantities add up to the slot count exactly.
 */
export async function validateSelfPickSelection(params: {
  edition: Edition;
  tier: EditionTier;
  sizeUpper?: string | null;
  sizeLower?: string | null;
  items: SelectionInputItem[];
}): Promise<SelectionResult> {
  const { edition, tier } = params;

  if (
    !edition.is_active ||
    !edition.modes.includes('self_pick') ||
    !fillableTiers(edition).includes(tier)
  ) {
    return fail(UNAVAILABLE_MESSAGE);
  }

  const slots = tierSlots(edition, tier);
  const needsSizes = slots.some((s) => s.is_sized);

  let sizeUpper: string | null = null;
  let sizeLower: string | null = null;
  if (needsSizes) {
    const sizeIds = new Set((await getOptions('sizes')).map((s) => s.id));
    if (
      typeof params.sizeUpper !== 'string' ||
      typeof params.sizeLower !== 'string' ||
      !sizeIds.has(params.sizeUpper) ||
      !sizeIds.has(params.sizeLower)
    ) {
      return fail(SIZES_MESSAGE);
    }
    sizeUpper = params.sizeUpper;
    sizeLower = params.sizeLower;
  }

  // Quantities must be positive integers; the same variant given twice is merged
  const merged = new Map<string, number>();
  for (const item of params.items) {
    if (
      !isUuid(item.variantId) ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > MAX_ITEM_QUANTITY
    ) {
      return fail(INVALID_REQUEST_MESSAGE);
    }
    const key = item.variantId.toLowerCase();
    merged.set(key, (merged.get(key) ?? 0) + item.quantity);
  }
  if (merged.size === 0) return fail(INCOMPLETE_BOX_MESSAGE);

  const variants = await getSelectionVariants([...merged.keys()]);
  const slotByCategory = new Map(slots.map((s) => [s.category_id, s]));
  const limit = edition.product_ids.length > 0 ? new Set(edition.product_ids) : null;

  const errors: string[] = [];
  const items: ValidatedSelectionItem[] = [];
  const perCategory = new Map<string, number>();
  let productsUnavailable = false;
  let wrongSize = false;

  for (const [variantId, quantity] of merged) {
    const variant = variants.get(variantId);
    const slot = variant ? slotByCategory.get(variant.categoryId) : undefined;
    if (
      !variant ||
      !slot ||
      !variant.isActive ||
      !variant.productIsActive ||
      (limit && !limit.has(variant.productId))
    ) {
      productsUnavailable = true;
      continue;
    }

    if (slot.is_sized) {
      const wanted = variant.garmentPart === 'top' ? sizeUpper : variant.garmentPart === 'bottom' ? sizeLower : null;
      if (wanted === null || variant.size !== wanted) {
        wrongSize = true;
        continue;
      }
    }

    perCategory.set(variant.categoryId, (perCategory.get(variant.categoryId) ?? 0) + quantity);
    items.push({
      variantId,
      quantity,
      productName: variant.productName,
      variantLabel: variant.label,
      size: variant.size,
      categoryName: slot.category_name,
    });
  }

  if (productsUnavailable) errors.push(PRODUCTS_UNAVAILABLE_MESSAGE);
  if (wrongSize) errors.push(WRONG_SIZE_MESSAGE);
  if (slots.some((s) => (perCategory.get(s.category_id) ?? 0) !== s.quantity)) {
    errors.push(INCOMPLETE_BOX_MESSAGE);
  }
  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    tier,
    sizeUpper,
    sizeLower,
    items,
    slots: slots.map((s) => ({
      category_id: s.category_id,
      category_name: s.category_name,
      quantity: s.quantity,
      is_sized: s.is_sized,
    })),
    productIds: limit ? [...edition.product_ids] : null,
  };
}

/**
 * Pure helpers of the "Избери сам" wizard on the edition page and of the
 * order steps that show its result. Client-safe: no server imports (the types
 * come from the storefront module, which is only imported as a type).
 */

import type {
  EditionStorefront,
  StorefrontCategory,
  StorefrontProduct,
  StorefrontTier,
  StorefrontVariant,
} from '@/lib/data/edition-storefront';
import type { EditionItemInput } from '@/lib/order/types';

/** The size a garment must have: tops use the top size, bottoms the bottom size. */
export function wantedSize(
  garmentPart: StorefrontProduct['garmentPart'],
  sizeUpper: string,
  sizeLower: string,
): string | null {
  if (garmentPart === 'top') return sizeUpper || null;
  if (garmentPart === 'bottom') return sizeLower || null;
  return null;
}

/** The variants of a product the customer may pick: in a sized category only those in their size. */
export function visibleVariants(
  category: StorefrontCategory,
  product: StorefrontProduct,
  sizeUpper: string,
  sizeLower: string,
): StorefrontVariant[] {
  if (!category.isSized) return product.variants;
  const size = wantedSize(product.garmentPart, sizeUpper, sizeLower);
  if (!size) return [];
  return product.variants.filter((v) => v.size === size);
}

/** The products of a category that have at least one visible variant. */
export function visibleProducts(
  category: StorefrontCategory,
  sizeUpper: string,
  sizeLower: string,
): StorefrontProduct[] {
  return category.products.filter((p) => visibleVariants(category, p, sizeUpper, sizeLower).length > 0);
}

export interface VariantLocation {
  category: StorefrontCategory;
  product: StorefrontProduct;
  variant: StorefrontVariant;
}

/** Every variant of the storefront by id. */
export function indexVariants(storefront: EditionStorefront): Map<string, VariantLocation> {
  const index = new Map<string, VariantLocation>();
  for (const category of storefront.categories) {
    for (const product of category.products) {
      for (const variant of product.variants) index.set(variant.id, { category, product, variant });
    }
  }
  return index;
}

/** The item line the order steps show for a chosen variant. */
export function toEditionItem(location: VariantLocation, quantity: number): EditionItemInput {
  return {
    variantId: location.variant.id,
    quantity,
    productName: location.product.name,
    variantLabel: location.variant.label,
    size: location.variant.size,
    categoryName: location.category.name,
  };
}

/**
 * Keep only what is still valid for the tier and sizes: variants that exist, belong
 * to a slot category of the tier and, for garments, match the size of their part.
 * Quantities are cut so no slot holds more than its count.
 */
export function pruneItems(
  items: EditionItemInput[],
  tier: StorefrontTier | null,
  sizeUpper: string,
  sizeLower: string,
  index: Map<string, VariantLocation>,
): EditionItemInput[] {
  if (!tier) return [];
  const room = new Map(tier.slots.map((s) => [s.categoryId, s.quantity]));
  const result: EditionItemInput[] = [];
  for (const item of items) {
    const location = index.get(item.variantId);
    if (!location) continue;
    const left = room.get(location.category.id);
    if (left === undefined || left <= 0) continue;
    if (location.category.isSized) {
      const size = wantedSize(location.product.garmentPart, sizeUpper, sizeLower);
      if (!size || location.variant.size !== size) continue;
    }
    const quantity = Math.min(item.quantity, left);
    if (quantity < 1) continue;
    room.set(location.category.id, left - quantity);
    result.push(toEditionItem(location, quantity));
  }
  return result;
}

/**
 * What the edition page remembers of the customer's choices while they switch tiers and ways
 * of ordering, so coming back restores them. Never sent to the server and not a reservation:
 * only the draft (tier, sizes, items) is reserved and ordered.
 */
export interface EditionMemory {
  sizeUpper: string;
  sizeLower: string;
  items: EditionItemInput[];
}

export const EMPTY_EDITION_MEMORY: EditionMemory = { sizeUpper: '', sizeLower: '', items: [] };

/** The draft items followed by remembered items of other variants (the draft's quantities win). */
export function mergeItems(draft: EditionItemInput[], remembered: EditionItemInput[]): EditionItemInput[] {
  const inDraft = new Set(draft.map((i) => i.variantId));
  return [...draft, ...remembered.filter((i) => !inDraft.has(i.variantId))];
}

/**
 * The items to remember after a change of the draft: the draft itself, plus remembered items of
 * categories the current tier has no slot for (e.g. the garment while the standard box is chosen).
 * Remembered items of the tier's own categories are replaced by what the draft now holds.
 */
export function rememberItems(
  draft: EditionItemInput[],
  remembered: EditionItemInput[],
  tier: StorefrontTier | null,
  index: Map<string, VariantLocation>,
): EditionItemInput[] {
  const tierCategories = new Set(tier?.slots.map((s) => s.categoryId) ?? []);
  const others = remembered.filter((item) => {
    const location = index.get(item.variantId);
    return location !== undefined && !tierCategories.has(location.category.id);
  });
  return mergeItems(draft, others);
}

/** Remembered items without garments that do not fit the given sizes (and without unknown variants). */
export function keepFittingItems(
  items: EditionItemInput[],
  sizeUpper: string,
  sizeLower: string,
  index: Map<string, VariantLocation>,
): EditionItemInput[] {
  return items.filter((item) => {
    const location = index.get(item.variantId);
    if (!location) return false;
    if (!location.category.isSized) return true;
    const size = wantedSize(location.product.garmentPart, sizeUpper, sizeLower);
    return !!size && location.variant.size === size;
  });
}

/** "1 × Добавки · 1 × Спортен аксесоар": what a tier contains. */
export function formatSlotSummary(tier: StorefrontTier): string {
  return tier.slots.map((s) => `${s.quantity} × ${s.categoryName}`).join(' · ');
}

/** The name of a variant for a customer: "Продукт – вариант (размер)". */
export function formatVariantName(item: {
  productName: string;
  variantLabel: string;
  size: string | null;
}): string {
  const base = [item.productName, item.variantLabel].filter(Boolean).join(' – ');
  return item.size ? `${base} (${item.size})` : base;
}

/** An item line: "Продукт – вариант (размер) ×2"; empty parts and "×1" are left out. */
export function formatItemLine(item: {
  productName: string;
  variantLabel: string;
  size: string | null;
  quantity: number;
}): string {
  const name = formatVariantName(item);
  return item.quantity > 1 ? `${name} ×${item.quantity}` : name;
}

/**
 * Identifies the box a reservation request was made for: slug, tier, sizes and the chosen
 * variants with quantities (in any order). A response is applied only if the stored draft
 * still has the same key, so a late answer can never attach to a changed box.
 */
export function editionDraftKey(draft: {
  editionSlug: string | null;
  editionTier: string | null;
  editionSizeUpper: string;
  editionSizeLower: string;
  editionItems: Array<{ variantId: string; quantity: number }>;
}): string {
  const items = draft.editionItems
    .map((i) => `${i.variantId}:${i.quantity}`)
    .sort()
    .join(',');
  return [draft.editionSlug ?? '', draft.editionTier ?? '', draft.editionSizeUpper, draft.editionSizeLower, items].join('|');
}

/**
 * Whether the stored choice is a complete special box checkout for this edition: "Избери сам"
 * needs its reserved items; "Остави избора на нас" needs only the chosen tier (no items, no
 * reservation). The order type says which way the customer went on from the edition page.
 */
export function editionCheckoutReady(
  state: {
    editionSlug: string | null;
    editionMode: string | null;
    editionTier: string | null;
    editionItems: unknown[];
    orderType: string | null;
    reservationId: string | null;
  },
  slug: string,
): boolean {
  if (state.editionSlug !== slug) return false;
  if (state.orderType === 'immediate-staff-pick') {
    return state.editionMode === 'staff_pick' && !!state.editionTier;
  }
  return state.orderType === 'immediate-self-pick' && state.editionItems.length > 0 && !!state.reservationId;
}

/** sessionStorage key: names of sold-out items to tell the customer about on the edition page. */
export const SOLD_OUT_NOTICE_KEY = 'fitflow-edition-sold-out';

export function soldOutMessage(names: string[]): string {
  return `Някои продукти току-що бяха изчерпани и ги премахнахме от кутията ти: ${names.join(', ')}. Моля, избери други.`;
}

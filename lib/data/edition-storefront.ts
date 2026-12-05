/**
 * Storefront data of special boxes ("Специални кутии") for the public edition
 * page: the edition, its tiers and slots, the products of the slot categories
 * with how many of each variant are still available.
 *
 * Only what a customer may see: no stock quantities, no reservations and
 * nothing about other customers. Availability is computed on read (quantity
 * minus unexpired active reservations); reservations of the caller's own token
 * do not count, so a customer coming back sees their own items as available.
 */

import 'server-only';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type {
  EditionMode,
  EditionTier,
  InventoryCategoryPropertyRow,
  InventoryProductRow,
  InventoryVariantRow,
} from '@/lib/supabase';
import { getEditionBySlug, listEditions, type Edition, type EditionSlot } from '@/lib/data/editions';
import { getOptions } from '@/lib/data/catalog';
import { listCategoryProperties, listInventoryProducts } from '@/lib/data/inventory';
import { EDITION_TIERS, TIER_BOX_TYPE } from '@/lib/editions/tiers';
import { toCustomerMessage, type CustomerMessage } from '@/lib/editions/messages';

// ============================================================================
// Types
// ============================================================================

export interface StorefrontProperty {
  label: string;
  value: string;
}

export interface StorefrontVariant {
  id: string;
  label: string;
  colourHex: string | null;
  size: string | null;
  imageUrl: string | null;
  /** Units a customer can still take (never below 0); 0 is shown as sold out */
  available: number;
  properties: StorefrontProperty[];
}

export interface StorefrontProduct {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  isVegan: boolean;
  garmentPart: 'top' | 'bottom' | null;
  properties: StorefrontProperty[];
  variants: StorefrontVariant[];
}

export interface StorefrontCategory {
  id: string;
  name: string;
  isSized: boolean;
  products: StorefrontProduct[];
}

export interface StorefrontTierSlot {
  categoryId: string;
  categoryName: string;
  isSized: boolean;
  quantity: number;
}

export interface StorefrontTier {
  tier: EditionTier;
  boxType: string;
  /** True when a slot category is sized: the customer gives a top and a bottom size */
  needsSizes: boolean;
  slots: StorefrontTierSlot[];
  /**
   * "Остави избора на нас": every slot category has at least the slot's quantity left once
   * the capacity held back by other staff-pick orders is taken out (sizes are not known yet).
   * Always false when the edition does not offer that mode.
   */
  staffPickAvailable: boolean;
}

export interface EditionStorefront {
  edition: {
    id: string;
    slug: string;
    name: string;
    intro: string | null;
    modes: EditionMode[];
    /** Only the tiers a customer can actually fill */
    tiers: EditionTier[];
    deliveryWorkingDays: number;
    preset: string;
    /** Customer messages ticked for the edition page */
    messages: CustomerMessage[];
  };
  tiers: StorefrontTier[];
  categories: StorefrontCategory[];
  sizes: Array<{ id: string; label: string }>;
}

// ============================================================================
// Helpers
// ============================================================================

const ID_BATCH_SIZE = 100;

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

/**
 * The tiers of an edition that a customer can fill: offered by the edition, with
 * at least one slot, and every slot's category active.
 */
export function fillableTiers(edition: Edition): EditionTier[] {
  return EDITION_TIERS.filter((tier) => {
    if (!edition.tiers.includes(tier)) return false;
    const slots = edition.slots.filter((s) => s.tier === tier);
    return slots.length > 0 && slots.every((s) => s.category_is_active);
  });
}

/** The slots of a tier of an edition. */
export function tierSlots(edition: Edition, tier: EditionTier): EditionSlot[] {
  return edition.slots.filter((s) => s.tier === tier);
}

/**
 * The editions the navigation, the homepage and the list page offer: active and
 * with at least one fillable tier, the same structural rule as the edition page
 * (which otherwise answers 404). Temporarily sold-out stock does not hide an
 * edition: its page still opens. In the order staff set (display order, then name).
 */
export async function listDiscoverableEditions(): Promise<Edition[]> {
  return (await listEditions()).filter((edition) => edition.is_active && fillableTiers(edition).length > 0);
}

/** Display properties from the category's definitions; empty values are left out. */
function buildProperties(
  definitions: InventoryCategoryPropertyRow[],
  appliesTo: 'product' | 'variant',
  values: unknown,
): StorefrontProperty[] {
  if (typeof values !== 'object' || values === null || Array.isArray(values)) return [];
  const record = values as Record<string, unknown>;
  const result: StorefrontProperty[] = [];
  for (const definition of definitions) {
    if (definition.applies_to !== appliesTo) continue;
    const value = record[definition.id];
    if (typeof value === 'string' && value.trim() !== '') {
      result.push({ label: definition.label, value: value.trim() });
    }
  }
  return result;
}

/** Available units per variant id, for the given variants, reservations of `excludeToken` ignored. */
async function readAvailability(
  variantIds: string[],
  excludeToken: string | null,
): Promise<Map<string, number>> {
  const available = new Map<string, number>();
  for (const ids of chunk(variantIds, ID_BATCH_SIZE)) {
    const { data, error } = await supabaseAdmin
      .rpc('inventory_variant_availability', { p_exclude_token: excludeToken })
      .in('variant_id', ids);
    if (error) {
      console.error('Edition storefront: loading availability:', error);
      throw new Error('Failed to load availability.');
    }
    for (const row of data ?? []) available.set(row.variant_id, row.available);
  }
  return available;
}

// ============================================================================
// Storefront
// ============================================================================

/**
 * Units that can fill a staff-pick box per category: the edition's eligible products (every
 * size, as sizes are not known yet) minus the full hold of every unassigned staff-pick order.
 * The same rule create_staff_pick_order applies, so the page and the order agree as far as
 * they can; the customer's own reservation is not excluded (the page releases it first).
 */
async function readStaffPickFree(
  categoryIds: string[],
  productIds: string[],
): Promise<Map<string, number>> {
  const free = new Map<string, number>();
  if (categoryIds.length === 0) return free;
  const { data, error } = await supabaseAdmin.rpc('inventory_staff_pick_free', {
    p_product_ids: productIds.length > 0 ? productIds : null,
    p_size_upper: null,
    p_size_lower: null,
  });
  if (error) {
    console.error('Edition storefront: loading staff-pick capacity:', error);
    throw new Error('Failed to load availability.');
  }
  const wanted = new Set(categoryIds);
  for (const row of data ?? []) {
    if (wanted.has(row.category_id)) free.set(row.category_id, row.free);
  }
  return free;
}

/**
 * Everything the edition page needs, for an active edition; null when the
 * edition is missing, inactive or has no tier a customer can fill.
 */
export async function getEditionStorefront(
  slug: string,
  options: { excludeToken?: string | null } = {},
): Promise<EditionStorefront | null> {
  const edition = await getEditionBySlug(slug);
  if (!edition || !edition.is_active) return null;

  const tiers = fillableTiers(edition);
  if (tiers.length === 0) return null;

  const offersStaffPick = edition.modes.includes('staff_pick');
  const categoryFree = offersStaffPick
    ? await readStaffPickFree([...new Set(edition.slots.map((s) => s.category_id))], edition.product_ids)
    : new Map<string, number>();

  const tierList: StorefrontTier[] = tiers.map((tier) => {
    const slots = tierSlots(edition, tier);
    // A category listed twice in a tier needs the sum
    const needed = new Map<string, number>();
    for (const s of slots) needed.set(s.category_id, (needed.get(s.category_id) ?? 0) + s.quantity);
    return {
      tier,
      boxType: TIER_BOX_TYPE[tier],
      needsSizes: slots.some((s) => s.is_sized),
      staffPickAvailable:
        offersStaffPick && [...needed].every(([categoryId, quantity]) => (categoryFree.get(categoryId) ?? 0) >= quantity),
      slots: slots.map((s) => ({
        categoryId: s.category_id,
        categoryName: s.category_name,
        isSized: s.is_sized,
        quantity: s.quantity,
      })),
    };
  });

  // The slot categories of the offered tiers, in the order they first appear
  const categorySlots = new Map<string, EditionSlot>();
  for (const tier of tierList) {
    for (const slot of tierSlots(edition, tier.tier)) {
      if (!categorySlots.has(slot.category_id)) categorySlots.set(slot.category_id, slot);
    }
  }

  const limit = edition.product_ids.length > 0 ? new Set(edition.product_ids) : null;

  const loaded = await Promise.all(
    [...categorySlots.keys()].map(async (categoryId) => ({
      categoryId,
      products: await listInventoryProducts({ categoryId }),
      definitions: await listCategoryProperties(categoryId),
    })),
  );

  const variantIds = loaded.flatMap(({ products }) =>
    products.filter((p) => !limit || limit.has(p.id)).flatMap((p) => p.variants.map((v) => v.id)),
  );
  const [available, sizeOptions] = await Promise.all([
    readAvailability(variantIds, options.excludeToken ?? null),
    getOptions('sizes'),
  ]);

  const categories: StorefrontCategory[] = loaded.map(({ categoryId, products, definitions }) => {
    const slot = categorySlots.get(categoryId)!;
    return {
      id: categoryId,
      name: slot.category_name,
      isSized: slot.is_sized,
      products: products
        .filter((p) => (!limit || limit.has(p.id)) && p.variants.length > 0)
        .map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          imageUrl: p.image_url,
          isVegan: p.is_vegan,
          garmentPart: p.garment_part,
          properties: buildProperties(definitions, 'product', p.properties),
          variants: p.variants.map((v) => ({
            id: v.id,
            label: v.label,
            colourHex: v.colour_hex,
            size: v.size,
            imageUrl: v.image_url,
            available: available.get(v.id) ?? 0,
            properties: buildProperties(definitions, 'variant', v.properties),
          })),
        })),
    };
  });

  return {
    edition: {
      id: edition.id,
      slug: edition.slug,
      name: edition.name,
      intro: edition.intro,
      modes: edition.modes,
      tiers,
      deliveryWorkingDays: edition.delivery_working_days,
      preset: edition.preset,
      messages: (edition.messages ?? []).filter((m) => m.show_on_page).map(toCustomerMessage),
    },
    tiers: tierList,
    categories,
    sizes: sizeOptions.map((s) => ({ id: s.id, label: s.label })),
  };
}

// ============================================================================
// Variants, for checking a selection
// ============================================================================

/** A variant with the facts of its product needed to check it against an edition. */
export interface SelectionVariant {
  id: string;
  label: string;
  size: string | null;
  isActive: boolean;
  productId: string;
  productName: string;
  productIsActive: boolean;
  garmentPart: 'top' | 'bottom' | null;
  categoryId: string;
}

/** The given variants (those that exist) with their products, by variant id. */
export async function getSelectionVariants(variantIds: string[]): Promise<Map<string, SelectionVariant>> {
  const variants: Pick<InventoryVariantRow, 'id' | 'product_id' | 'label' | 'size' | 'is_active'>[] = [];
  for (const ids of chunk([...new Set(variantIds)], ID_BATCH_SIZE)) {
    const { data, error } = await supabaseAdmin
      .from('inventory_variants')
      .select('id, product_id, label, size, is_active')
      .in('id', ids);
    if (error) {
      console.error('Edition storefront: loading variants:', error);
      throw new Error('Failed to load variants.');
    }
    variants.push(...(data ?? []));
  }

  const products = new Map<
    string,
    Pick<InventoryProductRow, 'id' | 'name' | 'is_active' | 'garment_part' | 'category_id'>
  >();
  for (const ids of chunk([...new Set(variants.map((v) => v.product_id))], ID_BATCH_SIZE)) {
    const { data, error } = await supabaseAdmin
      .from('inventory_products')
      .select('id, name, is_active, garment_part, category_id')
      .in('id', ids);
    if (error) {
      console.error('Edition storefront: loading products:', error);
      throw new Error('Failed to load products.');
    }
    for (const product of data ?? []) products.set(product.id, product);
  }

  const result = new Map<string, SelectionVariant>();
  for (const variant of variants) {
    const product = products.get(variant.product_id);
    if (!product) continue;
    result.set(variant.id, {
      id: variant.id,
      label: variant.label,
      size: variant.size,
      isActive: variant.is_active,
      productId: product.id,
      productName: product.name,
      productIsActive: product.is_active,
      garmentPart: product.garment_part,
      categoryId: product.category_id,
    });
  }
  return result;
}

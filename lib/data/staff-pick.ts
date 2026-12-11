/**
 * Staff side of "Остави избора на нас" orders: what can be put into the box of
 * an order whose items are not assigned yet, and the assignment itself.
 * Server-only wrappers around assign_order_items() and read queries.
 */

import 'server-only';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type { OrderItemRow, OrderRow } from '@/lib/supabase/types';

export type AssignItemsErrorCode = 'NOT_ASSIGNABLE' | 'INVALID_ITEMS' | 'SOLD_OUT';

/**
 * assign_order_items refused the assignment and wrote nothing. SOLD_OUT carries
 * the variants that are not available in the asked quantity.
 */
export class AssignItemsError extends Error {
  readonly code: AssignItemsErrorCode;
  readonly variantIds: string[];

  constructor(code: AssignItemsErrorCode, variantIds: string[] = []) {
    super(code);
    this.name = 'AssignItemsError';
    this.code = code;
    this.variantIds = variantIds;
  }
}

const UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ID_BATCH_SIZE = 100;

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

/**
 * Put items into an unassigned staff-pick order and take their stock, in ONE
 * transaction (item lines with source `staff`, one `assignment` movement per
 * variant with the staff member as actor). Returns the item lines.
 *
 * Throws AssignItemsError (NOT_ASSIGNABLE, INVALID_ITEMS or SOLD_OUT with the
 * variant ids); then nothing was written.
 */
export async function assignOrderItems(
  orderId: string,
  items: Array<{ variantId: string; quantity: number }>,
  actorId: string,
): Promise<OrderItemRow[]> {
  const { data, error } = await supabaseAdmin.rpc('assign_order_items', {
    p_order_id: orderId,
    p_items: items.map((i) => ({ variant_id: i.variantId, quantity: i.quantity })),
    p_actor: actorId,
  });

  if (error) {
    const message = error.message ?? '';
    if (message.includes('NOT_ASSIGNABLE')) throw new AssignItemsError('NOT_ASSIGNABLE');
    if (message.includes('INVALID_ITEMS')) throw new AssignItemsError('INVALID_ITEMS');
    const soldOut = /SOLD_OUT:(.*)$/.exec(message);
    if (soldOut) {
      throw new AssignItemsError(
        'SOLD_OUT',
        (soldOut[1].match(UUID_IN_TEXT) ?? []).map((id) => id.toLowerCase()),
      );
    }
    console.error('Error assigning order items:', error);
    throw new Error('Failed to assign order items.');
  }

  return (data ?? []) as OrderItemRow[];
}

// ============================================================================
// What can be assigned
// ============================================================================

export interface AssignableVariant {
  variantId: string;
  productId: string;
  productName: string;
  variantLabel: string;
  size: string | null;
  garmentPart: 'top' | 'bottom' | null;
  imageUrl: string | null;
  colourHex: string | null;
  /**
   * Units that can be put in this box: what is not reserved by a customer, never
   * more than the category has left once the hold-back of the OTHER staff-pick
   * orders is taken out (this order's own hold-back is not counted).
   */
  available: number;
}

export interface AssignableSlot {
  categoryId: string;
  categoryName: string;
  quantity: number;
  isSized: boolean;
  variants: AssignableVariant[];
}

/**
 * The slots of an order (from its snapshot) and, per slot category, only the
 * variants assign_order_items would accept: active variants of active products
 * on the edition's product list (when it has one) and, for a sized category, only
 * in the customer's size for the garment's part.
 */
export async function getAssignableSlots(
  order: Pick<OrderRow, 'id' | 'edition_slots' | 'edition_product_ids' | 'size_upper' | 'size_lower'>,
): Promise<AssignableSlot[]> {
  const slotSnapshots = order.edition_slots ?? [];
  if (slotSnapshots.length === 0) return [];

  // The same category can appear in two slots: the box needs the sum
  const slotByCategory = new Map<string, { categoryName: string; quantity: number; isSized: boolean }>();
  for (const slot of slotSnapshots) {
    const existing = slotByCategory.get(slot.category_id);
    if (existing) existing.quantity += slot.quantity;
    else {
      slotByCategory.set(slot.category_id, {
        categoryName: slot.category_name,
        quantity: slot.quantity,
        isSized: slot.is_sized,
      });
    }
  }
  const categoryIds = [...slotByCategory.keys()];

  const { data: categories, error: categoriesError } = await supabaseAdmin
    .from('inventory_categories')
    .select('id, is_active, is_sized')
    .in('id', categoryIds);
  if (categoriesError) {
    console.error('Assignable items: loading categories:', categoriesError);
    throw new Error('Failed to load categories.');
  }
  const activeCategories = new Map((categories ?? []).map((c) => [c.id, c]));

  const { data: products, error: productsError } = await supabaseAdmin
    .from('inventory_products')
    .select('id, category_id, name, image_url, garment_part, sort_order')
    .in('category_id', categoryIds)
    .eq('is_active', true)
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true });
  if (productsError) {
    console.error('Assignable items: loading products:', productsError);
    throw new Error('Failed to load products.');
  }

  const limit = order.edition_product_ids && order.edition_product_ids.length > 0
    ? new Set(order.edition_product_ids)
    : null;
  const eligibleProducts = (products ?? []).filter((p) => !limit || limit.has(p.id));
  const productById = new Map(eligibleProducts.map((p) => [p.id, p]));

  const variants: Array<{
    id: string;
    product_id: string;
    label: string;
    size: string | null;
    image_url: string | null;
    colour_hex: string | null;
  }> = [];
  for (const ids of chunk([...productById.keys()], ID_BATCH_SIZE)) {
    const { data, error } = await supabaseAdmin
      .from('inventory_variants')
      .select('id, product_id, label, size, image_url, colour_hex, sort_order')
      .in('product_id', ids)
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('label', { ascending: true });
    if (error) {
      console.error('Assignable items: loading variants:', error);
      throw new Error('Failed to load variants.');
    }
    variants.push(...(data ?? []));
  }

  // Availability: per variant, and per category without this order's own hold-back
  const variantAvailable = new Map<string, number>();
  for (const ids of chunk(variants.map((v) => v.id), ID_BATCH_SIZE)) {
    const { data, error } = await supabaseAdmin
      .rpc('inventory_variant_availability', { p_exclude_token: null })
      .in('variant_id', ids);
    if (error) {
      console.error('Assignable items: loading availability:', error);
      throw new Error('Failed to load availability.');
    }
    for (const row of data ?? []) variantAvailable.set(row.variant_id, row.available);
  }

  const { data: categoryRows, error: categoryAvailabilityError } = await supabaseAdmin.rpc(
    'inventory_category_availability',
    { p_exclude_token: null, p_exclude_order_id: order.id },
  );
  if (categoryAvailabilityError) {
    console.error('Assignable items: loading category availability:', categoryAvailabilityError);
    throw new Error('Failed to load availability.');
  }
  const categoryAvailable = new Map((categoryRows ?? []).map((r) => [r.category_id, r.available]));

  return categoryIds.map((categoryId) => {
    const slot = slotByCategory.get(categoryId)!;
    const category = activeCategories.get(categoryId);
    const left = categoryAvailable.get(categoryId) ?? 0;
    const result: AssignableVariant[] = [];

    if (category?.is_active) {
      for (const variant of variants) {
        const product = productById.get(variant.product_id);
        if (!product || product.category_id !== categoryId) continue;

        if (category.is_sized) {
          const wanted =
            product.garment_part === 'top'
              ? order.size_upper
              : product.garment_part === 'bottom'
                ? order.size_lower
                : null;
          if (!wanted || variant.size !== wanted) continue;
        }

        result.push({
          variantId: variant.id,
          productId: product.id,
          productName: product.name,
          variantLabel: variant.label,
          size: variant.size,
          garmentPart: product.garment_part,
          imageUrl: variant.image_url ?? product.image_url,
          colourHex: variant.colour_hex,
          available: Math.min(variantAvailable.get(variant.id) ?? 0, left),
        });
      }
    }

    return {
      categoryId,
      categoryName: slot.categoryName,
      quantity: slot.quantity,
      isSized: slot.isSized,
      variants: result,
    };
  });
}

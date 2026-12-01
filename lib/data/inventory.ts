/**
 * Inventory data access layer
 * Server-only functions for stock categories, products, variants and the
 * append-only movement ledger.
 *
 * Variant quantity is never written here: it changes only through the
 * `record_inventory_movement` database function (see recordInventoryMovement).
 */

import 'server-only';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type {
  InventoryCategoryRow,
  InventoryCategoryInsert,
  InventoryCategoryUpdate,
  InventoryCategoryPropertyRow,
  InventoryCategoryPropertyInsert,
  InventoryCategoryPropertyUpdate,
  InventoryProductRow,
  InventoryProductInsert,
  InventoryProductUpdate,
  InventoryVariantRow,
  InventoryVariantInsert,
  InventoryVariantUpdate,
  InventoryMovementRow,
  InventoryMovementReason,
  InventoryPropertyAppliesTo,
  GarmentPart,
} from '@/lib/supabase';
import { getUserEmailsByIds } from '@/lib/auth/get-users-by-ids';
import { getOptions } from './catalog';

// ============================================================================
// Errors
// ============================================================================

export type InventoryErrorCode =
  | 'INSUFFICIENT_STOCK'
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'DB_ERROR';

/** Error with a machine-readable code and a Bulgarian, user-facing message. */
export class InventoryError extends Error {
  readonly code: InventoryErrorCode;
  /** Set for INSUFFICIENT_STOCK: the variant that could not cover the change. */
  readonly variantId?: string;

  constructor(code: InventoryErrorCode, message: string, variantId?: string) {
    super(message);
    this.name = 'InventoryError';
    this.code = code;
    this.variantId = variantId;
  }
}

const DB_ERROR_MESSAGE = 'Грешка при работа със склада. Опитайте отново.';
const MAX_PROPERTY_VALUE_LENGTH = 200;
const COLOUR_HEX_PATTERN = /^#[0-9A-Fa-f]{6}$/;

function dbError(context: string, error: unknown): InventoryError {
  // Rules enforced by database triggers (they hold the real guarantee; the
  // checks in this file only give friendlier early messages).
  const message =
    typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message: unknown }).message)
      : '';
  if (message.startsWith('GARMENT_PART_REQUIRED')) {
    return validation('Изберете дали продуктът е горна или долна част.');
  }
  if (message.startsWith('GARMENT_PART_NOT_ALLOWED')) {
    return validation('Само продукти от категория с размери могат да са горна или долна част.');
  }
  if (message.startsWith('SIZE_REQUIRED')) {
    return validation('Изберете размер.');
  }
  if (message.startsWith('SIZE_NOT_ALLOWED')) {
    return validation('Само продукти от категория с размери могат да имат размер.');
  }
  if (message.startsWith('CATEGORY_HAS_PRODUCTS')) {
    return validation('Категорията вече има продукти. Създайте нова категория.');
  }
  if (message.startsWith('PRODUCT_CATEGORY_IMMUTABLE')) {
    return validation('Категорията на продукта не може да бъде променяна.');
  }
  if (message.startsWith('VARIANT_PRODUCT_IMMUTABLE')) {
    return validation('Продуктът на варианта не може да бъде променян.');
  }

  console.error(`Inventory: ${context}:`, error);
  return new InventoryError('DB_ERROR', DB_ERROR_MESSAGE);
}

function validation(message: string): InventoryError {
  return new InventoryError('VALIDATION', message);
}

// ============================================================================
// Types
// ============================================================================

export type InventoryProductWithVariants = InventoryProductRow & {
  variants: InventoryVariantRow[];
};

export type InventoryMovementWithRefs = InventoryMovementRow & {
  /** Staff member's name (from their profile), null when unknown or deleted */
  created_by_name: string | null;
  created_by_email: string | null;
  order_number: string | null;
};

/** Reasons staff may use through recordInventoryMovement. */
export type StaffInventoryMovementReason = Extract<
  InventoryMovementReason,
  'restock' | 'correction' | 'write_off'
>;

// ============================================================================
// Helpers
// ============================================================================

/** True when at least one field of an update payload is set (undefined fields are not sent). */
function hasDefinedValues(payload: object): boolean {
  return Object.values(payload).some((v) => v !== undefined);
}

function cleanText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function requireName(value: string | undefined | null, message: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) throw validation(message);
  return trimmed;
}

function normaliseColourHex(value: string | null | undefined): string | null {
  const cleaned = cleanText(value);
  if (cleaned === null) return null;
  if (!COLOUR_HEX_PATTERN.test(cleaned)) throw validation('Невалиден цвят.');
  return cleaned;
}

/**
 * Check property values against the category's definitions.
 * Keys must be ids of definitions with a matching `applies_to`, values strings
 * of at most 200 characters. Empty values are dropped.
 */
async function normaliseProperties(
  categoryId: string,
  appliesTo: InventoryPropertyAppliesTo,
  properties: Record<string, unknown> | null | undefined,
): Promise<Record<string, string>> {
  if (properties === null || properties === undefined) return {};
  if (typeof properties !== 'object' || Array.isArray(properties)) {
    throw validation('Невалидни свойства.');
  }

  const entries = Object.entries(properties);
  if (entries.length === 0) return {};

  const definitions = await listCategoryProperties(categoryId);
  const allowed = new Set(
    definitions.filter((d) => d.applies_to === appliesTo).map((d) => d.id),
  );

  const result: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (!allowed.has(key)) throw validation('Неизвестно свойство за тази категория.');
    if (typeof value !== 'string') throw validation('Стойностите на свойствата трябва да са текст.');
    const trimmed = value.trim();
    if (trimmed.length > MAX_PROPERTY_VALUE_LENGTH) {
      throw validation(`Стойността на свойство може да е до ${MAX_PROPERTY_VALUE_LENGTH} знака.`);
    }
    if (trimmed !== '') result[key] = trimmed;
  }
  return result;
}

function checkGarmentPart(
  category: InventoryCategoryRow,
  garmentPart: GarmentPart | null | undefined,
): GarmentPart | null {
  if (category.is_sized) {
    if (garmentPart !== 'top' && garmentPart !== 'bottom') {
      throw validation('Изберете дали продуктът е горна или долна част.');
    }
    return garmentPart;
  }
  if (garmentPart !== null && garmentPart !== undefined) {
    throw validation('Само продукти от категория с размери могат да са горна или долна част.');
  }
  return null;
}

async function checkVariantSize(
  category: InventoryCategoryRow,
  size: string | null | undefined,
): Promise<string | null> {
  const cleaned = cleanText(size);
  if (category.is_sized) {
    const sizes = await getOptions('sizes');
    if (cleaned === null || !sizes.some((s) => s.id === cleaned)) {
      throw validation('Изберете размер.');
    }
    return cleaned;
  }
  if (cleaned !== null) {
    throw validation('Само продукти от категория с размери могат да имат размер.');
  }
  return null;
}

async function getCategoryOrThrow(id: string): Promise<InventoryCategoryRow> {
  const category = await getInventoryCategory(id);
  if (!category) throw new InventoryError('NOT_FOUND', 'Категорията не е намерена.');
  return category;
}

async function getProductRowOrThrow(id: string): Promise<InventoryProductRow> {
  const { data, error } = await supabaseAdmin
    .from('inventory_products')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw dbError('loading product', error);
  if (!data) throw new InventoryError('NOT_FOUND', 'Продуктът не е намерен.');
  return data;
}

// ============================================================================
// Categories
// ============================================================================

export async function listInventoryCategories(
  options: { includeInactive?: boolean } = {},
): Promise<InventoryCategoryRow[]> {
  let query = supabaseAdmin
    .from('inventory_categories')
    .select('*')
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true });

  if (!options.includeInactive) {
    query = query.eq('is_active', true);
  }

  const { data, error } = await query;
  if (error) throw dbError('listing categories', error);
  return data ?? [];
}

export async function getInventoryCategory(id: string): Promise<InventoryCategoryRow | null> {
  const { data, error } = await supabaseAdmin
    .from('inventory_categories')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw dbError('loading category', error);
  return data;
}

export async function createInventoryCategory(
  input: InventoryCategoryInsert,
): Promise<InventoryCategoryRow> {
  const payload: InventoryCategoryInsert = {
    name: requireName(input.name, 'Въведете име на категорията.'),
    sort_order: input.sort_order,
    is_sized: input.is_sized,
    is_active: input.is_active,
  };

  const { data, error } = await supabaseAdmin
    .from('inventory_categories')
    .insert(payload)
    .select()
    .single();
  if (error) throw dbError('creating category', error);
  return data;
}

export async function updateInventoryCategory(
  id: string,
  input: InventoryCategoryUpdate,
): Promise<InventoryCategoryRow> {
  const existing = await getCategoryOrThrow(id);

  const payload: InventoryCategoryUpdate = {
    sort_order: input.sort_order,
    is_active: input.is_active,
  };
  if (input.name !== undefined) {
    payload.name = requireName(input.name, 'Въведете име на категорията.');
  }

  // `is_sized` decides whether products carry garment_part and variants a size,
  // so a database trigger refuses to change it once the category has products
  // (atomically, under the category row lock); dbError maps that to a message.
  if (input.is_sized !== undefined) payload.is_sized = input.is_sized;

  if (!hasDefinedValues(payload)) return existing;

  const { data, error } = await supabaseAdmin
    .from('inventory_categories')
    .update(payload)
    .eq('id', id)
    .select()
    .single();
  if (error) throw dbError('updating category', error);
  return data;
}

// ============================================================================
// Category properties (staff-defined, display-only)
// ============================================================================

export async function listCategoryProperties(
  categoryId: string,
): Promise<InventoryCategoryPropertyRow[]> {
  const { data, error } = await supabaseAdmin
    .from('inventory_category_properties')
    .select('*')
    .eq('category_id', categoryId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw dbError('listing category properties', error);
  return data ?? [];
}

export async function createCategoryProperty(
  input: InventoryCategoryPropertyInsert,
): Promise<InventoryCategoryPropertyRow> {
  if (input.applies_to !== 'product' && input.applies_to !== 'variant') {
    throw validation('Изберете за какво се отнася свойството.');
  }
  await getCategoryOrThrow(input.category_id);

  const payload: InventoryCategoryPropertyInsert = {
    category_id: input.category_id,
    label: requireName(input.label, 'Въведете име на свойството.'),
    applies_to: input.applies_to,
    sort_order: input.sort_order,
  };

  const { data, error } = await supabaseAdmin
    .from('inventory_category_properties')
    .insert(payload)
    .select()
    .single();
  if (error) throw dbError('creating category property', error);
  return data;
}

/** Only the label and order can change; `applies_to` is fixed once values may exist. */
export async function updateCategoryProperty(
  id: string,
  input: InventoryCategoryPropertyUpdate,
): Promise<InventoryCategoryPropertyRow> {
  const payload: InventoryCategoryPropertyUpdate = { sort_order: input.sort_order };
  if (input.label !== undefined) {
    payload.label = requireName(input.label, 'Въведете име на свойството.');
  }

  const { data, error } = await supabaseAdmin
    .from('inventory_category_properties')
    .update(payload)
    .eq('id', id)
    .select()
    .maybeSingle();
  if (error) throw dbError('updating category property', error);
  if (!data) throw new InventoryError('NOT_FOUND', 'Свойството не е намерено.');
  return data;
}

/**
 * Delete a property definition. Values already stored under its id in
 * `properties` stay behind as stale keys; readers ignore unknown keys.
 */
export async function deleteCategoryProperty(id: string): Promise<void> {
  const { error } = await supabaseAdmin
    .from('inventory_category_properties')
    .delete()
    .eq('id', id);
  if (error) throw dbError('deleting category property', error);
}

// ============================================================================
// Products
// ============================================================================

/**
 * PostgREST caps one response (1,000 rows in this project), and a long `in (...)`
 * list makes the URL too long. Variants are therefore read in batches of
 * products, and each batch page by page, so no variant is silently left out.
 */
const PAGE_SIZE = 500;
const PRODUCT_BATCH_SIZE = 50;

async function fetchVariantsPage(
  productIds: string[],
  includeInactive: boolean,
  from: number,
): Promise<InventoryVariantRow[]> {
  let query = supabaseAdmin
    .from('inventory_variants')
    .select('*')
    .in('product_id', productIds)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .range(from, from + PAGE_SIZE - 1);

  if (!includeInactive) {
    query = query.eq('is_active', true);
  }

  const { data, error } = await query;
  if (error) throw dbError('loading variants', error);
  return data ?? [];
}

async function attachVariants(
  products: InventoryProductRow[],
  includeInactive: boolean,
): Promise<InventoryProductWithVariants[]> {
  if (products.length === 0) return [];

  const byProduct = new Map<string, InventoryVariantRow[]>();
  for (let i = 0; i < products.length; i += PRODUCT_BATCH_SIZE) {
    const productIds = products.slice(i, i + PRODUCT_BATCH_SIZE).map((p) => p.id);

    for (let from = 0; ; from += PAGE_SIZE) {
      const page = await fetchVariantsPage(productIds, includeInactive, from);
      for (const variant of page) {
        const list = byProduct.get(variant.product_id) ?? [];
        list.push(variant);
        byProduct.set(variant.product_id, list);
      }
      if (page.length < PAGE_SIZE) break;
    }
  }

  return products.map((p) => ({ ...p, variants: byProduct.get(p.id) ?? [] }));
}

/**
 * List products with their variants. Unless `includeInactive` is set, inactive
 * products and inactive variants are left out.
 */
export async function listInventoryProducts(
  options: { categoryId?: string; includeInactive?: boolean } = {},
): Promise<InventoryProductWithVariants[]> {
  const products: InventoryProductRow[] = [];

  for (let from = 0; ; from += PAGE_SIZE) {
    let query = supabaseAdmin
      .from('inventory_products')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (options.categoryId) {
      query = query.eq('category_id', options.categoryId);
    }
    if (!options.includeInactive) {
      query = query.eq('is_active', true);
    }

    const { data, error } = await query;
    if (error) throw dbError('listing products', error);

    const page = data ?? [];
    products.push(...page);
    if (page.length < PAGE_SIZE) break;
  }

  return attachVariants(products, options.includeInactive ?? false);
}

/** One product with all its variants (active or not), or null. */
export async function getInventoryProduct(
  id: string,
): Promise<InventoryProductWithVariants | null> {
  const { data, error } = await supabaseAdmin
    .from('inventory_products')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw dbError('loading product', error);
  if (!data) return null;

  const [product] = await attachVariants([data], true);
  return product;
}

export async function createInventoryProduct(
  input: InventoryProductInsert,
): Promise<InventoryProductRow> {
  const category = await getCategoryOrThrow(input.category_id);
  const name = requireName(input.name, 'Въведете име на продукта.');
  const garmentPart = checkGarmentPart(category, input.garment_part);
  const properties = await normaliseProperties(category.id, 'product', input.properties);

  const payload: InventoryProductInsert = {
    category_id: category.id,
    name,
    description: cleanText(input.description),
    image_url: cleanText(input.image_url),
    is_vegan: input.is_vegan,
    garment_part: garmentPart,
    properties,
    is_active: input.is_active,
    sort_order: input.sort_order,
  };

  const { data, error } = await supabaseAdmin
    .from('inventory_products')
    .insert(payload)
    .select()
    .single();
  if (error) throw dbError('creating product', error);
  return data;
}

/** The product's category cannot change. */
export async function updateInventoryProduct(
  id: string,
  input: InventoryProductUpdate,
): Promise<InventoryProductRow> {
  const existing = await getProductRowOrThrow(id);
  const category = await getCategoryOrThrow(existing.category_id);

  const payload: InventoryProductUpdate = {
    is_vegan: input.is_vegan,
    is_active: input.is_active,
    sort_order: input.sort_order,
  };

  if (input.name !== undefined) {
    payload.name = requireName(input.name, 'Въведете име на продукта.');
  }
  if (input.description !== undefined) payload.description = cleanText(input.description);
  if (input.image_url !== undefined) payload.image_url = cleanText(input.image_url);

  // Only when the caller supplies it: re-sending the value read earlier could undo
  // a concurrent correction of the classification.
  if (input.garment_part !== undefined) {
    payload.garment_part = checkGarmentPart(category, input.garment_part);
  }

  if (input.properties !== undefined) {
    payload.properties = await normaliseProperties(category.id, 'product', input.properties);
  }

  if (!hasDefinedValues(payload)) return existing;

  const { data, error } = await supabaseAdmin
    .from('inventory_products')
    .update(payload)
    .eq('id', id)
    .select()
    .single();
  if (error) throw dbError('updating product', error);
  return data;
}

// ============================================================================
// Variants (quantity is never written here)
// ============================================================================

export async function createInventoryVariant(
  input: InventoryVariantInsert,
): Promise<InventoryVariantRow> {
  const product = await getProductRowOrThrow(input.product_id);
  const category = await getCategoryOrThrow(product.category_id);

  const size = await checkVariantSize(category, input.size);
  const properties = await normaliseProperties(category.id, 'variant', input.properties);

  // Explicit field list: anything else on `input` (such as `quantity`) is ignored.
  const payload: InventoryVariantInsert = {
    product_id: product.id,
    label: (input.label ?? '').trim(),
    colour_hex: normaliseColourHex(input.colour_hex),
    size,
    image_url: cleanText(input.image_url),
    properties,
    is_active: input.is_active,
    sort_order: input.sort_order,
  };

  const { data, error } = await supabaseAdmin
    .from('inventory_variants')
    .insert(payload)
    .select()
    .single();
  if (error) throw dbError('creating variant', error);
  return data;
}

/** The variant's product cannot change. `quantity` is ignored: use recordInventoryMovement. */
export async function updateInventoryVariant(
  id: string,
  input: InventoryVariantUpdate,
): Promise<InventoryVariantRow> {
  const { data: existing, error: loadError } = await supabaseAdmin
    .from('inventory_variants')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (loadError) throw dbError('loading variant', loadError);
  if (!existing) throw new InventoryError('NOT_FOUND', 'Вариантът не е намерен.');

  const product = await getProductRowOrThrow(existing.product_id);
  const category = await getCategoryOrThrow(product.category_id);

  const payload: InventoryVariantUpdate = {
    is_active: input.is_active,
    sort_order: input.sort_order,
  };

  if (input.label !== undefined) payload.label = (input.label ?? '').trim();
  if (input.colour_hex !== undefined) payload.colour_hex = normaliseColourHex(input.colour_hex);
  if (input.image_url !== undefined) payload.image_url = cleanText(input.image_url);

  if (input.size !== undefined) {
    payload.size = await checkVariantSize(category, input.size);
  }

  if (input.properties !== undefined) {
    payload.properties = await normaliseProperties(category.id, 'variant', input.properties);
  }

  if (!hasDefinedValues(payload)) return existing;

  const { data, error } = await supabaseAdmin
    .from('inventory_variants')
    .update(payload)
    .eq('id', id)
    .select()
    .single();
  if (error) throw dbError('updating variant', error);
  return data;
}

// ============================================================================
// Movements
// ============================================================================

/**
 * Change a variant's quantity through the ledger.
 *
 * Staff may use `restock` (delta > 0), `correction` (any sign, note required)
 * and `write_off` (delta < 0, note required). `order`, `assignment` and
 * `cancellation` are written only by database functions and are rejected here.
 *
 * @throws InventoryError with code 'INSUFFICIENT_STOCK' when the quantity would drop below zero
 */
export async function recordInventoryMovement(params: {
  variantId: string;
  delta: number;
  reason: StaffInventoryMovementReason;
  note?: string | null;
  orderId?: string | null;
  actorId: string;
}): Promise<InventoryMovementRow> {
  const { variantId, delta, reason, orderId, actorId } = params;
  const note = cleanText(params.note);

  if (!Number.isInteger(delta) || delta === 0) {
    throw validation('Количеството трябва да е цяло число, различно от 0.');
  }

  switch (reason) {
    case 'restock':
      if (delta <= 0) throw validation('При доставка количеството трябва да е положително.');
      break;
    case 'correction':
      if (!note) throw validation('Добавете причина за корекцията.');
      break;
    case 'write_off':
      if (delta >= 0) throw validation('При отписване количеството трябва да е отрицателно.');
      if (!note) throw validation('Добавете причина за отписването.');
      break;
    default:
      // order / assignment / cancellation (or anything unknown) are not for staff
      throw validation('Невалидна причина за промяна на наличността.');
  }

  const { data, error } = await supabaseAdmin.rpc('record_inventory_movement', {
    p_variant_id: variantId,
    p_delta: delta,
    p_reason: reason,
    p_note: note,
    p_order_id: orderId ?? null,
    p_actor: actorId,
  });

  if (error) {
    if (error.message?.startsWith('INSUFFICIENT_STOCK')) {
      throw new InventoryError('INSUFFICIENT_STOCK', 'Няма достатъчна наличност за тази промяна.', variantId);
    }
    if (error.message?.startsWith('Inventory variant not found')) {
      throw new InventoryError('NOT_FOUND', 'Вариантът не е намерен.');
    }
    throw dbError('recording movement', error);
  }

  return data as InventoryMovementRow;
}

/**
 * Movement history of one variant, newest first, with the staff member's
 * name/email and the order number where present.
 */
export async function listVariantMovements(
  variantId: string,
  options: { limit?: number } = {},
): Promise<InventoryMovementWithRefs[]> {
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 50), 1), 500);

  const { data, error } = await supabaseAdmin
    .from('inventory_movements')
    .select('*')
    .eq('variant_id', variantId)
    .order('seq', { ascending: false })
    .limit(limit);
  if (error) throw dbError('listing movements', error);

  const movements = data ?? [];
  if (movements.length === 0) return [];

  const actorIds = [...new Set(movements.map((m) => m.created_by).filter((v): v is string => !!v))];
  const orderIds = [...new Set(movements.map((m) => m.order_id).filter((v): v is string => !!v))];

  const [profilesResult, orderResult, emails] = await Promise.all([
    actorIds.length > 0
      ? supabaseAdmin.from('user_profiles').select('id, first_name, last_name').in('id', actorIds)
      : Promise.resolve({ data: [], error: null }),
    orderIds.length > 0
      ? supabaseAdmin.from('orders').select('id, order_number').in('id', orderIds)
      : Promise.resolve({ data: [], error: null }),
    getUserEmailsByIds(actorIds),
  ]);

  if (profilesResult.error) throw dbError('loading movement actors', profilesResult.error);
  if (orderResult.error) throw dbError('loading movement orders', orderResult.error);

  const names = new Map<string, string>();
  for (const profile of profilesResult.data ?? []) {
    const name = `${profile.first_name} ${profile.last_name}`.trim();
    if (name) names.set(profile.id, name);
  }
  const orderNumbers = new Map<string, string>();
  for (const order of orderResult.data ?? []) {
    orderNumbers.set(order.id, order.order_number);
  }

  return movements.map((m) => ({
    ...m,
    created_by_name: m.created_by ? names.get(m.created_by) ?? null : null,
    created_by_email: m.created_by ? emails.get(m.created_by) ?? null : null,
    order_number: m.order_id ? orderNumbers.get(m.order_id) ?? null : null,
  }));
}

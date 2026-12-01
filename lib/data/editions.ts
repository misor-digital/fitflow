/**
 * Editions data access layer ("Специални кутии")
 * Server-only functions for the special box pages: the edition itself, its
 * slot structure per tier and the optional product limit list.
 *
 * Later phases (reservations, ordering, the customer page) read editions
 * through getEditionBySlug / getEditionById.
 */

import 'server-only';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type {
  EditionMode,
  EditionRow,
  EditionSlotRow,
  EditionTier,
  InventoryCategoryRow,
} from '@/lib/supabase';
import { isEditionPreset } from '@/lib/editions/presets';
import {
  EDITION_MODES,
  EDITION_TIERS,
  EDITION_TIER_LABELS,
  RESERVED_EDITION_SLUGS,
} from '@/lib/editions/tiers';

// ============================================================================
// Errors
// ============================================================================

export type EditionErrorCode = 'VALIDATION' | 'NOT_FOUND' | 'DB_ERROR';

/** Error with a machine-readable code and a Bulgarian, user-facing message. */
export class EditionError extends Error {
  readonly code: EditionErrorCode;

  constructor(code: EditionErrorCode, message: string) {
    super(message);
    this.name = 'EditionError';
    this.code = code;
  }
}

const DB_ERROR_MESSAGE = 'Грешка при работа със специалните кутии. Опитайте отново.';
const SLUG_FORMAT_MESSAGE = 'Адресът може да съдържа само малки латински букви, цифри и тирета.';
const SLUG_TAKEN_MESSAGE = 'Вече има специална кутия с този адрес.';
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const MAX_EDITION_SLUG_LENGTH = 100;
export const MAX_EDITION_NAME_LENGTH = 200;
export const MAX_EDITION_INTRO_LENGTH = 2000;

function validation(message: string): EditionError {
  return new EditionError('VALIDATION', message);
}

function dbError(context: string, error: unknown): EditionError {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';
  const message =
    typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message: unknown }).message)
      : '';

  // Rules enforced by the database (they hold the real guarantee; the checks in
  // this file only give friendlier early messages).
  if (code === '23505' && message.includes('editions_slug_key')) {
    return validation(SLUG_TAKEN_MESSAGE);
  }
  if (message.includes('EDITION_NOT_FOUND')) {
    return new EditionError('NOT_FOUND', 'Специалната кутия не е намерена.');
  }
  if (message.includes('PRODUCT_NOT_IN_SLOT_CATEGORIES')) {
    return validation('Продуктите за ограничение трябва да са от категориите на кутията.');
  }
  if (message.includes('SLOT_TIER_NOT_ENABLED')) {
    return validation('Съдържанието трябва да е само за избраните видове кутии.');
  }

  console.error(`Editions: ${context}:`, error);
  return new EditionError('DB_ERROR', DB_ERROR_MESSAGE);
}

// ============================================================================
// Types
// ============================================================================

/** A slot with the name and sized flag of its category. */
export type EditionSlot = EditionSlotRow & {
  category_name: string;
  is_sized: boolean;
};

export type Edition = EditionRow & {
  /** Ordered by tier (standard first), then by position */
  slots: EditionSlot[];
  /** The optional limit list; empty = every active product in the slot categories */
  product_ids: string[];
};

export interface EditionSlotInput {
  tier: EditionTier;
  category_id: string;
  quantity: number;
}

/** Everything staff can set on an edition. */
export interface EditionInput {
  slug: string;
  name: string;
  intro: string | null;
  is_active: boolean;
  modes: EditionMode[];
  tiers: EditionTier[];
  delivery_working_days: number;
  preset: string;
  sort_order: number;
  slots: EditionSlotInput[];
  product_ids: string[];
}

// ============================================================================
// Reading
// ============================================================================

const PAGE_SIZE = 500;
const ID_BATCH_SIZE = 100;

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

async function fetchSlots(editionIds: string[]): Promise<EditionSlotRow[]> {
  const rows: EditionSlotRow[] = [];
  for (const ids of chunk(editionIds, ID_BATCH_SIZE)) {
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await supabaseAdmin
        .from('edition_slots')
        .select('*')
        .in('edition_id', ids)
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw dbError('loading slots', error);
      const page = data ?? [];
      rows.push(...page);
      if (page.length < PAGE_SIZE) break;
    }
  }
  return rows;
}

async function fetchEditionProducts(editionIds: string[]): Promise<Map<string, string[]>> {
  const byEdition = new Map<string, string[]>();
  for (const ids of chunk(editionIds, ID_BATCH_SIZE)) {
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await supabaseAdmin
        .from('edition_products')
        .select('edition_id, product_id')
        .in('edition_id', ids)
        .order('edition_id', { ascending: true })
        .order('product_id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw dbError('loading product limit list', error);
      const page = data ?? [];
      for (const row of page) {
        const list = byEdition.get(row.edition_id) ?? [];
        list.push(row.product_id);
        byEdition.set(row.edition_id, list);
      }
      if (page.length < PAGE_SIZE) break;
    }
  }
  return byEdition;
}

async function fetchCategories(categoryIds: string[]): Promise<Map<string, InventoryCategoryRow>> {
  const byId = new Map<string, InventoryCategoryRow>();
  for (const ids of chunk(categoryIds, ID_BATCH_SIZE)) {
    const { data, error } = await supabaseAdmin.from('inventory_categories').select('*').in('id', ids);
    if (error) throw dbError('loading slot categories', error);
    for (const category of data ?? []) byId.set(category.id, category);
  }
  return byId;
}

const TIER_ORDER: Record<string, number> = { standard: 0, premium: 1 };

async function withContent(rows: EditionRow[]): Promise<Edition[]> {
  if (rows.length === 0) return [];

  const editionIds = rows.map((r) => r.id);
  const [slotRows, productIds] = await Promise.all([fetchSlots(editionIds), fetchEditionProducts(editionIds)]);
  const categories = await fetchCategories([...new Set(slotRows.map((s) => s.category_id))]);

  const slotsByEdition = new Map<string, EditionSlot[]>();
  for (const slot of slotRows) {
    const category = categories.get(slot.category_id);
    const list = slotsByEdition.get(slot.edition_id) ?? [];
    list.push({
      ...slot,
      category_name: category?.name ?? '',
      is_sized: category?.is_sized ?? false,
    });
    slotsByEdition.set(slot.edition_id, list);
  }

  return rows.map((row) => ({
    ...row,
    slots: (slotsByEdition.get(row.id) ?? []).sort(
      (a, b) =>
        (TIER_ORDER[a.tier] ?? 9) - (TIER_ORDER[b.tier] ?? 9) ||
        a.sort_order - b.sort_order ||
        a.id.localeCompare(b.id),
    ),
    product_ids: productIds.get(row.id) ?? [],
  }));
}

/** All editions (active or not), by display order then name. */
export async function listEditions(): Promise<Edition[]> {
  const { data, error } = await supabaseAdmin
    .from('editions')
    .select('*')
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true })
    .order('id', { ascending: true });
  if (error) throw dbError('listing editions', error);
  return withContent(data ?? []);
}

export async function getEditionById(id: string): Promise<Edition | null> {
  const { data, error } = await supabaseAdmin.from('editions').select('*').eq('id', id).maybeSingle();
  if (error) throw dbError('loading edition', error);
  if (!data) return null;
  const [edition] = await withContent([data]);
  return edition;
}

export async function getEditionBySlug(slug: string): Promise<Edition | null> {
  const { data, error } = await supabaseAdmin.from('editions').select('*').eq('slug', slug).maybeSingle();
  if (error) throw dbError('loading edition', error);
  if (!data) return null;
  const [edition] = await withContent([data]);
  return edition;
}

// ============================================================================
// Choices for the admin form
// ============================================================================

export interface EditionProductChoice {
  id: string;
  name: string;
  category_id: string;
  is_active: boolean;
}

/** Every product (active or not) with the fields the "limit to products" picker needs. */
export async function listProductChoices(): Promise<EditionProductChoice[]> {
  const products: EditionProductChoice[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabaseAdmin
      .from('inventory_products')
      .select('id, name, category_id, is_active')
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw dbError('listing products', error);
    const page = data ?? [];
    products.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return products;
}

// ============================================================================
// Validation
// ============================================================================

async function checkSlug(slug: string, ownId: string | null): Promise<void> {
  if (slug.length > MAX_EDITION_SLUG_LENGTH || !SLUG_PATTERN.test(slug)) {
    throw validation(SLUG_FORMAT_MESSAGE);
  }
  if (RESERVED_EDITION_SLUGS.includes(slug)) throw validation(SLUG_TAKEN_MESSAGE);

  const { data, error } = await supabaseAdmin.from('editions').select('id').eq('slug', slug).maybeSingle();
  if (error) throw dbError('checking slug', error);
  if (data && data.id !== ownId) throw validation(SLUG_TAKEN_MESSAGE);
}

/**
 * Check a whole edition. Throws a validation error with a Bulgarian message.
 * Returns the slots (only those of enabled tiers) and the de-duplicated limit list.
 */
async function validateEdition(
  input: EditionInput,
  ownId: string | null,
): Promise<{ slots: EditionSlotInput[]; productIds: string[] }> {
  await checkSlug(input.slug, ownId);

  if (input.name.length > MAX_EDITION_NAME_LENGTH) {
    throw validation(`Името може да е до ${MAX_EDITION_NAME_LENGTH} знака.`);
  }
  if (input.intro !== null && input.intro.length > MAX_EDITION_INTRO_LENGTH) {
    throw validation(`Въведението може да е до ${MAX_EDITION_INTRO_LENGTH} знака.`);
  }

  if (input.modes.length === 0) throw validation('Изберете поне един начин на поръчка.');
  if (input.modes.some((m) => !EDITION_MODES.includes(m))) throw validation('Невалиден начин на поръчка.');
  if (input.tiers.length === 0) throw validation('Изберете поне един вид кутия.');
  if (input.tiers.some((t) => !EDITION_TIERS.includes(t))) throw validation('Невалиден вид кутия.');

  if (
    !Number.isInteger(input.delivery_working_days) ||
    input.delivery_working_days < 1 ||
    input.delivery_working_days > 15
  ) {
    throw validation('Доставката трябва да е между 1 и 15 работни дни.');
  }
  if (!isEditionPreset(input.preset)) throw validation('Невалиден стил.');
  if (!Number.isInteger(input.sort_order) || Math.abs(input.sort_order) > 1_000_000) {
    throw validation('Подредбата трябва да е цяло число.');
  }

  // Slots: only those of enabled tiers count.
  const slots = input.slots.filter((s) => input.tiers.includes(s.tier));
  for (const slot of slots) {
    if (!Number.isInteger(slot.quantity) || slot.quantity < 1 || slot.quantity > 20) {
      throw validation('Броят трябва да е цяло число от 1 до 20.');
    }
  }

  const categories = await fetchCategories([...new Set(slots.map((s) => s.category_id))]);

  for (const tier of input.tiers) {
    const tierSlots = slots.filter((s) => s.tier === tier);
    if (tierSlots.length === 0) {
      throw validation(`Добавете поне една категория за „${EDITION_TIER_LABELS[tier]}“.`);
    }

    const seen = new Set<string>();
    for (const slot of tierSlots) {
      const category = categories.get(slot.category_id);
      if (!category) throw validation('Категорията не е намерена.');
      if (seen.has(slot.category_id)) {
        throw validation(
          `Категорията „${category.name}“ е добавена повече от веднъж в „${EDITION_TIER_LABELS[tier]}“.`,
        );
      }
      seen.add(slot.category_id);
      if (!category.is_active) throw validation(`Категорията „${category.name}“ не е активна.`);
    }
  }

  // Limit list: products must be in one of the slot categories.
  const productIds = [...new Set(input.product_ids)];
  const slotCategoryIds = new Set(slots.map((s) => s.category_id));
  for (const ids of chunk(productIds, ID_BATCH_SIZE)) {
    const { data, error } = await supabaseAdmin
      .from('inventory_products')
      .select('id, name, category_id')
      .in('id', ids);
    if (error) throw dbError('checking limit list products', error);

    const found = new Map((data ?? []).map((p) => [p.id, p]));
    for (const id of ids) {
      const product = found.get(id);
      if (!product) throw validation('Продуктът не е намерен.');
      if (!slotCategoryIds.has(product.category_id)) {
        throw validation(`Продуктът „${product.name}“ не е в категория от кутията.`);
      }
    }
  }

  if (input.name.length === 0) throw validation('Въведете име на специалната кутия.');

  return { slots, productIds };
}

// ============================================================================
// Writing
// ============================================================================

async function save(id: string | null, input: EditionInput): Promise<Edition> {
  const { slots, productIds } = await validateEdition(input, id);

  const { data, error } = await supabaseAdmin.rpc('save_edition', {
    p_id: id,
    p_fields: {
      slug: input.slug,
      name: input.name,
      intro: input.intro,
      is_active: input.is_active,
      // Stored in a fixed order, whatever order they were ticked in
      modes: EDITION_MODES.filter((m) => input.modes.includes(m)),
      tiers: EDITION_TIERS.filter((t) => input.tiers.includes(t)),
      delivery_working_days: input.delivery_working_days,
      preset: input.preset,
      sort_order: input.sort_order,
    },
    p_slots: slots.map((slot, index) => ({
      tier: slot.tier,
      category_id: slot.category_id,
      quantity: slot.quantity,
      sort_order: index,
    })),
    p_product_ids: productIds,
  });
  if (error) throw dbError(id ? 'updating edition' : 'creating edition', error);

  const edition = await getEditionById(data as string);
  if (!edition) throw new EditionError('DB_ERROR', DB_ERROR_MESSAGE);
  return edition;
}

function cleanText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** Create an edition together with its slots and product limit list. */
export async function createEdition(
  input: Partial<EditionInput> & Pick<EditionInput, 'slug' | 'name'>,
): Promise<Edition> {
  return save(null, {
    slug: input.slug.trim(),
    name: input.name.trim(),
    intro: cleanText(input.intro),
    is_active: input.is_active ?? false,
    modes: input.modes ?? [],
    tiers: input.tiers ?? [],
    delivery_working_days: input.delivery_working_days ?? 3,
    preset: input.preset ?? 'default',
    sort_order: input.sort_order ?? 0,
    slots: input.slots ?? [],
    product_ids: input.product_ids ?? [],
  });
}

/**
 * Update an edition. Fields that are not given keep their value; when `slots`
 * or `product_ids` are given they replace the stored ones, all in one call.
 */
export async function updateEdition(id: string, input: Partial<EditionInput>): Promise<Edition> {
  const existing = await getEditionById(id);
  if (!existing) throw new EditionError('NOT_FOUND', 'Специалната кутия не е намерена.');

  return save(id, {
    slug: input.slug !== undefined ? input.slug.trim() : existing.slug,
    name: input.name !== undefined ? input.name.trim() : existing.name,
    intro: input.intro !== undefined ? cleanText(input.intro) : existing.intro,
    is_active: input.is_active ?? existing.is_active,
    modes: input.modes ?? existing.modes,
    tiers: input.tiers ?? existing.tiers,
    delivery_working_days: input.delivery_working_days ?? existing.delivery_working_days,
    preset: input.preset ?? existing.preset,
    sort_order: input.sort_order ?? existing.sort_order,
    slots:
      input.slots ??
      existing.slots.map((s) => ({ tier: s.tier, category_id: s.category_id, quantity: s.quantity })),
    product_ids: input.product_ids ?? existing.product_ids,
  });
}

/** Switch an edition on or off. Switching on needs the edition to pass every check. */
export async function setEditionActive(id: string, active: boolean): Promise<Edition> {
  const existing = await getEditionById(id);
  if (!existing) throw new EditionError('NOT_FOUND', 'Специалната кутия не е намерена.');
  if (existing.is_active === active) return existing;

  if (active) {
    await validateEdition(
      {
        ...existing,
        slots: existing.slots.map((s) => ({ tier: s.tier, category_id: s.category_id, quantity: s.quantity })),
      },
      id,
    );
  }

  const { error } = await supabaseAdmin.from('editions').update({ is_active: active }).eq('id', id);
  if (error) throw dbError('switching edition', error);

  const updated = await getEditionById(id);
  if (!updated) throw new EditionError('NOT_FOUND', 'Специалната кутия не е намерена.');
  return updated;
}

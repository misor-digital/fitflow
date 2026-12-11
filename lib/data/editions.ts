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
  MAX_BOX_ITEMS,
  RESERVED_EDITION_SLUGS,
} from '@/lib/editions/tiers';

// ============================================================================
// Errors
// ============================================================================

export type EditionErrorCode = 'VALIDATION' | 'NOT_FOUND' | 'CONFLICT' | 'DB_ERROR';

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
const STALE_MESSAGE = 'Специалната кутия е променена от друг служител. Презаредете страницата.';
const TOO_LARGE_MESSAGE = `Кутията може да съдържа най-много ${MAX_BOX_ITEMS} продукта.`;
const TOO_MANY_MESSAGES_MESSAGE = 'Може да има най-много 10 съобщения.';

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
  if (message.includes('STALE_EDITION')) {
    return new EditionError('CONFLICT', STALE_MESSAGE);
  }
  if (message.includes('EDITION_ARCHIVED')) {
    return new EditionError('CONFLICT', 'Първо възстановете архивираната специална кутия.');
  }
  // A version timestamp the database cannot read (the API checks it first; this is the fallback)
  if (code === '22007' || code === '22008') {
    return validation('Невалидна версия на специалната кутия. Презаредете страницата.');
  }
  const noSlots = /TIER_WITHOUT_SLOTS:(standard|premium)/.exec(message);
  if (noSlots) {
    return validation(`Добавете поне една категория за „${EDITION_TIER_LABELS[noSlots[1] as EditionTier]}“.`);
  }
  if (message.includes('PRODUCT_NOT_IN_SLOT_CATEGORIES')) {
    return validation('Продуктите за ограничение трябва да са от категориите на кутията.');
  }
  if (message.includes('SLOT_TIER_NOT_ENABLED')) {
    return validation('Съдържанието трябва да е само за избраните видове кутии.');
  }
  if (message.includes('BOX_TOO_LARGE')) {
    return validation(TOO_LARGE_MESSAGE);
  }
  if (message.includes('TOO_MANY_MESSAGES')) {
    return validation(TOO_MANY_MESSAGES_MESSAGE);
  }

  console.error(`Editions: ${context}:`, error);
  return new EditionError('DB_ERROR', DB_ERROR_MESSAGE);
}

// ============================================================================
// Types
// ============================================================================

/** A slot with the name, sized flag and active flag of its category. */
export type EditionSlot = EditionSlotRow & {
  category_name: string;
  is_sized: boolean;
  /**
   * Whether the category is active right now. Not enforced when an edition is
   * saved (a category can be switched off at any time): a tier with an inactive
   * slot category is unavailable to customers.
   */
  category_is_active: boolean;
};

export type Edition = EditionRow & {
  /** Ordered by tier (standard first), then by position */
  slots: EditionSlot[];
  /** The optional limit list; empty = every active product in the slot categories */
  product_ids: string[];
  /** Customer notices, in display order */
  messages: EditionMessage[];
};

/** A customer notice: shown for the given tiers and ways of ordering, in the ticked places. */
export interface EditionMessage {
  id: string;
  body: string;
  tiers: EditionTier[];
  modes: EditionMode[];
  show_on_page: boolean;
  show_in_checkout: boolean;
  show_in_email: boolean;
}

export type EditionMessageInput = Omit<EditionMessage, 'id'>;

export const MAX_EDITION_MESSAGES = 10;
export const MAX_EDITION_MESSAGE_LENGTH = 1000;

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

async function fetchCategories(categoryIds: string[]): Promise<Map<string, InventoryCategoryRow>> {
  const byId = new Map<string, InventoryCategoryRow>();
  for (const ids of chunk(categoryIds, ID_BATCH_SIZE)) {
    const { data, error } = await supabaseAdmin.from('inventory_categories').select('*').in('id', ids);
    if (error) throw dbError('loading slot categories', error);
    for (const category of data ?? []) byId.set(category.id, category);
  }
  return byId;
}

/**
 * Editions are read with one database function (one statement, one snapshot),
 * so slots and the product limit list always belong to the same save.
 */
async function readEditions(filter: { id?: string; slug?: string }): Promise<Edition[]> {
  const { data, error } = await supabaseAdmin.rpc('get_editions_full', {
    p_id: filter.id ?? null,
    p_slug: filter.slug ?? null,
  });
  if (error) throw dbError('loading editions', error);
  return (Array.isArray(data) ? data : []) as Edition[];
}

/** Editions by display order then name; omit `archived` to include both groups. */
export async function listEditions(options: { archived?: boolean } = {}): Promise<Edition[]> {
  const editions = await readEditions({});
  return options.archived === undefined
    ? editions
    : editions.filter((edition) => (edition.archived_at !== null) === options.archived);
}

export async function getEditionById(id: string): Promise<Edition | null> {
  const [edition] = await readEditions({ id });
  return edition ?? null;
}

export async function getEditionBySlug(slug: string): Promise<Edition | null> {
  const [edition] = await readEditions({ slug });
  return edition ?? null;
}

/** Names of the given editions by id, in one query. Editions that no longer exist are left out. */
export async function getEditionNames(editionIds: string[]): Promise<Record<string, string>> {
  const names: Record<string, string> = {};
  for (const ids of chunk([...new Set(editionIds)], ID_BATCH_SIZE)) {
    const { data, error } = await supabaseAdmin.from('editions').select('id, name').in('id', ids);
    if (error) throw dbError('loading edition names', error);
    for (const edition of data ?? []) names[edition.id] = edition.name;
  }
  return names;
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

  // A tier holds at most MAX_BOX_ITEMS units in every edition, whatever its modes: a
  // reservation holds that many items and an assignment takes that many lines (the database repeats this check)
  for (const tier of input.tiers) {
    const total = slots.filter((s) => s.tier === tier).reduce((sum, s) => sum + s.quantity, 0);
    if (total > MAX_BOX_ITEMS) throw validation(TOO_LARGE_MESSAGE);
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

type FieldPatch = Partial<Omit<EditionInput, 'slots' | 'product_ids'>>;

/** The fields to send to the database: only those that are set, cleaned and in a fixed order. */
function buildFields(patch: FieldPatch): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  if (patch.slug !== undefined) fields.slug = patch.slug.trim();
  if (patch.name !== undefined) fields.name = patch.name.trim();
  if (patch.intro !== undefined) fields.intro = cleanText(patch.intro);
  if (patch.is_active !== undefined) fields.is_active = patch.is_active;
  // Stored in a fixed order, whatever order they were ticked in
  if (patch.modes !== undefined) fields.modes = EDITION_MODES.filter((m) => patch.modes!.includes(m));
  if (patch.tiers !== undefined) fields.tiers = EDITION_TIERS.filter((t) => patch.tiers!.includes(t));
  if (patch.delivery_working_days !== undefined) fields.delivery_working_days = patch.delivery_working_days;
  if (patch.preset !== undefined) fields.preset = patch.preset;
  if (patch.sort_order !== undefined) fields.sort_order = patch.sort_order;
  return fields;
}

function cleanText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * Friendly early check that the copy the caller saw is still the current one.
 * The database repeats it under the edition row lock, which is the real guarantee.
 */
function assertFresh(existing: Edition, expectedUpdatedAt: string | null | undefined): void {
  if (!expectedUpdatedAt) return;
  const current = Date.parse(existing.updated_at);
  const expected = Date.parse(expectedUpdatedAt);
  if (!Number.isNaN(current) && !Number.isNaN(expected) && Math.trunc(current) !== Math.trunc(expected)) {
    throw new EditionError('CONFLICT', STALE_MESSAGE);
  }
}

/**
 * `merged` is the complete edition as it will be saved (for the friendly checks);
 * `patch` is what the caller actually set. On update only `patch` is sent, and the
 * database merges it into the row it has locked, so a field the caller did not
 * send can never be overwritten with an old value.
 */
async function save(
  id: string | null,
  merged: EditionInput,
  patch: Partial<EditionInput>,
  expectedUpdatedAt: string | null,
): Promise<Edition> {
  const { slots, productIds } = await validateEdition(merged, id);

  const { data, error } = await supabaseAdmin.rpc('save_edition', {
    p_id: id,
    p_fields: buildFields(id === null ? merged : patch),
    p_slots:
      id === null || patch.slots !== undefined
        ? slots.map((slot, index) => ({
            tier: slot.tier,
            category_id: slot.category_id,
            quantity: slot.quantity,
            sort_order: index,
          }))
        : null,
    p_product_ids: id === null || patch.product_ids !== undefined ? productIds : null,
    p_expected_updated_at: expectedUpdatedAt,
  });
  if (error) throw dbError(id ? 'updating edition' : 'creating edition', error);

  // The edition as the database committed it, read under the row lock (not a later re-read)
  return committedEdition(data);
}

/** The edition JSON returned by save_edition / set_edition_active. */
function committedEdition(data: unknown): Edition {
  if (typeof data !== 'object' || data === null || Array.isArray(data) || !('id' in data)) {
    throw new EditionError('DB_ERROR', DB_ERROR_MESSAGE);
  }
  return data as Edition;
}

/** Create an edition together with its slots and product limit list. */
export async function createEdition(
  input: Partial<EditionInput> & Pick<EditionInput, 'slug' | 'name'>,
): Promise<Edition> {
  const merged: EditionInput = {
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
  };
  return save(null, merged, merged, null);
}

/**
 * Update an edition. Fields that are not given keep their value; when `slots`
 * or `product_ids` are given they replace the stored ones, all in one call.
 * With `expectedUpdatedAt` the save is refused (CONFLICT) when the edition was
 * changed since the caller read it.
 */
export async function updateEdition(
  id: string,
  input: Partial<EditionInput>,
  options: { expectedUpdatedAt?: string | null } = {},
): Promise<Edition> {
  const existing = await getEditionById(id);
  if (!existing) throw new EditionError('NOT_FOUND', 'Специалната кутия не е намерена.');
  assertFresh(existing, options.expectedUpdatedAt);

  const merged: EditionInput = {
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
  };
  return save(id, merged, input, options.expectedUpdatedAt ?? null);
}

/**
 * Switch an edition on or off. Switching on needs the edition to pass every
 * check. With `expectedUpdatedAt` the change is refused (CONFLICT) when the
 * edition was changed since the caller read it.
 */
export async function setEditionActive(
  id: string,
  active: boolean,
  options: { expectedUpdatedAt?: string | null } = {},
): Promise<Edition> {
  const existing = await getEditionById(id);
  if (!existing) throw new EditionError('NOT_FOUND', 'Специалната кутия не е намерена.');
  assertFresh(existing, options.expectedUpdatedAt);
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

  const { data, error } = await supabaseAdmin.rpc('set_edition_active', {
    p_id: id,
    p_active: active,
    p_expected_updated_at: options.expectedUpdatedAt ?? null,
  });
  if (error) throw dbError('switching edition', error);

  return committedEdition(data);
}

/** Archive or restore an edition; archiving also deactivates it and releases active reservations. */
export async function setEditionArchived(
  id: string,
  archived: boolean,
  options: { expectedUpdatedAt?: string | null } = {},
): Promise<Edition> {
  const { data, error } = await supabaseAdmin.rpc('set_edition_archived', {
    p_id: id,
    p_archived: archived,
    p_expected_updated_at: options.expectedUpdatedAt ?? null,
  });
  if (error) throw dbError(archived ? 'archiving edition' : 'restoring edition', error);

  return committedEdition(data);
}

// ============================================================================
// Customer messages
// ============================================================================

/**
 * Replace the customer messages of an edition. Saved under the edition row lock but
 * without changing the edition itself, so its revision (updated_at) stays and customers
 * in the middle of a checkout are not refused. Two staff saving at once: the last wins.
 */
export async function saveEditionMessages(
  editionId: string,
  messages: EditionMessageInput[],
): Promise<EditionMessage[]> {
  if (messages.length > MAX_EDITION_MESSAGES) throw validation(TOO_MANY_MESSAGES_MESSAGE);

  const cleaned = messages.map((message) => {
    const body = message.body.trim();
    if (body.length === 0) throw validation('Въведете текст на съобщението.');
    if (body.length > MAX_EDITION_MESSAGE_LENGTH) {
      throw validation(`Съобщението може да е до ${MAX_EDITION_MESSAGE_LENGTH} знака.`);
    }
    const tiers = EDITION_TIERS.filter((t) => message.tiers.includes(t));
    if (tiers.length === 0) throw validation('Изберете поне един вид кутия за съобщението.');
    const modes = EDITION_MODES.filter((m) => message.modes.includes(m));
    if (modes.length === 0) throw validation('Изберете поне един начин на поръчка за съобщението.');
    if (!message.show_on_page && !message.show_in_checkout && !message.show_in_email) {
      throw validation('Изберете къде да се показва съобщението.');
    }
    return {
      body,
      tiers,
      modes,
      show_on_page: message.show_on_page,
      show_in_checkout: message.show_in_checkout,
      show_in_email: message.show_in_email,
    };
  });

  const { data, error } = await supabaseAdmin.rpc('save_edition_messages', {
    p_edition_id: editionId,
    p_messages: cleaned,
  });
  if (error) throw dbError('saving edition messages', error);
  if (!Array.isArray(data)) throw new EditionError('DB_ERROR', DB_ERROR_MESSAGE);

  return (data as EditionMessage[]).map((m) => ({
    id: m.id,
    body: m.body,
    tiers: m.tiers,
    modes: m.modes,
    show_on_page: m.show_on_page,
    show_in_checkout: m.show_in_checkout,
    show_in_email: m.show_in_email,
  }));
}

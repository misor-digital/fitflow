import type { APIRequestContext, APIResponse } from '@playwright/test';
import { test as base, expect } from './fixtures';
import { testDb } from './helpers';

/**
 * Reservations and the public edition data API.
 *
 * Every test creates its own categories, products, variants and edition through
 * the database, so parallel tests never share stock. Two request contexts are two
 * visitors (each has its own cookie jar). Each visitor sends its own
 * x-forwarded-for, so the per-IP rate limit of one test does not touch another.
 */

const db = testDb();

const test = base.extend<{ visitor: () => Promise<APIRequestContext> }>({
  visitor: async ({ playwright, baseURL }, provide) => {
    const contexts: APIRequestContext[] = [];
    await provide(async () => {
      const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
      const context = await playwright.request.newContext({
        baseURL,
        extraHTTPHeaders: { 'x-forwarded-for': ip },
      });
      contexts.push(context);
      return context;
    });
    await Promise.all(contexts.map((c) => c.dispose()));
  },
});

function uniqueSuffix() {
  return `${Date.now()}${Math.floor(Math.random() * 100000)}`;
}

async function createCategory(name: string, isSized = false): Promise<string> {
  const { data, error } = await db
    .from('inventory_categories')
    .insert({ name, is_sized: isSized })
    .select('id')
    .single();
  expect(error).toBeNull();
  return data!.id;
}

async function createProduct(categoryId: string, name: string, garmentPart: 'top' | 'bottom' | null = null) {
  const { data, error } = await db
    .from('inventory_products')
    .insert({ category_id: categoryId, name, garment_part: garmentPart })
    .select('id')
    .single();
  expect(error).toBeNull();
  return data!.id as string;
}

/** A variant with the given stock; stock can only be set through a movement. */
async function createVariant(
  productId: string,
  label: string,
  quantity: number,
  size: string | null = null,
): Promise<string> {
  const { data, error } = await db
    .from('inventory_variants')
    .insert({ product_id: productId, label, size })
    .select('id')
    .single();
  expect(error).toBeNull();
  const { error: stockError } = await db.rpc('record_inventory_movement', {
    p_variant_id: data!.id,
    p_delta: quantity,
    p_reason: 'restock',
    p_note: 'тест',
    p_order_id: null,
    p_actor: null,
  });
  expect(stockError).toBeNull();
  return data!.id as string;
}

interface Box {
  slug: string;
  editionId: string;
  snacksCategoryId: string;
  clothesCategoryId: string;
  productAName: string;
  /** Stock 1 */
  a1: string;
  /** Stock 5 */
  a2: string;
  /** Stock 5 */
  b1: string;
  topS: string;
  topM: string;
  bottomS: string;
  bottomM: string;
}

/**
 * An active edition with two tiers: standard = 2 snacks, premium = 2 snacks + 1
 * garment. Snacks: a1 (stock 1), a2 (5), b1 (5). Garments: top and bottom in S and M (2 each).
 */
async function createBox(): Promise<Box> {
  const unique = uniqueSuffix();
  const snacksCategoryId = await createCategory(`Тест снаксове ${unique}`);
  const clothesCategoryId = await createCategory(`Тест облекло ${unique}`, true);

  const productAName = `Тест продукт А ${unique}`;
  const productA = await createProduct(snacksCategoryId, productAName);
  const productB = await createProduct(snacksCategoryId, `Тест продукт Б ${unique}`);
  const top = await createProduct(clothesCategoryId, `Тест горнище ${unique}`, 'top');
  const bottom = await createProduct(clothesCategoryId, `Тест клин ${unique}`, 'bottom');

  const box: Box = {
    slug: `test-${unique}`,
    editionId: '',
    snacksCategoryId,
    clothesCategoryId,
    productAName,
    a1: await createVariant(productA, 'едно', 1),
    a2: await createVariant(productA, 'много', 5),
    b1: await createVariant(productB, 'обикновен', 5),
    topS: await createVariant(top, 'син', 2, 'S'),
    topM: await createVariant(top, 'син', 2, 'M'),
    bottomS: await createVariant(bottom, 'черен', 2, 'S'),
    bottomM: await createVariant(bottom, 'черен', 2, 'M'),
  };

  const { data: edition, error } = await db
    .from('editions')
    .insert({
      slug: box.slug,
      name: `Тест кутия ${unique}`,
      is_active: true,
      modes: ['self_pick'],
      tiers: ['standard', 'premium'],
    })
    .select('id')
    .single();
  expect(error).toBeNull();
  box.editionId = edition!.id;

  const { error: slotsError } = await db.from('edition_slots').insert([
    { edition_id: box.editionId, tier: 'standard', category_id: snacksCategoryId, quantity: 2, sort_order: 0 },
    { edition_id: box.editionId, tier: 'premium', category_id: snacksCategoryId, quantity: 2, sort_order: 0 },
    { edition_id: box.editionId, tier: 'premium', category_id: clothesCategoryId, quantity: 1, sort_order: 1 },
  ]);
  expect(slotsError).toBeNull();

  return box;
}

/** Variants cannot be deleted (they have history), so the test data is switched off instead. */
async function cleanUp(box: Box) {
  await db.from('editions').delete().eq('id', box.editionId);
  await db.from('inventory_categories').update({ is_active: false }).in('id', [box.snacksCategoryId, box.clothesCategoryId]);
}

const variantIds = (box: Box) => [box.a1, box.a2, box.b1, box.topS, box.topM, box.bottomS, box.bottomM];

async function stockOf(ids: string[]): Promise<Record<string, number>> {
  const { data, error } = await db.from('inventory_variants').select('id, quantity').in('id', ids);
  expect(error).toBeNull();
  return Object.fromEntries(data!.map((v) => [v.id, v.quantity as number]));
}

async function movementCount(ids: string[]): Promise<number> {
  const { count, error } = await db
    .from('inventory_movements')
    .select('id', { count: 'exact', head: true })
    .in('variant_id', ids);
  expect(error).toBeNull();
  return count ?? 0;
}

async function reservationsOf(box: Box) {
  const { data, error } = await db
    .from('inventory_reservations')
    .select('*')
    .eq('edition_id', box.editionId)
    .order('created_at', { ascending: true });
  expect(error).toBeNull();
  return data!;
}

function reserve(
  visitor: APIRequestContext,
  box: Box,
  body: { tier: string; sizeUpper?: string; sizeLower?: string; items: Array<[string, number]> },
): Promise<APIResponse> {
  return visitor.post(`/api/editions/${box.slug}/reservation`, {
    data: {
      tier: body.tier,
      sizeUpper: body.sizeUpper,
      sizeLower: body.sizeLower,
      items: body.items.map(([variantId, quantity]) => ({ variantId, quantity })),
    },
  });
}

interface StorefrontJson {
  edition: { slug: string; tiers: string[] };
  tiers: Array<{ tier: string; boxType: string; needsSizes: boolean; slots: Array<{ quantity: number }> }>;
  categories: Array<{
    products: Array<{ name: string; variants: Array<Record<string, unknown> & { id: string; available: number }> }>;
  }>;
}

async function availabilityOf(visitor: APIRequestContext, box: Box): Promise<Record<string, number>> {
  const response = await visitor.get(`/api/editions/${box.slug}`);
  expect(response.status()).toBe(200);
  const json = (await response.json()) as StorefrontJson;
  const result: Record<string, number> = {};
  for (const category of json.categories) {
    for (const product of category.products) {
      for (const variant of product.variants) result[variant.id] = variant.available;
    }
  }
  return result;
}

test.describe('edition storefront data', () => {
  test('returns both tiers, sizes and no stock numbers; 404 for unknown, inactive or unfillable boxes', async ({ visitor }) => {
    const box = await createBox();
    const guest = await visitor();
    try {
      const response = await guest.get(`/api/editions/${box.slug}`);
      expect(response.status()).toBe(200);
      expect(response.headers()['cache-control']).toBe('no-store');
      const json = (await response.json()) as StorefrontJson;

      expect(json.tiers.map((t) => t.tier)).toEqual(['standard', 'premium']);
      expect(json.tiers.find((t) => t.tier === 'standard')!.needsSizes).toBe(false);
      expect(json.tiers.find((t) => t.tier === 'premium')!.needsSizes).toBe(true);
      expect(json.tiers.find((t) => t.tier === 'premium')!.boxType).toBe('onetime-premium');
      expect(json.tiers.find((t) => t.tier === 'standard')!.slots).toHaveLength(1);
      expect(json.tiers.find((t) => t.tier === 'premium')!.slots).toHaveLength(2);

      const variants = json.categories.flatMap((c) => c.products.flatMap((p) => p.variants));
      expect(variants).toHaveLength(7);
      for (const variant of variants) {
        expect(variant).not.toHaveProperty('quantity');
        expect(variant).not.toHaveProperty('reserved');
      }
      expect(variants.find((v) => v.id === box.topS)!.size).toBe('S');
      expect(variants.find((v) => v.id === box.a1)!.available).toBe(1);
      expect(JSON.stringify(json)).not.toMatch(/reserv|token/i);

      expect((await guest.get('/api/editions/does-not-exist-' + uniqueSuffix())).status()).toBe(404);

      // A sold-out variant is still listed, as available 0
      const other = await visitor();
      expect((await reserve(other, box, { tier: 'standard', items: [[box.a1, 1], [box.b1, 1]] })).status()).toBe(201);
      expect((await availabilityOf(guest, box))[box.a1]).toBe(0);

      // A category that is switched off makes the premium tier unfillable
      await db.from('inventory_categories').update({ is_active: false }).eq('id', box.clothesCategoryId);
      const withoutPremium = (await (await guest.get(`/api/editions/${box.slug}`)).json()) as StorefrontJson;
      expect(withoutPremium.tiers.map((t) => t.tier)).toEqual(['standard']);
      expect(withoutPremium.edition.tiers).toEqual(['standard']);
      const refused = await reserve(guest, box, { tier: 'premium', sizeUpper: 'S', sizeLower: 'S', items: [[box.a2, 2], [box.topS, 1]] });
      expect(refused.status()).toBe(400);
      expect((await refused.json()).error).toBe('Тази кутия в момента не е достъпна.');
      await db.from('inventory_categories').update({ is_active: true }).eq('id', box.clothesCategoryId);

      // Switched off: not found
      await db.from('editions').update({ is_active: false }).eq('id', box.editionId);
      const off = await guest.get(`/api/editions/${box.slug}`);
      expect(off.status()).toBe(404);
      expect((await off.json()).error).toBe('Тази кутия не е намерена.');
    } finally {
      await cleanUp(box);
    }
  });
});

test.describe('reservations', () => {
  test('a box that is not complete or not valid is refused and nothing is reserved', async ({ visitor }) => {
    const box = await createBox();
    const guest = await visitor();
    const refuse = async (
      body: Parameters<typeof reserve>[2],
      message: string,
    ) => {
      const response = await reserve(guest, box, body);
      expect(response.status()).toBe(400);
      expect((await response.json()).error).toBe(message);
    };

    try {
      const incomplete = 'Попълни всички места в кутията.';
      await refuse({ tier: 'standard', items: [[box.a2, 1]] }, incomplete);
      await refuse({ tier: 'standard', items: [[box.a2, 3]] }, incomplete);
      await refuse({ tier: 'standard', items: [[box.a2, 1], [box.a2, 1], [box.b1, 1]] }, incomplete);

      // A garment from a sized category is not a snack
      await refuse({ tier: 'standard', items: [[box.a2, 1], [box.topS, 1]] }, 'Някои от избраните продукти не са достъпни.');
      await refuse({ tier: 'standard', items: [[box.a2, 1], ['00000000-0000-4000-8000-000000000000', 1]] }, 'Някои от избраните продукти не са достъпни.');

      // Premium: both sizes are needed, and a garment must be in its part's size
      const premiumItems: Array<[string, number]> = [[box.a2, 2], [box.topS, 1]];
      await refuse({ tier: 'premium', items: premiumItems }, 'Избери размер за горна и долна част.');
      await refuse({ tier: 'premium', sizeUpper: 'M', items: premiumItems }, 'Избери размер за горна и долна част.');
      await refuse({ tier: 'premium', sizeUpper: 'XXL', sizeLower: 'M', items: premiumItems }, 'Избери размер за горна и долна част.');
      await refuse({ tier: 'premium', sizeUpper: 'M', sizeLower: 'M', items: premiumItems }, 'Избраното облекло не е в твоя размер.');
      // A bottom is checked against the bottom size, not the top size
      await refuse({ tier: 'premium', sizeUpper: 'S', sizeLower: 'M', items: [[box.a2, 2], [box.bottomS, 1]] }, 'Избраното облекло не е в твоя размер.');
      // Two garments in a slot of one
      await refuse({ tier: 'premium', sizeUpper: 'S', sizeLower: 'S', items: [[box.a2, 2], [box.topS, 1], [box.bottomS, 1]] }, 'Попълни всички места в кутията.');

      // Wrong shapes
      for (const data of [
        'not json',
        { tier: 'gold', items: [] },
        { tier: 'standard' },
        { tier: 'standard', items: [{ variantId: box.a2, quantity: 1.5 }] },
        { tier: 'standard', items: [{ variantId: box.a2, quantity: 0 }] },
        { tier: 'standard', items: [{ variantId: 'abc', quantity: 1 }] },
        { tier: 'standard', items: Array.from({ length: 31 }, () => ({ variantId: box.a2, quantity: 1 })) },
      ]) {
        const response = await guest.post(`/api/editions/${box.slug}/reservation`, {
          data,
          headers: typeof data === 'string' ? { 'content-type': 'application/json' } : undefined,
        });
        expect(response.status(), JSON.stringify(data).slice(0, 60)).toBe(400);
        expect((await response.json()).error).toBe('Невалиден формат на заявката.');
      }

      const missing = await guest.post(`/api/editions/nope-${uniqueSuffix()}/reservation`, {
        data: { tier: 'standard', items: [{ variantId: box.a2, quantity: 2 }] },
      });
      expect(missing.status()).toBe(404);

      expect(await reservationsOf(box)).toHaveLength(0);
      expect((await guest.storageState()).cookies.find((c) => c.name === 'ff_box_reservation')).toBeUndefined();
    } finally {
      await cleanUp(box);
    }
  });

  test('a complete box is reserved for 15 minutes without touching stock, and others see it as taken', async ({ visitor }) => {
    const box = await createBox();
    const a = await visitor();
    const b = await visitor();
    const ids = variantIds(box);
    try {
      const stockBefore = await stockOf(ids);
      const movementsBefore = await movementCount(ids);

      const before = Date.now();
      const response = await reserve(a, box, { tier: 'standard', items: [[box.a1, 1], [box.b1, 1]] });
      expect(response.status()).toBe(201);
      const json = await response.json();
      expect(json.tier).toBe('standard');
      expect(json.sizeUpper).toBeNull();
      expect(json.items).toHaveLength(2);
      expect(json.items[0]).toMatchObject({
        variantId: box.a1,
        quantity: 1,
        productName: box.productAName,
        variantLabel: 'едно',
        size: null,
      });
      const expiresIn = Date.parse(json.expiresAt) - before;
      expect(expiresIn).toBeGreaterThan(14 * 60_000);
      expect(expiresIn).toBeLessThan(16 * 60_000);

      const cookie = (await a.storageState()).cookies.find((c) => c.name === 'ff_box_reservation');
      expect(cookie?.httpOnly).toBe(true);
      expect(cookie?.value).toMatch(/^[0-9a-f]{64}$/);

      // Stock and the ledger are untouched
      expect(await stockOf(ids)).toEqual(stockBefore);
      expect(await movementCount(ids)).toBe(movementsBefore);

      // The row: slot snapshot, no product limit
      const [row] = await reservationsOf(box);
      expect(row.id).toBe(json.reservationId);
      expect(row.status).toBe('active');
      expect(row.token).toBe(cookie!.value);
      expect(row.edition_slots).toHaveLength(1);
      expect(row.edition_slots[0]).toMatchObject({ category_id: box.snacksCategoryId, quantity: 2, is_sized: false });
      expect(row.edition_product_ids).toBeNull();

      // Another visitor sees the items as taken; the owner does not
      const others = await availabilityOf(b, box);
      expect(others[box.a1]).toBe(0);
      expect(others[box.b1]).toBe(4);
      expect(others[box.a2]).toBe(5);
      const own = await availabilityOf(a, box);
      expect(own[box.a1]).toBe(1);
      expect(own[box.b1]).toBe(5);
    } finally {
      await cleanUp(box);
    }
  });

  test('the last unit goes to one visitor; a new reservation by the same visitor gives the old items back', async ({ visitor }) => {
    const box = await createBox();
    const a = await visitor();
    const b = await visitor();
    try {
      expect((await reserve(a, box, { tier: 'standard', items: [[box.a1, 1], [box.b1, 1]] })).status()).toBe(201);

      const refused = await reserve(b, box, { tier: 'standard', items: [[box.a1, 1], [box.a2, 1]] });
      expect(refused.status()).toBe(409);
      const refusedJson = await refused.json();
      expect(refusedJson.error).toBe('Някои продукти вече не са налични.');
      expect(refusedJson.soldOut).toEqual([
        { variantId: box.a1, productName: box.productAName, variantLabel: 'едно', size: null },
      ]);
      // B holds nothing, and B's attempt did not take the remaining items of the box
      expect((await reservationsOf(box)).filter((r) => r.status === 'active')).toHaveLength(1);
      expect((await b.storageState()).cookies.find((c) => c.name === 'ff_box_reservation')).toBeUndefined();
      expect((await availabilityOf(b, box))[box.a2]).toBe(5);

      // A changes their mind: different items, the old reservation is released
      expect((await reserve(a, box, { tier: 'standard', items: [[box.a2, 1], [box.b1, 1]] })).status()).toBe(201);
      const rows = await reservationsOf(box);
      expect(rows.filter((r) => r.status === 'active')).toHaveLength(1);
      expect(rows.filter((r) => r.status === 'released')).toHaveLength(1);
      expect((await availabilityOf(b, box))[box.a1]).toBe(1);

      expect((await reserve(b, box, { tier: 'standard', items: [[box.a1, 1], [box.a2, 1]] })).status()).toBe(201);

      // The same visitor can hold the last unit again without being blocked by their own hold
      expect((await reserve(b, box, { tier: 'standard', items: [[box.a1, 1], [box.b1, 1]] })).status()).toBe(201);
    } finally {
      await cleanUp(box);
    }
  });

  test('a failed reservation keeps the visitor’s earlier one', async ({ visitor }) => {
    const box = await createBox();
    const a = await visitor();
    const b = await visitor();
    try {
      expect((await reserve(a, box, { tier: 'standard', items: [[box.a1, 1], [box.b1, 1]] })).status()).toBe(201);
      expect((await reserve(b, box, { tier: 'standard', items: [[box.a2, 1], [box.b1, 1]] })).status()).toBe(201);

      // B now asks for the unit A holds: refused, and B's own reservation stays
      expect((await reserve(b, box, { tier: 'standard', items: [[box.a1, 1], [box.b1, 1]] })).status()).toBe(409);
      const mine = (await reservationsOf(box)).filter((r) => r.status === 'active');
      expect(mine).toHaveLength(2);
    } finally {
      await cleanUp(box);
    }
  });

  test('an expired reservation stops counting without any job', async ({ visitor }) => {
    const box = await createBox();
    const a = await visitor();
    const b = await visitor();
    try {
      expect((await reserve(a, box, { tier: 'standard', items: [[box.a1, 1], [box.b1, 1]] })).status()).toBe(201);
      expect((await availabilityOf(b, box))[box.a1]).toBe(0);

      const { error } = await db
        .from('inventory_reservations')
        .update({ expires_at: new Date(Date.now() - 60_000).toISOString() })
        .eq('edition_id', box.editionId);
      expect(error).toBeNull();

      expect((await availabilityOf(b, box))[box.a1]).toBe(1);
      expect((await reserve(b, box, { tier: 'standard', items: [[box.a1, 1], [box.b1, 1]] })).status()).toBe(201);
      // A coming back with an expired hold gets a new one only if the items are still free
      expect((await reserve(a, box, { tier: 'standard', items: [[box.a1, 1], [box.b1, 1]] })).status()).toBe(409);
    } finally {
      await cleanUp(box);
    }
  });

  test('a premium box is reserved with a garment in the right size', async ({ visitor }) => {
    const box = await createBox();
    const guest = await visitor();
    try {
      const response = await reserve(guest, box, {
        tier: 'premium',
        sizeUpper: 'S',
        sizeLower: 'M',
        items: [[box.a2, 2], [box.topS, 1]],
      });
      expect(response.status()).toBe(201);
      const json = await response.json();
      expect(json.sizeUpper).toBe('S');
      expect(json.sizeLower).toBe('M');

      const [row] = await reservationsOf(box);
      expect(row.size_upper).toBe('S');
      expect(row.size_lower).toBe('M');
      expect(row.edition_slots).toHaveLength(2);

      // A bottom in the bottom size works too
      const second = await reserve(guest, box, {
        tier: 'premium',
        sizeUpper: 'S',
        sizeLower: 'M',
        items: [[box.a2, 2], [box.bottomM, 1]],
      });
      expect(second.status()).toBe(201);
    } finally {
      await cleanUp(box);
    }
  });

  test('an edition with a product list only takes products from it, and its snapshot is stored', async ({ visitor }) => {
    const box = await createBox();
    const guest = await visitor();
    try {
      const { data: variant } = await db.from('inventory_variants').select('product_id').eq('id', box.b1).single();
      await db.from('edition_products').insert({ edition_id: box.editionId, product_id: variant!.product_id });

      const storefront = (await (await guest.get(`/api/editions/${box.slug}`)).json()) as StorefrontJson;
      const names = storefront.categories.flatMap((c) => c.products.map((p) => p.name));
      expect(names).toHaveLength(1);

      const refused = await reserve(guest, box, { tier: 'standard', items: [[box.a2, 2]] });
      expect(refused.status()).toBe(400);
      expect((await refused.json()).error).toBe('Някои от избраните продукти не са достъпни.');

      expect((await reserve(guest, box, { tier: 'standard', items: [[box.b1, 2]] })).status()).toBe(201);
      const [row] = await reservationsOf(box);
      expect(row.edition_product_ids).toEqual([variant!.product_id]);
    } finally {
      await cleanUp(box);
    }
  });

  test('a switched-off edition takes no new reservation', async ({ visitor }) => {
    const box = await createBox();
    const guest = await visitor();
    try {
      await db.from('editions').update({ is_active: false }).eq('id', box.editionId);

      const response = await reserve(guest, box, { tier: 'standard', items: [[box.a2, 2]] });
      expect([400, 409]).toContain(response.status());
      expect((await response.json()).error).toBe('Тази кутия в момента не е достъпна.');

      // The database function refuses too, whatever the caller checked
      const { error } = await db.rpc('reserve_inventory', {
        p_token: 'x'.repeat(64),
        p_edition_id: box.editionId,
        p_tier: 'standard',
        p_size_upper: null,
        p_size_lower: null,
        p_edition_slots: [],
        p_edition_product_ids: null,
        p_items: [{ variant_id: box.a2, quantity: 2 }],
        p_ttl_minutes: 15,
      });
      expect(error?.message).toContain('EDITION_INACTIVE');
      expect(await reservationsOf(box)).toHaveLength(0);
    } finally {
      await cleanUp(box);
    }
  });

  test('a visitor who already holds a box keeps the hold when the edition is switched off', async ({ visitor }) => {
    const box = await createBox();
    const a = await visitor();
    const b = await visitor();
    try {
      expect((await reserve(a, box, { tier: 'standard', items: [[box.a1, 1], [box.b1, 1]] })).status()).toBe(201);
      await db.from('editions').update({ is_active: false }).eq('id', box.editionId);

      // The hold stays (the order phase honours it); others cannot take its items
      const rows = await reservationsOf(box);
      expect(rows.filter((r) => r.status === 'active')).toHaveLength(1);
      expect((await reserve(b, box, { tier: 'standard', items: [[box.a1, 1], [box.b1, 1]] })).status()).toBe(400);
    } finally {
      await cleanUp(box);
    }
  });

  test('releasing gives the items back; releasing without a reservation is fine', async ({ visitor }) => {
    const box = await createBox();
    const a = await visitor();
    const b = await visitor();
    try {
      expect((await b.delete(`/api/editions/${box.slug}/reservation`)).status()).toBe(204);

      expect((await reserve(a, box, { tier: 'standard', items: [[box.a1, 1], [box.b1, 1]] })).status()).toBe(201);
      expect((await availabilityOf(b, box))[box.a1]).toBe(0);

      const released = await a.delete(`/api/editions/${box.slug}/reservation`);
      expect(released.status()).toBe(204);
      const [row] = await reservationsOf(box);
      expect(row.status).toBe('released');
      expect((await availabilityOf(b, box))[box.a1]).toBe(1);

      expect((await a.delete(`/api/editions/${box.slug}/reservation`)).status()).toBe(204);
    } finally {
      await cleanUp(box);
    }
  });

  test('simultaneous reservations of the last unit give it to exactly one', async () => {
    const box = await createBox();
    try {
      const attempts = await Promise.all(
        Array.from({ length: 6 }, (_, index) =>
          db.rpc('reserve_inventory', {
            p_token: `race-${index}-${uniqueSuffix()}`,
            p_edition_id: box.editionId,
            p_tier: 'standard',
            p_size_upper: null,
            p_size_lower: null,
            p_edition_slots: [],
            p_edition_product_ids: null,
            p_items: [{ variant_id: box.a1, quantity: 1 }, { variant_id: box.b1, quantity: 1 }],
            p_ttl_minutes: 15,
          }),
        ),
      );

      expect(attempts.filter((a) => a.error === null)).toHaveLength(1);
      for (const failed of attempts.filter((a) => a.error !== null)) {
        expect(failed.error!.message).toBe(`SOLD_OUT:${box.a1}`);
      }
      expect((await reservationsOf(box)).filter((r) => r.status === 'active')).toHaveLength(1);
    } finally {
      await cleanUp(box);
    }
  });

  test('one visitor cannot make more than 300 requests an hour', async ({ visitor }) => {
    test.setTimeout(180_000);
    const box = await createBox();
    const guest = await visitor();
    try {
      let lastStatus = 0;
      for (let i = 0; i < 300; i += 1) {
        lastStatus = (await guest.delete(`/api/editions/${box.slug}/reservation`)).status();
        if (lastStatus !== 204) break;
      }
      expect(lastStatus).toBe(204);

      const limited = await guest.delete(`/api/editions/${box.slug}/reservation`);
      expect(limited.status()).toBe(429);
      expect((await limited.json()).error).toBe('Твърде много заявки. Моля, опитайте по-късно.');

      const limitedReserve = await reserve(guest, box, { tier: 'standard', items: [[box.a2, 2]] });
      expect(limitedReserve.status()).toBe(429);
    } finally {
      await cleanUp(box);
    }
  });
});

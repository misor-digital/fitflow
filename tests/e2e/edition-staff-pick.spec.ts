import type { APIRequestContext, APIResponse, Page } from '@playwright/test';
import { test as base, expect } from './fixtures';
import { confirmOrder, fillDetailsStep, login, testDb } from './helpers';
import { customer, PASSWORD, staff } from './test-data';
import { generateConfirmationEmail } from '../../lib/email/templates';
import { computeImmediateDeliveryDates } from '../../lib/utils/working-days';
import { todaySofia } from '../../lib/utils/sofia-time';

/**
 * "Остави избора на нас": the customer chooses a tier, sizes and a comment and the
 * order is created WITHOUT items; it holds back capacity per category until staff
 * assign items with "Подреди кутията" (stock is taken then). A waybill cannot be
 * created, and the order cannot ship, before its items are assigned.
 *
 * Every test creates its own categories, products, variants (stock through the
 * record_inventory_movement function) and an active edition with a unique slug, so the
 * hold-back of one test never reaches another. Orders and editions are deleted
 * afterwards (variants cannot be deleted: they have history), categories are switched off.
 */

const db = testDb();

const CONTINUE = 'Продължи към данни за доставка';
const NOT_ASSIGNED = 'Първо подредете съдържанието на кутията.';
const CAPACITY_MESSAGE =
  'За съжаление, в момента не можем да подредим тази кутия в избрания размер. Моля, опитай с друг вид кутия или размер.';
const IMMEDIATE_OPTION = 'Специални кутии (без цикъл)';

const test = base.extend<{ visitor: () => Promise<APIRequestContext> }>({
  visitor: async ({ playwright, baseURL }, provide) => {
    const contexts: APIRequestContext[] = [];
    await provide(async () => {
      const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
      const context = await playwright.request.newContext({
        baseURL,
        extraHTTPHeaders: { 'x-forwarded-for': ip, origin: new URL(baseURL!).origin },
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

const created = { editionIds: [] as string[], categoryIds: [] as string[], userIds: [] as string[] };

test.afterEach(async () => {
  const editionIds = created.editionIds.splice(0);
  const categoryIds = created.categoryIds.splice(0);
  const userIds = created.userIds.splice(0);
  if (editionIds.length > 0) {
    await db.from('orders').delete().in('edition_id', editionIds);
    await db.from('editions').delete().in('id', editionIds);
  }
  if (categoryIds.length > 0) await db.from('inventory_categories').update({ is_active: false }).in('id', categoryIds);
  for (const id of userIds) await db.auth.admin.deleteUser(id);
});

async function createCategory(name: string, isSized = false): Promise<string> {
  const { data, error } = await db
    .from('inventory_categories')
    .insert({ name, is_sized: isSized })
    .select('id')
    .single();
  expect(error).toBeNull();
  created.categoryIds.push(data!.id);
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

interface Shop {
  slug: string;
  name: string;
  editionId: string;
  categoryIds: { snacks: string; accessories: string; clothes: string };
  snacks: string;
  accessories: string;
  clothes: string;
  snackA: string;
  snackB: string;
  accessory: string;
  top: string;
  bottom: string;
  /** Variant ids */
  v: {
    snackA: string;
    snackB: string;
    accessory: string;
    topS: string;
    topM: string;
    bottomM: string;
    bottomL: string;
  };
}

/**
 * An edition with a standard tier (2 snacks + 1 accessory) and a premium tier (the same +
 * 1 garment). Stock: snacks A and B 3 each (or `snackStock`), accessory 3, top "син" in S (2)
 * and M (2), bottom "черен" in M (2) and L (2). There is no garment in XS at all.
 */
async function createShop(
  options: { modes?: Array<'self_pick' | 'staff_pick'>; snackStock?: [number, number] } = {},
): Promise<Shop> {
  const unique = uniqueSuffix();
  const [stockA, stockB] = options.snackStock ?? [3, 3];
  const snacks = `Тест снаксове ${unique}`;
  const accessories = `Тест аксесоари ${unique}`;
  const clothes = `Тест облекло ${unique}`;
  const snacksId = await createCategory(snacks);
  const accessoriesId = await createCategory(accessories);
  const clothesId = await createCategory(clothes, true);

  const shop: Shop = {
    slug: `test-nasha-${unique}`,
    name: `Тест от нас ${unique}`,
    editionId: '',
    categoryIds: { snacks: snacksId, accessories: accessoriesId, clothes: clothesId },
    snacks,
    accessories,
    clothes,
    snackA: `Бар Алфа ${unique}`,
    snackB: `Бар Бета ${unique}`,
    accessory: `Шейкър ${unique}`,
    top: `Горнище ${unique}`,
    bottom: `Клин ${unique}`,
    v: {} as Shop['v'],
  };

  const snackA = await createProduct(snacksId, shop.snackA);
  const snackB = await createProduct(snacksId, shop.snackB);
  const accessory = await createProduct(accessoriesId, shop.accessory);
  const top = await createProduct(clothesId, shop.top, 'top');
  const bottom = await createProduct(clothesId, shop.bottom, 'bottom');

  shop.v = {
    snackA: await createVariant(snackA, '', stockA),
    snackB: await createVariant(snackB, '', stockB),
    accessory: await createVariant(accessory, '', 3),
    topS: await createVariant(top, 'син', 2, 'S'),
    topM: await createVariant(top, 'син', 2, 'M'),
    bottomM: await createVariant(bottom, 'черен', 2, 'M'),
    bottomL: await createVariant(bottom, 'черен', 2, 'L'),
  };

  const { data: edition, error } = await db
    .from('editions')
    .insert({
      slug: shop.slug,
      name: shop.name,
      intro: 'Тестово въведение на кутията.',
      is_active: true,
      modes: options.modes ?? ['self_pick', 'staff_pick'],
      tiers: ['standard', 'premium'],
      delivery_working_days: 3,
    })
    .select('id')
    .single();
  expect(error).toBeNull();
  shop.editionId = edition!.id;
  created.editionIds.push(edition!.id);

  const { error: slotsError } = await db.from('edition_slots').insert([
    { edition_id: shop.editionId, tier: 'standard', category_id: snacksId, quantity: 2, sort_order: 0 },
    { edition_id: shop.editionId, tier: 'standard', category_id: accessoriesId, quantity: 1, sort_order: 1 },
    { edition_id: shop.editionId, tier: 'premium', category_id: snacksId, quantity: 2, sort_order: 0 },
    { edition_id: shop.editionId, tier: 'premium', category_id: accessoriesId, quantity: 1, sort_order: 1 },
    { edition_id: shop.editionId, tier: 'premium', category_id: clothesId, quantity: 1, sort_order: 2 },
  ]);
  expect(slotsError).toBeNull();
  return shop;
}

async function stockOf(variantIds: string[]): Promise<Record<string, number>> {
  const { data, error } = await db.from('inventory_variants').select('id, quantity').in('id', variantIds);
  expect(error).toBeNull();
  return Object.fromEntries(data!.map((v) => [v.id, v.quantity as number]));
}

/** What staff-pick orders hold back in the shop's categories, by category id (absent = nothing). */
async function holdbackOf(shop: Shop): Promise<Record<string, number>> {
  const { data, error } = await db.rpc('inventory_category_holdback');
  expect(error).toBeNull();
  const ours = new Set(Object.values(shop.categoryIds));
  const rows = (data ?? []) as Array<{ category_id: string; held: number }>;
  return Object.fromEntries(
    rows.filter((row) => ours.has(row.category_id)).map((row) => [row.category_id, row.held]),
  );
}

async function movementsOf(orderId: string) {
  const { data, error } = await db.from('inventory_movements').select('*').eq('order_id', orderId).order('seq');
  expect(error).toBeNull();
  return data!;
}

async function itemsOf(orderId: string) {
  const { data, error } = await db.from('order_items').select('*').eq('order_id', orderId);
  expect(error).toBeNull();
  return data!;
}

async function staffUserId(): Promise<string> {
  const { data, error } = await db.auth.admin.listUsers({ perPage: 1000 });
  expect(error).toBeNull();
  return data.users.find((u) => u.email === staff.email)!.id;
}

// ---------------------------------------------------------------------------
// Placing orders through the API (a visitor with their own cookie jar and IP)
// ---------------------------------------------------------------------------

const address = {
  label: '',
  firstName: 'Гергана',
  lastName: 'Гостева',
  phone: '0888123456',
  city: 'София',
  postalCode: '1000',
  streetAddress: 'ул. Тестова 1',
  buildingEntrance: '',
  floor: '',
  apartment: '',
  deliveryNotes: '',
  isDefault: false,
};

function staffPickBody(shop: Pick<Shop, 'slug'>, tier: 'standard' | 'premium', extra: Record<string, unknown> = {}) {
  return {
    firstName: 'Гергана',
    lastName: 'Гостева',
    email: `gergana.${uniqueSuffix()}@fitflow.test`,
    phone: '0888123456',
    isGuest: true,
    deliveryMethod: 'address',
    address,
    boxType: tier === 'premium' ? 'onetime-premium' : 'onetime-standard',
    orderType: 'immediate-staff-pick',
    editionSlug: shop.slug,
    ...(tier === 'premium' ? { sizes: { upper: 'M', lower: 'L' } } : {}),
    ...extra,
  };
}

function placeStaffPick(
  visitor: APIRequestContext,
  shop: Pick<Shop, 'slug'>,
  tier: 'standard' | 'premium',
  extra: Record<string, unknown> = {},
): Promise<APIResponse> {
  return visitor.post('/api/order', { data: staffPickBody(shop, tier, extra) });
}

async function orderStaffPick(
  visitor: APIRequestContext,
  shop: Pick<Shop, 'slug'>,
  tier: 'standard' | 'premium',
  extra: Record<string, unknown> = {},
): Promise<{ orderId: string; orderNumber: string }> {
  const response = await placeStaffPick(visitor, shop, tier, extra);
  expect(response.status(), await response.text()).toBe(201);
  const body = await response.json();
  return { orderId: body.orderId as string, orderNumber: body.orderNumber as string };
}

/** The items of a standard box: both snacks and the accessory. */
function standardItems(shop: Shop) {
  return [shop.v.snackA, shop.v.snackB, shop.v.accessory].map((variantId) => ({ variantId, quantity: 1 }));
}

// ---------------------------------------------------------------------------
// Moving around the edition page and the admin
// ---------------------------------------------------------------------------

const section = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const tierCard = (page: Page, label: 'Стандартна' | 'Премиум') =>
  page.getByRole('button', { name: new RegExp(`^${label}`) });
const modeCard = (page: Page, label: 'Избери сам' | 'Остави избора на нас') =>
  page.getByRole('button', { name: new RegExp(`^${label}`) });
const MODE_HEADING = 'Как да подредим кутията?';

async function openEdition(page: Page, shop: Pick<Shop, 'slug' | 'name'>) {
  await page.goto(`/box/special/${shop.slug}`);
  await expect(page.getByRole('heading', { level: 1, name: shop.name })).toBeVisible();
}

async function chooseSizes(page: Page, upper: string, lower: string) {
  await page.getByRole('group', { name: 'Горна част', exact: true }).getByRole('button', { name: upper, exact: true }).click();
  await page.getByRole('group', { name: 'Долна част', exact: true }).getByRole('button', { name: lower, exact: true }).click();
}

async function showOrder(page: Page, orderNumber: string) {
  await page.goto(`/admin/orders?cycleId=immediate&search=${encodeURIComponent(orderNumber)}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Поръчки' })).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: orderNumber });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: /Детайли/ }).click();
  return page.getByRole('region', { name: 'Съдържание на кутията' });
}

test.describe('"Остави избора на нас": the customer side', () => {
  test('customer messages show only for their tier and way of ordering, on the page and at checkout', async ({ page }) => {
    const shop = await createShop();
    const both = 'Възможна замяна на размер до 05.01.2027.';
    const checkoutOnly = `Тест само при поръчката ${uniqueSuffix()}`;
    const { error } = await db.from('edition_messages').insert([
      {
        edition_id: shop.editionId,
        body: both,
        tiers: ['premium'],
        modes: ['self_pick', 'staff_pick'],
        show_on_page: true,
        show_in_checkout: true,
        show_in_email: true,
        sort_order: 0,
      },
      {
        edition_id: shop.editionId,
        body: checkoutOnly,
        tiers: ['premium'],
        modes: ['staff_pick'],
        show_on_page: false,
        show_in_checkout: true,
        show_in_email: false,
        sort_order: 1,
      },
    ]);
    expect(error).toBeNull();
    const note = (text: string) => page.getByRole('note').filter({ hasText: text });

    await openEdition(page, shop);
    await modeCard(page, 'Избери сам').click();
    // No tier yet, then a tier the message is not for
    await expect(tierCard(page, 'Стандартна')).toBeVisible();
    await expect(note(both)).toHaveCount(0);
    await tierCard(page, 'Стандартна').click();
    await expect(note(both)).toHaveCount(0);

    await tierCard(page, 'Премиум').click();
    await expect(note(both)).toBeVisible();
    await expect(note(checkoutOnly)).toHaveCount(0);

    await modeCard(page, 'Остави избора на нас').click();
    await expect(modeCard(page, 'Остави избора на нас')).toHaveAttribute('aria-pressed', 'true');
    await expect(note(both)).toBeVisible();
    await expect(note(checkoutOnly)).toHaveCount(0);

    await chooseSizes(page, 'M', 'L');
    await fillDetailsStep(page, {
      guestEmail: `gost.saobshtenie.${uniqueSuffix()}@fitflow.test`,
      open: () => page.getByRole('button', { name: CONTINUE }).click(),
    });
    await expect(page.locator('main')).toContainText(`${shop.name} – Премиум`);
    await expect(note(both)).toBeVisible();
    await expect(note(checkoutOnly)).toBeVisible();
  });
  test('a guest orders a premium box with sizes and a comment: no items, no stock taken, capacity held back', async ({ page }) => {
    const shop = await createShop();
    const email = `gost.nasha.${uniqueSuffix()}@fitflow.test`;
    const comment = 'Без лактоза';

    await openEdition(page, shop);

    // The way of ordering is chosen first; nothing else is shown before that
    await expect(page.getByRole('heading', { level: 2, name: MODE_HEADING })).toBeVisible();
    await expect(modeCard(page, 'Избери сам')).toContainText('Подреди кутията сам от наличните продукти.');
    await expect(modeCard(page, 'Остави избора на нас')).toContainText('Ние ще подберем продуктите за теб.');
    await expect(tierCard(page, 'Премиум')).toHaveCount(0);

    await modeCard(page, 'Остави избора на нас').click();
    await expect(modeCard(page, 'Остави избора на нас')).toHaveAttribute('aria-pressed', 'true');
    await tierCard(page, 'Премиум').click();
    await expect(tierCard(page, 'Премиум')).toHaveAttribute('aria-pressed', 'true');

    // Sizes for the clothing, the comment with its help text, and no product sections
    await expect(page.getByRole('button', { name: CONTINUE })).toBeDisabled();
    await chooseSizes(page, 'M', 'L');
    await page.getByLabel('Коментар (по желание)').fill(comment);
    await expect(page.getByText('Ако имаш алергии или продукти, които не искаш, напиши ги тук.')).toBeVisible();
    await expect(section(page, shop.snacks)).toHaveCount(0);
    await expect(section(page, shop.clothes)).toHaveCount(0);
    await expect(page.getByText(/Продуктите са запазени/)).toHaveCount(0);

    await fillDetailsStep(page, {
      guestEmail: email,
      open: () => page.getByRole('button', { name: CONTINUE }).click(),
    });

    // The confirmation step: the box, that we pick, sizes, comment and the promise; no countdown
    const main = page.locator('main');
    await expect(main).toContainText(`${shop.name} – Премиум`);
    await expect(main).toContainText('Ще подберем продуктите специално за теб.');
    await expect(main).toContainText('Горна: M');
    await expect(main).toContainText('Долна: L');
    await expect(main).toContainText(`Коментар: ${comment}`);
    await expect(main).toContainText('Ще получиш кутията до 3 работни дни след поръчката.');
    await expect(main).not.toContainText(/Продуктите са запазени/);

    const orderNumber = await confirmOrder(page);

    const { data: order, error } = await db.from('orders').select('*').eq('order_number', orderNumber).single();
    expect(error).toBeNull();
    const { deliverBy, shipBy } = computeImmediateDeliveryDates(todaySofia(), 3);
    expect(order).toMatchObject({
      order_type: 'immediate-staff-pick',
      box_type: 'onetime-premium',
      status: 'pending',
      customer_email: email,
      size_upper: 'M',
      size_lower: 'L',
      additional_notes: comment,
      delivery_cycle_id: null,
      wants_personalization: false,
      edition_id: shop.editionId,
      ship_by_date: shipBy,
      deliver_by_date: deliverBy,
    });
    expect(order!.edition_product_ids).toBeNull();
    expect(order!.edition_slots).toEqual([
      { category_id: shop.categoryIds.snacks, category_name: shop.snacks, quantity: 2, is_sized: false },
      { category_id: shop.categoryIds.accessories, category_name: shop.accessories, quantity: 1, is_sized: false },
      { category_id: shop.categoryIds.clothes, category_name: shop.clothes, quantity: 1, is_sized: true },
    ]);

    // No items, no stock taken; the slots' capacity is held back
    expect(await itemsOf(order!.id)).toHaveLength(0);
    expect(await movementsOf(order!.id)).toHaveLength(0);
    expect(await stockOf(Object.values(shop.v))).toEqual({
      [shop.v.snackA]: 3,
      [shop.v.snackB]: 3,
      [shop.v.accessory]: 3,
      [shop.v.topS]: 2,
      [shop.v.topM]: 2,
      [shop.v.bottomM]: 2,
      [shop.v.bottomL]: 2,
    });
    expect(await holdbackOf(shop)).toEqual({
      [shop.categoryIds.snacks]: 2,
      [shop.categoryIds.accessories]: 1,
      [shop.categoryIds.clothes]: 1,
    });

    const { data: history } = await db.from('order_status_history').select('*').eq('order_id', order!.id);
    expect(history).toHaveLength(1);
    expect(history![0]).toMatchObject({ from_status: null, to_status: 'pending' });
  });

  test('an edition that only offers "Остави избора на нас" hides the choice of mode', async ({ page }) => {
    const shop = await createShop({ modes: ['staff_pick'] });

    await openEdition(page, shop);
    await expect(tierCard(page, 'Стандартна')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: MODE_HEADING })).toHaveCount(0);
    await expect(modeCard(page, 'Избери сам')).toHaveCount(0);
    await expect(page.getByText('Ако имаш алергии или продукти, които не искаш, напиши ги тук.')).toBeVisible();
    await expect(section(page, shop.snacks)).toHaveCount(0);

    // Standard has no clothing: the tier alone is enough
    await tierCard(page, 'Стандартна').click();
    await expect(page.getByRole('button', { name: CONTINUE })).toBeEnabled();
  });

  test('the Christmas box shows both ways to order and, for "Остави избора на нас", no product sections', async ({ page }) => {
    await page.goto('/box/special/koleda');
    await expect(page.getByRole('heading', { level: 2, name: MODE_HEADING })).toBeVisible();
    await expect(modeCard(page, 'Избери сам')).toBeVisible();
    await expect(modeCard(page, 'Остави избора на нас')).toBeVisible();

    await modeCard(page, 'Остави избора на нас').click();
    await expect(tierCard(page, 'Стандартна')).toBeVisible();
    await tierCard(page, 'Премиум').click();
    await expect(page.getByRole('heading', { level: 2, name: 'Твоят размер' })).toBeVisible();
    await expect(page.getByLabel('Коментар (по желание)')).toBeVisible();
    await expect(page.getByText('Ако имаш алергии или продукти, които не искаш, напиши ги тук.')).toBeVisible();
    for (const category of ['Добавки', 'Спортен аксесоар', 'Протеин и здравословни снакове', 'Облекло']) {
      await expect(section(page, category)).toHaveCount(0);
    }
  });

  test('when the capacity is gone the tier is disabled as „Изчерпано“, and a second order is refused', async ({ page, visitor }) => {
    // Both snacks have 1 unit: one standard staff-pick order (2 snacks) takes all the capacity
    const shop = await createShop({ snackStock: [1, 1] });
    await orderStaffPick(await visitor(), shop, 'standard');

    const second = await placeStaffPick(await visitor(), shop, 'standard');
    expect(second.status()).toBe(409);
    expect((await second.json()).error).toBe(CAPACITY_MESSAGE);
    const { data: orders } = await db.from('orders').select('id').eq('edition_id', shop.editionId);
    expect(orders).toHaveLength(1);

    await openEdition(page, shop);
    await modeCard(page, 'Остави избора на нас').click();
    await expect(tierCard(page, 'Стандартна')).toBeDisabled();
    await expect(tierCard(page, 'Стандартна')).toContainText('Изчерпано');
    await expect(tierCard(page, 'Премиум')).toBeDisabled();
    await expect(page.getByRole('button', { name: CONTINUE })).toBeDisabled();

    // The same stock cannot be reserved for "Избери сам" either: the page says which items are gone
    await modeCard(page, 'Избери сам').click();
    await tierCard(page, 'Стандартна').click();
    await page.getByRole('region', { name: shop.snacks, exact: true }).getByRole('group', { name: shop.snackA, exact: true }).getByRole('button', { name: 'Избери', exact: true }).click();
    await page.getByRole('region', { name: shop.snacks, exact: true }).getByRole('group', { name: shop.snackB, exact: true }).getByRole('button', { name: 'Избери', exact: true }).click();
    await page.getByRole('region', { name: shop.accessories, exact: true }).getByRole('group', { name: shop.accessory, exact: true }).getByRole('button', { name: 'Избери', exact: true }).click();
    await page.getByRole('button', { name: CONTINUE }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Някои продукти току-що бяха изчерпани' })).toBeVisible();
  });

  test('one eligible and one ineligible unit are promised once: the second one-unit order is refused', async ({ page, visitor }) => {
    // The edition takes only product E; product X is in the same category but not on its list
    const unique = uniqueSuffix();
    const categoryId = await createCategory(`Тест ограничение ${unique}`);
    const eligible = await createProduct(categoryId, `Допустим ${unique}`);
    const ineligible = await createProduct(categoryId, `Недопустим ${unique}`);
    await createVariant(eligible, '', 1);
    await createVariant(ineligible, '', 1);
    const limited = { slug: `test-limit-${unique}`, name: `Тест ограничена ${unique}` };
    const { data: edition, error } = await db
      .from('editions')
      .insert({
        slug: limited.slug,
        name: limited.name,
        is_active: true,
        modes: ['staff_pick'],
        tiers: ['standard'],
        delivery_working_days: 3,
      })
      .select('id')
      .single();
    expect(error).toBeNull();
    created.editionIds.push(edition!.id);
    const { error: slotError } = await db
      .from('edition_slots')
      .insert({ edition_id: edition!.id, tier: 'standard', category_id: categoryId, quantity: 1, sort_order: 0 });
    expect(slotError).toBeNull();
    const { error: productError } = await db
      .from('edition_products')
      .insert({ edition_id: edition!.id, product_id: eligible });
    expect(productError).toBeNull();

    // The page offers the tier while the one eligible unit is free ...
    await openEdition(page, limited);
    await expect(tierCard(page, 'Стандартна')).toBeEnabled();

    await orderStaffPick(await visitor(), limited, 'standard');

    // ... the category still holds two units in total, but the only eligible one is promised
    const second = await placeStaffPick(await visitor(), limited, 'standard');
    expect(second.status()).toBe(409);
    expect((await second.json()).error).toBe(CAPACITY_MESSAGE);
    const { data: orders } = await db.from('orders').select('id').eq('edition_id', edition!.id);
    expect(orders).toHaveLength(1);

    await openEdition(page, limited);
    await expect(tierCard(page, 'Стандартна')).toBeDisabled();
    await expect(tierCard(page, 'Стандартна')).toContainText('Изчерпано');
  });

  test('switching releases the hold even after an edit cleared it locally, and the tier is available again', async ({ page }) => {
    // Exactly one box of snacks: while the customer holds it, "Остави избора на нас" is sold out
    const shop = await createShop({ snackStock: [1, 1] });

    await openEdition(page, shop);
    await modeCard(page, 'Избери сам').click();
    await tierCard(page, 'Стандартна').click();
    const pick = (category: string, product: string) =>
      section(page, category).getByRole('group', { name: product, exact: true }).getByRole('button', { name: 'Избери', exact: true }).click();
    await pick(shop.snacks, shop.snackA);
    await pick(shop.snacks, shop.snackB);
    await pick(shop.accessories, shop.accessory);
    await page.getByRole('button', { name: CONTINUE }).click();
    await page.waitForURL((url) => url.pathname === '/order');

    const { data: held } = await db.from('inventory_reservations').select('id, status').eq('edition_id', shop.editionId);
    expect(held).toHaveLength(1);
    expect(held![0].status).toBe('active');

    // Back on the page an edit (another tier and back) clears the local reservation fields,
    // but the hold on the server lives on
    await openEdition(page, shop);
    await tierCard(page, 'Премиум').click();
    await tierCard(page, 'Стандартна').click();
    await expect(tierCard(page, 'Стандартна')).toHaveAttribute('aria-pressed', 'true');
    const { data: stillHeld } = await db.from('inventory_reservations').select('status').eq('id', held![0].id).single();
    expect(stillHeld!.status).toBe('active');

    page.once('dialog', (dialog) => dialog.accept());
    await modeCard(page, 'Остави избора на нас').click();
    await expect(modeCard(page, 'Остави избора на нас')).toHaveAttribute('aria-pressed', 'true');

    await expect.poll(async () => {
      const { data } = await db.from('inventory_reservations').select('status').eq('id', held![0].id).single();
      return data!.status;
    }).toBe('released');

    // The availability was read again after the release: the tier is not shown as sold out
    await expect(tierCard(page, 'Стандартна')).toBeEnabled();
    await expect(tierCard(page, 'Стандартна')).not.toContainText('Изчерпано');
    await expect(tierCard(page, 'Стандартна')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: CONTINUE })).toBeEnabled();
  });

  test('an edition that became staff-pick only releases the visitor\'s old hold when the page opens', async ({ page }) => {
    const shop = await createShop({ snackStock: [1, 1] });

    await openEdition(page, shop);
    await modeCard(page, 'Избери сам').click();
    await tierCard(page, 'Стандартна').click();
    const pick = (category: string, product: string) =>
      section(page, category).getByRole('group', { name: product, exact: true }).getByRole('button', { name: 'Избери', exact: true }).click();
    await pick(shop.snacks, shop.snackA);
    await pick(shop.snacks, shop.snackB);
    await pick(shop.accessories, shop.accessory);
    await page.getByRole('button', { name: CONTINUE }).click();
    await page.waitForURL((url) => url.pathname === '/order');

    const { data: held } = await db.from('inventory_reservations').select('id, status').eq('edition_id', shop.editionId);
    expect(held).toHaveLength(1);
    expect(held![0].status).toBe('active');

    // Staff remove "Избери сам" from the edition while the customer holds the last box
    const { error } = await db.from('editions').update({ modes: ['staff_pick'] }).eq('id', shop.editionId);
    expect(error).toBeNull();

    // Back on the page there is no mode card to click: the hold is released by the page itself
    await openEdition(page, shop);
    await expect(modeCard(page, 'Избери сам')).toHaveCount(0);
    await expect.poll(async () => {
      const { data } = await db.from('inventory_reservations').select('status').eq('id', held![0].id).single();
      return data!.status;
    }).toBe('released');

    // The availability was read again after the release: the tier is not sold out
    await tierCard(page, 'Стандартна').click();
    await expect(tierCard(page, 'Стандартна')).toBeEnabled();
    await expect(tierCard(page, 'Стандартна')).not.toContainText('Изчерпано');
    await expect(page.getByRole('button', { name: CONTINUE })).toBeEnabled();
  });

  test('releasing without a cookie answers at once and does not use the reservation quota', async ({ playwright, baseURL }) => {
    const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
    const guest = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { 'x-forwarded-for': ip, origin: new URL(baseURL!).origin },
    });
    try {
      const response = await guest.delete('/api/editions/koleda/reservation');
      expect(response.status()).toBe(204);
      const { data } = await db.from('rate_limits').select('key').eq('key', `edition_reserve:${ip}`);
      expect(data).toHaveLength(0);
    } finally {
      await guest.dispose();
    }
  });

  test('opening a staff-pick-only page does not cancel the visitor\'s checkout for another edition', async ({ page }) => {
    const shopA = await createShop();
    const shopB = await createShop({ modes: ['staff_pick'] });
    const email = `gost.dve.${uniqueSuffix()}@fitflow.test`;

    // Tab 1: a self-pick box of edition A is reserved and its checkout is open
    await openEdition(page, shopA);
    await modeCard(page, 'Избери сам').click();
    await tierCard(page, 'Стандартна').click();
    const pick = (category: string, product: string) =>
      section(page, category).getByRole('group', { name: product, exact: true }).getByRole('button', { name: 'Избери', exact: true }).click();
    await pick(shopA.snacks, shopA.snackA);
    await pick(shopA.snacks, shopA.snackB);
    await pick(shopA.accessories, shopA.accessory);
    await page.getByRole('button', { name: CONTINUE }).click();
    await page.waitForURL((url) => url.pathname === '/order');
    const { data: held } = await db.from('inventory_reservations').select('id, status').eq('edition_id', shopA.editionId);
    expect(held).toHaveLength(1);

    // Tab 2 (same cookie): the visitor merely opens the staff-pick-only edition B, whose page
    // releases a hold of its own edition on load
    const other = await page.context().newPage();
    const released = other.waitForResponse(
      (response) => response.request().method() === 'DELETE' && response.url().includes(`/api/editions/${shopB.slug}/reservation`),
    );
    await openEdition(other, shopB);
    expect((await released).status()).toBe(204);
    await tierCard(other, 'Стандартна').click();
    await expect(other.getByRole('button', { name: CONTINUE })).toBeEnabled();

    // A's hold is untouched ...
    const { data: still } = await db.from('inventory_reservations').select('status').eq('id', held![0].id).single();
    expect(still!.status).toBe('active');

    // ... and A's checkout can still be confirmed
    await fillDetailsStep(page, { guestEmail: email, open: async () => {} });
    const orderNumber = await confirmOrder(page);
    const { data: order } = await db.from('orders').select('order_type, edition_id').eq('order_number', orderNumber).single();
    expect(order).toMatchObject({ order_type: 'immediate-self-pick', edition_id: shopA.editionId });
    const { data: used } = await db.from('inventory_reservations').select('status').eq('id', held![0].id).single();
    expect(used!.status).toBe('consumed');
  });

  test('a release answered after the customer left the page does not touch the stored checkout', async ({ page }) => {
    const shop = await createShop({ modes: ['staff_pick'] });
    const email = `gost.zakasnyal.${uniqueSuffix()}@fitflow.test`;
    const storedOrder = () =>
      page.evaluate(() => {
        const raw = sessionStorage.getItem('fitflow-order-storage');
        const state = raw ? JSON.parse(raw).state : {};
        return {
          orderType: state.orderType,
          editionTier: state.editionTier,
          editionItems: state.editionItems,
          boxType: state.boxType,
        };
      });

    // A working staff-pick checkout (the page settles first, then Continue is enabled)
    await openEdition(page, shop);
    await tierCard(page, 'Стандартна').click();
    await expect(page.getByRole('button', { name: CONTINUE })).toBeEnabled();
    await page.getByRole('button', { name: CONTINUE }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
    const before = await storedOrder();
    expect(before).toMatchObject({ orderType: 'immediate-staff-pick', editionTier: 'standard', editionItems: [] });

    // Hold the release the edition page sends when it opens again
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    let seen!: () => void;
    const requested = new Promise<void>((resolve) => {
      seen = resolve;
    });
    await page.route('**/api/editions/*/reservation', async (route) => {
      if (route.request().method() !== 'DELETE') return route.continue();
      seen();
      await gate;
      return route.continue();
    });

    // Back to the edition page (client-side), then forward to the checkout before the answer comes
    await page.goBack();
    await requested;
    await page.goForward();
    await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();

    const answered = page.waitForResponse(
      (response) => response.request().method() === 'DELETE' && response.url().includes(`/api/editions/${shop.slug}/reservation`),
    );
    open();
    expect((await answered).status()).toBe(204);
    await page.waitForTimeout(1000);

    // Nothing changed: the order type, box, tier and items are as they were, and the checkout still works
    expect(await storedOrder()).toEqual(before);
    await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
    await fillDetailsStep(page, { guestEmail: email, open: async () => {} });
    const orderNumber = await confirmOrder(page);
    const { data: order } = await db.from('orders').select('order_type').eq('order_number', orderNumber).single();
    expect(order!.order_type).toBe('immediate-staff-pick');
  });

  test('a release for an edition the visitor holds nothing in answers 204 and does not use the quota', async ({ playwright, baseURL }) => {
    const shopA = await createShop();
    const shopB = await createShop({ modes: ['staff_pick'] });
    const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
    const guest = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { 'x-forwarded-for': ip, origin: new URL(baseURL!).origin },
    });
    const key = `edition_reserve:${ip}`;
    const usedQuota = async () => {
      const { data } = await db.from('rate_limits').select('count').eq('key', key);
      return data!.length === 0 ? 0 : (data![0].count as number);
    };
    try {
      // An unrelated hold: a self-pick box of edition A (one request against the quota)
      const reserved = await guest.post(`/api/editions/${shopA.slug}/reservation`, {
        data: { tier: 'standard', items: standardItems(shopA) },
      });
      expect(reserved.status(), await reserved.text()).toBe(201);
      const before = await usedQuota();
      expect(before).toBe(1);

      // The visitor holds nothing in B, and B's slug may even be unknown: 204, quota untouched
      expect((await guest.delete(`/api/editions/${shopB.slug}/reservation`)).status()).toBe(204);
      expect((await guest.delete('/api/editions/ne-sashtestvuva/reservation')).status()).toBe(204);
      expect(await usedQuota()).toBe(before);
      const { data: held } = await db.from('inventory_reservations').select('status').eq('edition_id', shopA.editionId);
      expect(held![0].status).toBe('active');

      // An actual release is counted
      expect((await guest.delete(`/api/editions/${shopA.slug}/reservation`)).status()).toBe(204);
      expect(await usedQuota()).toBe(before + 1);
      const { data: released } = await db.from('inventory_reservations').select('status').eq('edition_id', shopA.editionId);
      expect(released![0].status).toBe('released');
    } finally {
      await guest.dispose();
    }
  });

  test('with no garment in the customer\'s size the order is refused with the capacity message and nothing is written', async ({ page }) => {
    const shop = await createShop();
    const email = `gost.xs.${uniqueSuffix()}@fitflow.test`;

    await openEdition(page, shop);
    await modeCard(page, 'Остави избора на нас').click();
    await tierCard(page, 'Премиум').click();
    // There are no tops or bottoms in XS at all
    await chooseSizes(page, 'XS', 'XS');
    await fillDetailsStep(page, {
      guestEmail: email,
      open: () => page.getByRole('button', { name: CONTINUE }).click(),
    });

    await page.getByRole('button', { name: 'Потвърждавам поръчката' }).click();
    const alert = page.getByRole('alert').filter({ hasText: CAPACITY_MESSAGE });
    await expect(alert).toBeVisible();

    const { data: byEmail } = await db.from('orders').select('id').eq('customer_email', email);
    expect(byEmail).toHaveLength(0);
    const { data: orders } = await db.from('orders').select('id').eq('edition_id', shop.editionId);
    expect(orders).toHaveLength(0);
    expect(await holdbackOf(shop)).toEqual({});

    // The way back to change the choice
    await alert.getByRole('button', { name: 'Промени избора' }).click();
    await page.waitForURL((url) => url.pathname === `/box/special/${shop.slug}`);
    await expect(tierCard(page, 'Премиум')).toBeVisible();
  });

  test('going back from "Избери сам" to "Остави избора на нас" releases the customer\'s own hold', async ({ page }) => {
    const shop = await createShop();

    await openEdition(page, shop);
    await modeCard(page, 'Избери сам').click();
    await tierCard(page, 'Стандартна').click();
    const pick = (category: string, product: string) =>
      section(page, category).getByRole('group', { name: product, exact: true }).getByRole('button', { name: 'Избери', exact: true }).click();
    await pick(shop.snacks, shop.snackA);
    await pick(shop.snacks, shop.snackB);
    await pick(shop.accessories, shop.accessory);
    await page.getByRole('button', { name: CONTINUE }).click();
    await page.waitForURL((url) => url.pathname === '/order');

    const { data: held } = await db
      .from('inventory_reservations')
      .select('id, status')
      .eq('edition_id', shop.editionId);
    expect(held).toHaveLength(1);
    expect(held![0].status).toBe('active');

    // Back on the edition page the wizard is as it was; switching asks first
    await openEdition(page, shop);
    await expect(modeCard(page, 'Избери сам')).toHaveAttribute('aria-pressed', 'true');
    await expect(section(page, shop.snacks)).toBeVisible();
    let prompt = '';
    page.once('dialog', (dialog) => {
      prompt = dialog.message();
      return dialog.accept();
    });
    await modeCard(page, 'Остави избора на нас').click();

    await expect(modeCard(page, 'Остави избора на нас')).toHaveAttribute('aria-pressed', 'true');
    expect(prompt).toBe('Избраните продукти ще бъдат изчистени. Продължаваш ли?');
    await expect.poll(async () => {
      const { data } = await db.from('inventory_reservations').select('status').eq('id', held![0].id).single();
      return data!.status;
    }).toBe('released');

    // The tier is kept, the product sections are gone
    await expect(tierCard(page, 'Стандартна')).toHaveAttribute('aria-pressed', 'true');
    await expect(section(page, shop.snacks)).toHaveCount(0);
    await expect(page.getByRole('button', { name: CONTINUE })).toBeEnabled();

    // Back to "Избери сам": the products chosen before are chosen again
    await modeCard(page, 'Избери сам').click();
    await expect(section(page, shop.snacks).getByText('2 от 2')).toBeVisible();
    await expect(section(page, shop.accessories).getByText('1 от 1')).toBeVisible();
    await expect(
      section(page, shop.snacks).getByRole('group', { name: shop.snackA, exact: true }).getByRole('button', { name: 'Избрано ✓' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: CONTINUE })).toBeEnabled();
  });

  test('the account order page says staff will choose the items, then lists them once assigned', async ({ page }) => {
    const shop = await createShop();
    await login(page, customer.email);

    const response = await page.request.post('/api/order', {
      data: {
        ...staffPickBody(shop, 'standard'),
        isGuest: false,
        email: customer.email,
        firstName: 'Мария',
        lastName: 'Тестова',
      },
    });
    expect(response.status(), await response.text()).toBe(201);
    const { orderId, orderNumber } = await response.json();

    await page.goto(`/account/orders/${orderNumber}`);
    const contents = page.getByRole('heading', { level: 2, name: 'Съдържание на кутията' });
    await expect(contents).toBeVisible();
    await expect(page.getByText('Ще подберем продуктите специално за теб.')).toBeVisible();

    const { error } = await db.rpc('assign_order_items', {
      p_order_id: orderId,
      p_items: standardItems(shop).map((i) => ({ variant_id: i.variantId, quantity: i.quantity })),
      p_actor: await staffUserId(),
    });
    expect(error).toBeNull();

    await page.reload();
    await expect(page.getByText('Ще подберем продуктите специално за теб.')).toHaveCount(0);
    await expect(page.getByText(shop.snackA)).toBeVisible();
    await expect(page.getByText(shop.accessory)).toBeVisible();
  });
});

test.describe('"Остави избора на нас": the confirmation email', () => {
  test('says we pick the products and shows the sizes and the comment', () => {
    const html = generateConfirmationEmail({
      firstName: 'Гергана',
      lastName: 'Гостева',
      email: 'gergana@fitflow.test',
      boxType: 'onetime-premium',
      boxTypeDisplay: 'Еднократна - Премиум',
      wantsPersonalization: false,
      orderId: 'FF-011226-ABCDEF',
      hasPromoCode: false,
      originalPriceEur: 59.9,
      finalPriceEur: 59.9,
      deliveryMethod: 'address',
      deliveryFeeEur: 7,
      isImmediate: true,
      staffPicks: true,
      editionName: 'Коледна кутия',
      deliveryPromise: 'до 3 работни дни',
      deliverByDate: '2026-12-04',
      sizeUpper: 'M',
      sizeLower: 'L',
      comment: 'Без лактоза',
    });

    expect(html).toContain('🎁 Съдържание на кутията');
    expect(html).toContain('Ще подберем продуктите специално за теб.');
    expect(html).toContain('Размер (горна част):</strong> M');
    expect(html).toContain('Размер (долна част):</strong> L');
    expect(html).toContain('<strong>Коментар:</strong> Без лактоза');
    expect(html).not.toContain('Цикъл:');
  });
});

test.describe('"Остави избора на нас": the staff side', () => {
  test('staff assign the items with „Подреди кутията“: stock is taken, the hold-back is released, once only', async ({ page, visitor }) => {
    const shop = await createShop();
    const { orderId, orderNumber } = await orderStaffPick(await visitor(), shop, 'premium', {
      comment: 'Без лактоза',
    });
    expect(await holdbackOf(shop)).toEqual({
      [shop.categoryIds.snacks]: 2,
      [shop.categoryIds.accessories]: 1,
      [shop.categoryIds.clothes]: 1,
    });

    await login(page, staff.email);
    const pickList = await showOrder(page, orderNumber);
    await expect(pickList.getByText('Продуктите още не са подбрани.')).toBeVisible();
    await expect(pickList.getByRole('button', { name: 'Подреди кутията' })).toBeVisible();

    // A direct request with a top in the wrong size (S) is refused and writes nothing
    const wrongSize = await page.request.post(`/api/admin/order/${orderId}/items`, {
      data: { items: [...standardItems(shop), { variantId: shop.v.topS, quantity: 1 }] },
    });
    expect(wrongSize.status()).toBe(400);
    expect((await wrongSize.json()).error).toBe('Попълнете всички места в кутията.');
    expect(await itemsOf(orderId)).toHaveLength(0);
    expect(await movementsOf(orderId)).toHaveLength(0);

    // The tool: the customer's comment and sizes first, then one section per slot
    await pickList.getByRole('button', { name: 'Подреди кутията' }).click();
    const dialog = page.getByRole('dialog', { name: 'Подреди кутията' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Коментар на клиента:')).toBeVisible();
    await expect(dialog.getByText('Без лактоза')).toBeVisible();
    await expect(dialog.getByText('Горна част: M · Долна част: L')).toBeVisible();
    await expect(dialog.getByRole('heading', { name: `${shop.snacks} — 0 от 2` })).toBeVisible();
    await expect(dialog.getByRole('heading', { name: `${shop.accessories} — 0 от 1` })).toBeVisible();
    await expect(dialog.getByRole('heading', { name: `${shop.clothes} — 0 от 1` })).toBeVisible();

    // Clothing: only a top in M and a bottom in L
    const clothes = dialog.getByRole('region', { name: shop.clothes, exact: true });
    await expect(clothes.getByRole('listitem')).toHaveCount(2);
    await expect(clothes.getByRole('listitem').filter({ hasText: shop.top })).toContainText('Размер: M');
    await expect(clothes.getByRole('listitem').filter({ hasText: shop.bottom })).toContainText('Размер: L');
    await expect(clothes.getByRole('listitem').filter({ hasText: shop.top })).toContainText('Налични: 2');

    // "Запази" waits until every slot is full
    const save = dialog.getByRole('button', { name: 'Запази', exact: true });
    await expect(save).toBeDisabled();
    const add = (name: string) => dialog.getByRole('button', { name: `Добави ${name}`, exact: true });
    await add(shop.snackA).click();
    await add(shop.snackB).click();
    await expect(dialog.getByRole('heading', { name: `${shop.snacks} — 2 от 2` })).toBeVisible();
    // The slot is full: no more can be added to it
    await expect(add(shop.snackA)).toBeDisabled();
    await expect(save).toBeDisabled();
    await add(shop.accessory).click();
    await expect(save).toBeDisabled();
    await add(`${shop.top} – син`).click();
    await expect(save).toBeEnabled();

    let confirmText = '';
    page.once('dialog', (confirm) => {
      confirmText = confirm.message();
      return confirm.accept();
    });
    await save.click();
    await expect(dialog).toHaveCount(0);
    expect(confirmText).toBe('Наличността ще бъде намалена. Продължаваш ли?');

    // The block now shows the pick list
    await expect(pickList.getByText('Продуктите още не са подбрани.')).toHaveCount(0);
    await expect(pickList.getByRole('button', { name: 'Подреди кутията' })).toHaveCount(0);
    await expect(pickList.locator('tbody tr')).toHaveCount(4);
    await expect(pickList.locator('tbody tr').filter({ hasText: shop.top })).toContainText('M');

    const adminId = await staffUserId();
    const items = await itemsOf(orderId);
    expect(items.map((i) => i.variant_id).sort()).toEqual(
      [shop.v.snackA, shop.v.snackB, shop.v.accessory, shop.v.topM].sort(),
    );
    for (const item of items) expect(item).toMatchObject({ source: 'staff', added_by: adminId, quantity: 1 });

    const movements = await movementsOf(orderId);
    expect(movements.map((m) => [m.variant_id, m.delta, m.reason, m.created_by]).sort()).toEqual(
      [
        [shop.v.snackA, -1, 'assignment', adminId],
        [shop.v.snackB, -1, 'assignment', adminId],
        [shop.v.accessory, -1, 'assignment', adminId],
        [shop.v.topM, -1, 'assignment', adminId],
      ].sort(),
    );
    expect(await stockOf([shop.v.snackA, shop.v.snackB, shop.v.accessory, shop.v.topM, shop.v.topS])).toEqual({
      [shop.v.snackA]: 2,
      [shop.v.snackB]: 2,
      [shop.v.accessory]: 2,
      [shop.v.topM]: 1,
      [shop.v.topS]: 2,
    });

    // The hold-back is released: the stock that is left is the only thing that counts
    expect(await holdbackOf(shop)).toEqual({});

    // An order is assigned once
    const again = await page.request.post(`/api/admin/order/${orderId}/items`, {
      data: { items: standardItems(shop) },
    });
    expect(again.status()).toBe(409);
    expect((await again.json()).error).toBe('Тази поръчка не може да бъде подредена.');
    expect(await itemsOf(orderId)).toHaveLength(4);
  });

  test('the assignable list and the API offer only what the order allows', async ({ page, visitor }) => {
    const shop = await createShop();
    const { orderId } = await orderStaffPick(await visitor(), shop, 'premium');
    await login(page, staff.email);

    const response = await page.request.get(`/api/admin/order/${orderId}/assignable`);
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body.sizeUpper).toBe('M');
    expect(body.sizeLower).toBe('L');
    const slots = body.slots as Array<{ categoryId: string; quantity: number; variants: Array<{ variantId: string; available: number }> }>;
    expect(slots.map((s) => [s.categoryId, s.quantity]).sort()).toEqual(
      [
        [shop.categoryIds.snacks, 2],
        [shop.categoryIds.accessories, 1],
        [shop.categoryIds.clothes, 1],
      ].sort(),
    );
    const clothes = slots.find((s) => s.categoryId === shop.categoryIds.clothes)!;
    expect(clothes.variants.map((v) => v.variantId).sort()).toEqual([shop.v.topM, shop.v.bottomL].sort());
    const snacks = slots.find((s) => s.categoryId === shop.categoryIds.snacks)!;
    expect(snacks.variants.map((v) => v.available)).toEqual([3, 3]);

    // An item from another category, a missing slot and an unknown variant are all refused
    const foreign = await page.request.post(`/api/admin/order/${orderId}/items`, {
      data: { items: [...standardItems(shop), { variantId: crypto.randomUUID(), quantity: 1 }] },
    });
    expect(foreign.status()).toBe(400);
    const tooFew = await page.request.post(`/api/admin/order/${orderId}/items`, {
      data: { items: standardItems(shop) },
    });
    expect(tooFew.status()).toBe(400);
    const notAnArray = await page.request.post(`/api/admin/order/${orderId}/items`, { data: { items: 'x' } });
    expect(notAnArray.status()).toBe(400);
    expect(await itemsOf(orderId)).toHaveLength(0);
    expect(await movementsOf(orderId)).toHaveLength(0);
  });

  test('a role that cannot manage the stock sees the order but not „Подреди кутията“, and the API refuses', async ({ page, visitor }) => {
    const shop = await createShop();
    const { orderId, orderNumber } = await orderStaffPick(await visitor(), shop, 'standard');

    const supportEmail = `nasha.support.${uniqueSuffix()}@fitflow.test`;
    const { data: user, error } = await db.auth.admin.createUser({
      email: supportEmail,
      password: PASSWORD,
      email_confirm: true,
    });
    if (error || !user.user) throw error ?? new Error('Could not create the support account.');
    created.userIds.push(user.user.id);
    const { error: profileError } = await db
      .from('user_profiles')
      .update({ user_type: 'staff', staff_role: 'support' })
      .eq('id', user.user.id);
    expect(profileError).toBeNull();

    await login(page, supportEmail);
    const pickList = await showOrder(page, orderNumber);
    await expect(pickList.getByText('Продуктите още не са подбрани.')).toBeVisible();
    await expect(pickList.getByRole('button', { name: 'Подреди кутията' })).toHaveCount(0);

    const post = await page.request.post(`/api/admin/order/${orderId}/items`, {
      data: { items: standardItems(shop) },
    });
    expect(post.status()).toBe(403);
    const get = await page.request.get(`/api/admin/order/${orderId}/assignable`);
    expect(get.status()).toBe(403);
    expect(await itemsOf(orderId)).toHaveLength(0);
  });

  test('before assignment there is no waybill, the dispatch row says so and the order cannot ship', async ({ page, visitor }) => {
    const shop = await createShop();
    const { orderId, orderNumber } = await orderStaffPick(await visitor(), shop, 'standard');
    await login(page, staff.email);

    // The dispatch queue: a badge, the waybill action disabled with the reason
    await page.goto('/admin/dispatch');
    await expect(page.getByRole('heading', { level: 1, name: 'Доставки – Speedy' })).toBeVisible();
    await page.locator('select').first().selectOption({ label: IMMEDIATE_OPTION });
    const row = page.getByRole('row').filter({ hasText: orderNumber });
    await expect(row).toHaveCount(1);
    await expect(row.getByText('Неподредена')).toBeVisible();
    const create = row.getByRole('button', { name: 'Създай', exact: true });
    await expect(create).toBeDisabled();
    await expect(create).toHaveAttribute('title', NOT_ASSIGNED);
    await expect(row.getByRole('checkbox')).toBeDisabled();

    // The API refuses before Speedy is reached
    const single = await page.request.post('/api/admin/speedy/shipment', { data: { orderId } });
    expect(single.status()).toBe(409);
    expect((await single.json()).error).toBe(NOT_ASSIGNED);

    const bulk = await page.request.post('/api/admin/speedy/shipment/bulk', { data: { orderIds: [orderId] } });
    expect(bulk.status()).toBe(200);
    const bulkBody = await bulk.json();
    expect(bulkBody).toMatchObject({ total: 1, created: 0, failed: 1 });
    expect(bulkBody.results[0]).toMatchObject({ orderId, status: 'failed', error: NOT_ASSIGNED });

    const { data: afterWaybill } = await db.from('orders').select('speedy_waybill_id').eq('id', orderId).single();
    expect(afterWaybill!.speedy_waybill_id).toBeNull();

    // pending -> confirmed -> processing is fine; shipped is refused and the order stays processing
    const patch = (status: string) =>
      page.request.patch(`/api/admin/order/${orderId}/status`, { data: { status } });
    expect((await patch('confirmed')).status()).toBe(200);
    expect((await patch('processing')).status()).toBe(200);
    const shipped = await patch('shipped');
    expect(shipped.status()).toBe(409);
    expect((await shipped.json()).error).toBe(NOT_ASSIGNED);

    const bulkStatus = await page.request.patch('/api/admin/order/bulk-status', {
      data: { orderIds: [orderId], status: 'shipped' },
    });
    expect(bulkStatus.status()).toBe(200);
    expect((await bulkStatus.json()).results[0]).toMatchObject({ success: false, error: NOT_ASSIGNED, status: 409 });

    const { data: order } = await db.from('orders').select('status, shipped_at').eq('id', orderId).single();
    expect(order).toMatchObject({ status: 'processing', shipped_at: null });
    // The hold-back is still there: the order was not silently dropped from it
    expect(await holdbackOf(shop)).toMatchObject({ [shop.categoryIds.snacks]: 2 });

    // Once the items are assigned the same step is allowed
    const assign = await page.request.post(`/api/admin/order/${orderId}/items`, {
      data: { items: standardItems(shop) },
    });
    expect(assign.status(), await assign.text()).toBe(200);
    // An assigned order is no longer held back by the guard (Speedy itself is blocked here)
    const bulkAfter = await page.request.post('/api/admin/speedy/shipment/bulk', { data: { orderIds: [orderId] } });
    expect(bulkAfter.status()).toBe(200);
    expect((await bulkAfter.json()).results[0].error).not.toBe(NOT_ASSIGNED);
    expect((await patch('shipped')).status()).toBe(200);
  });

  test('cancelling gives an assigned order\'s stock back, and an unassigned order stops holding capacity', async ({ page, visitor }) => {
    const shop = await createShop();
    await login(page, staff.email);
    const stockIds = [shop.v.snackA, shop.v.snackB, shop.v.accessory];

    // Assigned: the cancellation puts the three items back, with movements
    const assigned = await orderStaffPick(await visitor(), shop, 'standard');
    const assign = await page.request.post(`/api/admin/order/${assigned.orderId}/items`, {
      data: { items: standardItems(shop) },
    });
    expect(assign.status(), await assign.text()).toBe(200);
    expect(await stockOf(stockIds)).toEqual({
      [shop.v.snackA]: 2,
      [shop.v.snackB]: 2,
      [shop.v.accessory]: 2,
    });

    const cancel = await page.request.patch(`/api/admin/order/${assigned.orderId}/status`, {
      data: { status: 'cancelled' },
    });
    expect(cancel.status(), await cancel.text()).toBe(200);
    expect(await stockOf(stockIds)).toEqual({
      [shop.v.snackA]: 3,
      [shop.v.snackB]: 3,
      [shop.v.accessory]: 3,
    });
    const cancellations = (await movementsOf(assigned.orderId)).filter((m) => m.reason === 'cancellation');
    expect(cancellations.map((m) => [m.variant_id, m.delta]).sort()).toEqual(
      stockIds.map((id) => [id, 1]).sort(),
    );

    // Unassigned: the hold-back disappears, no movement is written
    const unassigned = await orderStaffPick(await visitor(), shop, 'standard');
    expect(await holdbackOf(shop)).toEqual({
      [shop.categoryIds.snacks]: 2,
      [shop.categoryIds.accessories]: 1,
    });
    const cancelUnassigned = await page.request.patch(`/api/admin/order/${unassigned.orderId}/status`, {
      data: { status: 'cancelled' },
    });
    expect(cancelUnassigned.status(), await cancelUnassigned.text()).toBe(200);
    expect(await holdbackOf(shop)).toEqual({});
    expect(await movementsOf(unassigned.orderId)).toHaveLength(0);
    expect(await stockOf(stockIds)).toEqual({
      [shop.v.snackA]: 3,
      [shop.v.snackB]: 3,
      [shop.v.accessory]: 3,
    });
  });
});

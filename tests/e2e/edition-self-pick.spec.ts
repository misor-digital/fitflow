import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { confirmOrder, fillDetailsStep, login, testDb } from './helpers';
import { customer, PASSWORD } from './test-data';

/**
 * The "Избери сам" journey of a special box: the edition page and its wizard,
 * the reservation, the details and confirmation steps, the thank-you page and
 * the account order page.
 *
 * Every test creates its own categories, products, variants (stock through the
 * record_inventory_movement function) and an active edition with a unique slug,
 * so parallel tests never share stock. Test data is switched off afterwards
 * (variants cannot be deleted: they have history).
 */

const db = testDb();

const CONTINUE = 'Продължи към данни за доставка';

function uniqueSuffix() {
  return `${Date.now()}${Math.floor(Math.random() * 100000)}`;
}

const created: { editionIds: string[]; categoryIds: string[] } = { editionIds: [], categoryIds: [] };

test.afterEach(async () => {
  const editionIds = created.editionIds.splice(0);
  const categoryIds = created.categoryIds.splice(0);
  if (editionIds.length > 0) await db.from('editions').update({ is_active: false }).in('id', editionIds);
  if (categoryIds.length > 0) await db.from('inventory_categories').update({ is_active: false }).in('id', categoryIds);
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
  snacks: string;
  accessories: string;
  clothes: string;
  /** Product names */
  snackA: string;
  snackB: string;
  /** Only 1 in stock: below the slot's count of 2 */
  snackC: string;
  accessory: string;
  top: string;
  otherTop: string;
  bottom: string;
  /** Variant ids */
  v: {
    snackA: string;
    snackB: string;
    snackC: string;
    accessory: string;
    topS: string;
    topM: string;
    otherTopL: string;
    bottomM: string;
    bottomL: string;
  };
}

async function createEdition(slug: string, name: string, tiers: Array<'standard' | 'premium'>) {
  const { data, error } = await db
    .from('editions')
    .insert({
      slug,
      name,
      intro: 'Тестово въведение на кутията.',
      is_active: true,
      modes: ['self_pick'],
      tiers,
      delivery_working_days: 3,
    })
    .select('id')
    .single();
  expect(error).toBeNull();
  created.editionIds.push(data!.id);
  return data!.id as string;
}

/**
 * An edition with a standard tier (2 snacks + 1 accessory) and a premium tier
 * (the same + 1 garment). Stock: snack A 3, snack B 3, snack C 1, accessory 3; top "син" in
 * S (2) and M (2); another top only in L (2); bottom "черен" in M (2) and L (1).
 */
async function createShop(): Promise<Shop> {
  const unique = uniqueSuffix();
  const snacks = `Тест снаксове ${unique}`;
  const accessories = `Тест аксесоари ${unique}`;
  const clothes = `Тест облекло ${unique}`;
  const snacksId = await createCategory(snacks);
  const accessoriesId = await createCategory(accessories);
  const clothesId = await createCategory(clothes, true);

  const shop: Shop = {
    slug: `test-izbor-${unique}`,
    name: `Тест кутия ${unique}`,
    snacks,
    accessories,
    clothes,
    snackA: `Бар Алфа ${unique}`,
    snackB: `Бар Бета ${unique}`,
    snackC: `Бар Гама ${unique}`,
    accessory: `Шейкър ${unique}`,
    top: `Горнище ${unique}`,
    otherTop: `Тениска ${unique}`,
    bottom: `Клин ${unique}`,
    v: {} as Shop['v'],
  };

  const snackA = await createProduct(snacksId, shop.snackA);
  const snackB = await createProduct(snacksId, shop.snackB);
  const snackC = await createProduct(snacksId, shop.snackC);
  const accessory = await createProduct(accessoriesId, shop.accessory);
  const top = await createProduct(clothesId, shop.top, 'top');
  const otherTop = await createProduct(clothesId, shop.otherTop, 'top');
  const bottom = await createProduct(clothesId, shop.bottom, 'bottom');

  shop.v = {
    snackA: await createVariant(snackA, '', 3),
    snackB: await createVariant(snackB, '', 3),
    snackC: await createVariant(snackC, '', 1),
    accessory: await createVariant(accessory, '', 3),
    topS: await createVariant(top, 'син', 2, 'S'),
    topM: await createVariant(top, 'син', 2, 'M'),
    otherTopL: await createVariant(otherTop, 'бяла', 2, 'L'),
    bottomM: await createVariant(bottom, 'черен', 2, 'M'),
    bottomL: await createVariant(bottom, 'черен', 1, 'L'),
  };

  const editionId = await createEdition(shop.slug, shop.name, ['standard', 'premium']);
  const { error } = await db.from('edition_slots').insert([
    { edition_id: editionId, tier: 'standard', category_id: snacksId, quantity: 2, sort_order: 0 },
    { edition_id: editionId, tier: 'standard', category_id: accessoriesId, quantity: 1, sort_order: 1 },
    { edition_id: editionId, tier: 'premium', category_id: snacksId, quantity: 2, sort_order: 0 },
    { edition_id: editionId, tier: 'premium', category_id: accessoriesId, quantity: 1, sort_order: 1 },
    { edition_id: editionId, tier: 'premium', category_id: clothesId, quantity: 1, sort_order: 2 },
  ]);
  expect(error).toBeNull();
  return shop;
}

async function stockOf(variantIds: string[]): Promise<Record<string, number>> {
  const { data, error } = await db.from('inventory_variants').select('id, quantity').in('id', variantIds);
  expect(error).toBeNull();
  return Object.fromEntries(data!.map((v) => [v.id, v.quantity as number]));
}

// ---------------------------------------------------------------------------
// Moving around the edition page
// ---------------------------------------------------------------------------

const section = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const card = (page: Page, sectionName: string, productName: string) =>
  section(page, sectionName).getByRole('group', { name: productName, exact: true });
const choose = (page: Page, sectionName: string, productName: string) =>
  card(page, sectionName, productName).getByRole('button', { name: 'Избери', exact: true }).click();
const tierCard = (page: Page, label: 'Стандартна' | 'Премиум') =>
  page.getByRole('button', { name: new RegExp(`^${label}`) });

async function openEdition(page: Page, shop: Shop) {
  await page.goto(`/box/special/${shop.slug}`);
  await expect(page.getByRole('heading', { level: 1, name: shop.name })).toBeVisible();
  // The wizard shows once the stored order state is read
  await expect(tierCard(page, 'Стандартна')).toBeVisible();
}

/** Standard box: snack A, snack B, the accessory. */
async function fillStandardBox(page: Page, shop: Shop) {
  await tierCard(page, 'Стандартна').click();
  await expect(tierCard(page, 'Стандартна')).toHaveAttribute('aria-pressed', 'true');
  await choose(page, shop.snacks, shop.snackA);
  await choose(page, shop.snacks, shop.snackB);
  await choose(page, shop.accessories, shop.accessory);
}

async function chooseSizes(page: Page, upper: string, lower: string) {
  await page.getByRole('group', { name: 'Горна част', exact: true }).getByRole('button', { name: upper, exact: true }).click();
  await page.getByRole('group', { name: 'Долна част', exact: true }).getByRole('button', { name: lower, exact: true }).click();
}

function longDate(ymd: string): string {
  return new Date(ymd).toLocaleDateString('bg-BG', {
    timeZone: 'Europe/Sofia',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

test.describe('"Избери сам": special box', () => {
  test('a guest builds a standard box, orders it and gets the delivery date', async ({ page }) => {
    const shop = await createShop();
    const email = `gost.${uniqueSuffix()}@fitflow.test`;
    const comment = 'Моля, без опаковка за подарък.';

    await openEdition(page, shop);
    await fillStandardBox(page, shop);
    await page.getByLabel('Коментар (по желание)').fill(comment);

    await expect(page.getByRole('button', { name: CONTINUE })).toBeEnabled();
    await fillDetailsStep(page, {
      guestEmail: email,
      open: () => page.getByRole('button', { name: CONTINUE }).click(),
    });

    // The confirmation step: the box, its items, the promise and the countdown
    const main = page.locator('main');
    await expect(main).toContainText(`${shop.name} – Стандартна`);
    await expect(main).toContainText(shop.snackA);
    await expect(main).toContainText(shop.snackB);
    await expect(main).toContainText(shop.accessory);
    await expect(main).toContainText(`Коментар: ${comment}`);
    await expect(main).toContainText('Ще получиш кутията до 3 работни дни след поръчката.');
    await expect(main).not.toContainText('Поръчката ти ще бъде изпратена през');
    await expect(main).toContainText(/Продуктите са запазени за теб още \d\d:\d\d\./);

    const orderNumber = await confirmOrder(page);

    const { data: order, error } = await db
      .from('orders')
      .select('id, order_type, delivery_cycle_id, deliver_by_date, ship_by_date, box_type, customer_email, additional_notes, edition_id')
      .eq('order_number', orderNumber)
      .single();
    expect(error).toBeNull();
    expect(order).toMatchObject({
      order_type: 'immediate-self-pick',
      delivery_cycle_id: null,
      box_type: 'onetime-standard',
      customer_email: email,
      additional_notes: comment,
    });
    expect(order!.deliver_by_date).toBeTruthy();
    expect(order!.ship_by_date).toBeTruthy();

    // The thank-you page promises the date saved on the order
    await expect(page.locator('body')).toContainText(
      `Ще получиш кутията до ${longDate(order!.deliver_by_date!)}`,
    );
    // The long date already ends with „г.“: no second full stop
    await expect(page.locator('body')).not.toContainText('г..');

    const { data: items } = await db
      .from('order_items')
      .select('product_name, quantity, variant_id')
      .eq('order_id', order!.id);
    expect(items!.map((i) => i.product_name).sort()).toEqual([shop.accessory, shop.snackA, shop.snackB].sort());
    expect(items!.every((i) => i.quantity === 1)).toBe(true);

    expect(await stockOf([shop.v.snackA, shop.v.snackB, shop.v.accessory])).toEqual({
      [shop.v.snackA]: 2,
      [shop.v.snackB]: 2,
      [shop.v.accessory]: 2,
    });
  });

  test('a box that is not full cannot be continued', async ({ page }) => {
    const shop = await createShop();

    await openEdition(page, shop);
    await expect(page.getByRole('button', { name: CONTINUE })).toBeDisabled();

    // Before a tier is chosen the sections wait for it
    await expect(page.getByText('Първо избери вида кутия').first()).toBeVisible();

    await tierCard(page, 'Стандартна').click();
    await choose(page, shop.snacks, shop.snackA);
    await choose(page, shop.accessories, shop.accessory);

    // One snack is missing
    await expect(section(page, shop.snacks).getByText('1 от 2')).toBeVisible();
    await expect(page.getByRole('button', { name: CONTINUE })).toBeDisabled();

    await choose(page, shop.snacks, shop.snackB);
    await expect(section(page, shop.snacks).getByText('2 от 2')).toBeVisible();
    await expect(page.getByRole('button', { name: CONTINUE })).toBeEnabled();
  });

  test('a slot never holds more than its count and a stepper stops at the stock', async ({ page }) => {
    const shop = await createShop();

    await openEdition(page, shop);
    await tierCard(page, 'Стандартна').click();

    // Snack A has 3 in stock, the slot holds 2: the stepper stops at the slot
    await choose(page, shop.snacks, shop.snackA);
    const snackA = card(page, shop.snacks, shop.snackA);
    await snackA.getByRole('button', { name: 'Увеличи' }).click();
    await expect(section(page, shop.snacks).getByText('2 от 2')).toBeVisible();
    await snackA.getByRole('button', { name: 'Увеличи' }).click();
    await expect(section(page, shop.snacks).getByText('Можеш да избереш до 2')).toBeVisible();
    await expect(section(page, shop.snacks).getByText('2 от 2')).toBeVisible();

    // Another snack does not fit either
    await choose(page, shop.snacks, shop.snackB);
    await expect(section(page, shop.snacks).getByText('2 от 2')).toBeVisible();
    await expect(card(page, shop.snacks, shop.snackB).getByRole('button', { name: 'Избери', exact: true })).toBeVisible();

    // Fewer again
    await snackA.getByRole('button', { name: 'Намали' }).click();
    await expect(section(page, shop.snacks).getByText('1 от 2')).toBeVisible();

    // A snack with 1 in stock: "+" stops at the stock although the slot still has room
    await snackA.getByRole('button', { name: 'Намали' }).click();
    await expect(section(page, shop.snacks).getByText('0 от 2')).toBeVisible();
    const snackC = card(page, shop.snacks, shop.snackC);
    await expect(snackC.getByText('Последна бройка')).toBeVisible();
    // A slot with several places does not show how many units are in stock
    await expect(section(page, shop.snacks).getByText(/Налични/)).toHaveCount(0);
    await choose(page, shop.snacks, shop.snackC);
    await expect(section(page, shop.snacks).getByText('1 от 2')).toBeVisible();
    const more = snackC.getByRole('button', { name: 'Увеличи' });
    await expect(more).toHaveAttribute('aria-disabled', 'true');
    // aria-disabled: Playwright would wait for it to become enabled, so force the click
    await more.click({ force: true });
    await expect(section(page, shop.snacks).getByText('1 от 2')).toBeVisible();
    await expect(snackC.getByText('1', { exact: true })).toBeVisible();
    await expect(section(page, shop.snacks).getByText('Можеш да избереш до 2')).toHaveCount(0);
  });

  test('two visitors compete for the last unit', async ({ page, secondPage }) => {
    const unique = uniqueSuffix();
    const snacks = `Тест последни ${unique}`;
    const contested = `Последно блокче ${unique}`;
    const other = `Друго блокче ${unique}`;
    const snacksId = await createCategory(snacks);
    const contestedProduct = await createProduct(snacksId, contested);
    const otherProduct = await createProduct(snacksId, other);
    const contestedVariant = await createVariant(contestedProduct, '', 1);
    await createVariant(otherProduct, '', 5);
    const slug = `test-posledna-${unique}`;
    const editionId = await createEdition(slug, `Тест надпревара ${unique}`, ['standard']);
    const { error } = await db
      .from('edition_slots')
      .insert({ edition_id: editionId, tier: 'standard', category_id: snacksId, quantity: 1, sort_order: 0 });
    expect(error).toBeNull();

    // Both visitors pick the last unit before either continues
    for (const visitor of [page, secondPage]) {
      await visitor.goto(`/box/special/${slug}`);
      await expect(tierCard(visitor, 'Стандартна')).toBeVisible();
      await tierCard(visitor, 'Стандартна').click();
      await expect(card(visitor, snacks, contested).getByText('Последна бройка')).toBeVisible();
      await choose(visitor, snacks, contested);
      await expect(card(visitor, snacks, contested).getByRole('button', { name: 'Избрано ✓' })).toBeVisible();
    }

    // The first one gets it and reaches the details step
    await page.getByRole('button', { name: CONTINUE }).click();
    await expect(page).toHaveURL(new RegExp(`/order\\?edition=${slug}`));
    await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();

    // The second one is told, stays on the page and the item is gone from the box
    await secondPage.getByRole('button', { name: CONTINUE }).click();
    const notice = secondPage.getByRole('alert').filter({ hasText: 'Някои продукти току-що бяха изчерпани' });
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(contested);
    await expect(secondPage).toHaveURL(new RegExp(`/box/special/${slug}`));
    await expect(card(secondPage, snacks, contested).getByText('Изчерпано')).toBeVisible();
    await expect(card(secondPage, snacks, contested).getByRole('button', { name: 'Избрано ✓' })).toHaveCount(0);
    await expect(secondPage.getByRole('button', { name: CONTINUE })).toBeDisabled();

    // The unit is held for the first visitor, not taken from stock yet
    expect(await stockOf([contestedVariant])).toEqual({ [contestedVariant]: 1 });
  });

  test('premium shows only clothing in the chosen sizes and drops what no longer fits', async ({ page }) => {
    const shop = await createShop();

    await openEdition(page, shop);
    await tierCard(page, 'Премиум').click();

    // The sizes come first; until both are chosen no product is shown
    await expect(page.getByRole('heading', { level: 2, name: 'Твоят размер' })).toBeVisible();
    await expect(page.getByText('Избери размер, за да видиш продуктите.')).toBeVisible();
    await expect(section(page, shop.snacks)).toHaveCount(0);
    await expect(section(page, shop.clothes)).toHaveCount(0);
    await page.getByRole('group', { name: 'Горна част', exact: true }).getByRole('button', { name: 'M', exact: true }).click();
    await expect(section(page, shop.snacks)).toHaveCount(0);

    await chooseSizes(page, 'M', 'L');
    await expect(page.getByText('Избери размер, за да видиш продуктите.')).toHaveCount(0);

    const clothes = section(page, shop.clothes);
    await expect(clothes.getByRole('group', { name: shop.top, exact: true })).toBeVisible();
    await expect(clothes.getByRole('group', { name: shop.bottom, exact: true })).toBeVisible();
    // A top that exists only in L is not shown for a top size M
    await expect(clothes.getByRole('group', { name: shop.otherTop, exact: true })).toHaveCount(0);
    // Only the matching variants
    await expect(clothes.getByRole('button', { name: 'син · M' })).toBeVisible();
    await expect(clothes.getByRole('button', { name: 'син · S' })).toHaveCount(0);
    await expect(clothes.getByRole('button', { name: 'черен · L' })).toBeVisible();
    await expect(clothes.getByRole('button', { name: 'черен · M' })).toHaveCount(0);
    // The last bottom in L
    await expect(card(page, shop.clothes, shop.bottom).getByText('Последна бройка')).toBeVisible();

    await choose(page, shop.clothes, shop.top);
    await expect(clothes.getByText('1 от 1')).toBeVisible();

    // A different top size removes the M top from the box
    await page.getByRole('group', { name: 'Горна част', exact: true }).getByRole('button', { name: 'S', exact: true }).click();
    await expect(clothes.getByText('0 от 1')).toBeVisible();
    await expect(clothes.getByRole('button', { name: 'Избрано ✓' })).toHaveCount(0);
    await expect(clothes.getByRole('button', { name: 'син · S' })).toBeVisible();
  });

  test('switching to standard and back to premium keeps the sizes and the chosen garment', async ({ page }) => {
    const shop = await createShop();

    await openEdition(page, shop);
    await tierCard(page, 'Премиум').click();
    await chooseSizes(page, 'M', 'L');
    await choose(page, shop.clothes, shop.top);
    await choose(page, shop.accessories, shop.accessory);
    await choose(page, shop.snacks, shop.snackA);
    await choose(page, shop.snacks, shop.snackB);

    await tierCard(page, 'Стандартна').click();
    await expect(page.getByRole('heading', { level: 2, name: 'Твоят размер' })).toHaveCount(0);
    await expect(section(page, shop.clothes)).toHaveCount(0);
    await expect(section(page, shop.snacks).getByText('2 от 2')).toBeVisible();
    await expect(section(page, shop.accessories).getByText('1 от 1')).toBeVisible();

    await tierCard(page, 'Премиум').click();
    await expect(page.getByRole('group', { name: 'Горна част', exact: true }).getByRole('button', { name: 'M', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('group', { name: 'Долна част', exact: true }).getByRole('button', { name: 'L', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(section(page, shop.clothes).getByText('1 от 1')).toBeVisible();
    await expect(card(page, shop.clothes, shop.top).getByRole('button', { name: 'Избрано ✓' })).toBeVisible();
    await expect(section(page, shop.snacks).getByText('2 от 2')).toBeVisible();
    await expect(page.getByRole('button', { name: CONTINUE })).toBeEnabled();

    // A new top size is a new choice: the M top does not come back after another round trip
    await page.getByRole('group', { name: 'Горна част', exact: true }).getByRole('button', { name: 'S', exact: true }).click();
    await expect(section(page, shop.clothes).getByText('0 от 1')).toBeVisible();
    await tierCard(page, 'Стандартна').click();
    await tierCard(page, 'Премиум').click();
    await expect(section(page, shop.clothes).getByText('0 от 1')).toBeVisible();
  });

  test('a section or the whole box can be cleared; the tier, sizes and comment stay', async ({ page }) => {
    const shop = await createShop();
    const comment = 'Без ядки, моля.';

    await openEdition(page, shop);
    await tierCard(page, 'Премиум').click();
    await chooseSizes(page, 'M', 'L');
    await expect(page.getByRole('button', { name: 'Изчисти всички продукти' })).toHaveCount(0);
    await choose(page, shop.clothes, shop.top);
    await choose(page, shop.accessories, shop.accessory);
    await choose(page, shop.snacks, shop.snackA);
    await choose(page, shop.snacks, shop.snackB);
    await page.getByLabel('Коментар (по желание)').fill(comment);

    // One section
    await expect(section(page, shop.snacks).getByText('2 от 2')).toBeVisible();
    await section(page, shop.snacks).getByRole('button', { name: `Изчисти ${shop.snacks}` }).click();
    await expect(section(page, shop.snacks).getByText('0 от 2')).toBeVisible();
    await expect(section(page, shop.snacks).getByRole('button', { name: 'Избрано ✓' })).toHaveCount(0);
    await expect(section(page, shop.snacks).getByRole('button', { name: `Изчисти ${shop.snacks}` })).toHaveCount(0);
    await expect(section(page, shop.accessories).getByText('1 от 1')).toBeVisible();
    await expect(section(page, shop.clothes).getByText('1 от 1')).toBeVisible();

    // Cancelling the question changes nothing
    page.once('dialog', (dialog) => dialog.dismiss());
    await page.getByRole('button', { name: 'Изчисти всички продукти' }).click();
    await expect(section(page, shop.clothes).getByText('1 от 1')).toBeVisible();

    // Everything
    let prompt = '';
    page.once('dialog', (dialog) => {
      prompt = dialog.message();
      return dialog.accept();
    });
    await page.getByRole('button', { name: 'Изчисти всички продукти' }).click();
    await expect(section(page, shop.clothes).getByText('0 от 1')).toBeVisible();
    await expect(section(page, shop.accessories).getByText('0 от 1')).toBeVisible();
    expect(prompt).toBe('Избраните продукти ще бъдат изчистени. Продължаваш ли?');
    await expect(tierCard(page, 'Премиум')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('group', { name: 'Горна част', exact: true }).getByRole('button', { name: 'M', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Коментар (по желание)')).toHaveValue(comment);
    await expect(page.getByRole('button', { name: CONTINUE })).toBeDisabled();

    // Cleared products are not remembered either
    await tierCard(page, 'Стандартна').click();
    await tierCard(page, 'Премиум').click();
    await expect(section(page, shop.clothes).getByText('0 от 1')).toBeVisible();
  });

  test('a logged-in customer orders a premium box and finds it in the account', async ({ page }) => {
    const shop = await createShop();

    await login(page, customer.email);
    await openEdition(page, shop);

    await tierCard(page, 'Премиум').click();
    await chooseSizes(page, 'M', 'L');
    await choose(page, shop.snacks, shop.snackA);
    await choose(page, shop.snacks, shop.snackB);
    await choose(page, shop.accessories, shop.accessory);
    await choose(page, shop.clothes, shop.top);

    await fillDetailsStep(page, { open: () => page.getByRole('button', { name: CONTINUE }).click() });

    const main = page.locator('main');
    await expect(main).toContainText(`${shop.name} – Премиум`);
    await expect(main).toContainText(`${shop.top} – син (M)`);
    await expect(main).toContainText('Горна: M / Долна: L');

    const orderNumber = await confirmOrder(page);

    const { data: order } = await db
      .from('orders')
      .select('id, user_id, order_type, size_upper, size_lower, deliver_by_date')
      .eq('order_number', orderNumber)
      .single();
    expect(order).toMatchObject({ order_type: 'immediate-self-pick', size_upper: 'M', size_lower: 'L' });
    expect(order!.user_id).not.toBeNull();

    await page.goto(`/account/orders/${orderNumber}`);
    const account = page.locator('main');
    await expect(account).toContainText('Специална – по избор');
    await expect(account).toContainText(`Очаквана доставка: до ${longDate(order!.deliver_by_date!)}`);
    await expect(account).toContainText('Съдържание на кутията');
    await expect(account).toContainText(shop.snackA);
    await expect(account).toContainText(shop.snackB);
    await expect(account).toContainText(shop.accessory);
    await expect(account).toContainText(`${shop.top} – син (M)`);
  });

  test('going back from the details step restores the wizard', async ({ page }) => {
    const shop = await createShop();
    const comment = 'Алергична съм към фъстъци.';

    await openEdition(page, shop);
    await tierCard(page, 'Премиум').click();
    await chooseSizes(page, 'M', 'L');
    await choose(page, shop.snacks, shop.snackA);
    await card(page, shop.snacks, shop.snackA).getByRole('button', { name: 'Увеличи' }).click();
    await choose(page, shop.accessories, shop.accessory);
    await choose(page, shop.clothes, shop.top);
    await page.getByLabel('Коментар (по желание)').fill(comment);

    await page.getByRole('button', { name: CONTINUE }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
    await expect(page.getByText(/Продуктите са запазени за теб още/)).toBeVisible();

    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/box/special/${shop.slug}$`));

    await expect(tierCard(page, 'Премиум')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('group', { name: 'Горна част', exact: true }).getByRole('button', { name: 'M', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('group', { name: 'Долна част', exact: true }).getByRole('button', { name: 'L', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(section(page, shop.snacks).getByText('2 от 2')).toBeVisible();
    await expect(card(page, shop.snacks, shop.snackA).getByRole('button', { name: 'Избрано ✓' })).toBeVisible();
    await expect(section(page, shop.accessories).getByText('1 от 1')).toBeVisible();
    await expect(section(page, shop.clothes).getByText('1 от 1')).toBeVisible();
    await expect(page.getByLabel('Коментар (по желание)')).toHaveValue(comment);
    await expect(page.getByRole('button', { name: CONTINUE })).toBeEnabled();

    // The sizes still decide what the clothing section shows, and the chosen top is still the M one
    const clothes = section(page, shop.clothes);
    await expect(clothes.getByRole('group', { name: shop.otherTop, exact: true })).toHaveCount(0);
    await expect(card(page, shop.clothes, shop.top).getByRole('button', { name: 'син · M' })).toBeVisible();
    await expect(card(page, shop.clothes, shop.top).getByRole('button', { name: 'Избрано ✓' })).toBeVisible();

    // And the box can be taken forward again
    await page.getByRole('button', { name: CONTINUE }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
    await expect(page.getByText(/Продуктите са запазени за теб още/)).toBeVisible();
  });

  test('a changed box goes through the delivery details again', async ({ page }) => {
    const shop = await createShop();

    await openEdition(page, shop);
    await fillStandardBox(page, shop);
    await fillDetailsStep(page, {
      guestEmail: `promyana.${uniqueSuffix()}@fitflow.test`,
      open: () => page.getByRole('button', { name: CONTINUE }).click(),
    });

    // From the confirmation step back to the wizard: take snack B out and put a second snack A in
    await page.getByRole('button', { name: 'Назад' }).last().click();
    await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
    await page.getByRole('button', { name: 'Назад' }).last().click();
    await expect(page).toHaveURL(new RegExp(`/box/special/${shop.slug}$`));
    await card(page, shop.snacks, shop.snackB).getByRole('button', { name: 'Избрано ✓' }).click();
    await card(page, shop.snacks, shop.snackA).getByRole('button', { name: 'Увеличи' }).click();
    await page.getByRole('button', { name: CONTINUE }).click();

    // The new reservation starts at the details step, not at the confirmation
    await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Напред' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();
    await expect(page.locator('main')).toContainText(`${shop.snackA} ×2`);
    await expect(page.locator('main')).not.toContainText(shop.snackB);
  });

  test('looking at an edition does not touch a normal order in progress', async ({ page }) => {
    const shop = await createShop();
    const stored = () =>
      page.evaluate(() => {
        const state = JSON.parse(sessionStorage.getItem('fitflow-order-storage')!).state;
        return { boxType: state.boxType, step: state.currentStep, sizeUpper: state.sizeUpper, orderType: state.orderType };
      });

    // A normal order draft begins with the one-time standard box selection
    await page.goto('/order');
    await page.getByRole('heading', { level: 3, name: 'Еднократна' }).waitFor();
    await page.getByRole('heading', { level: 4, name: 'Стандартна' }).nth(1).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Имаш ли хранителни ограничения?' })).toBeVisible();
    expect(await stored()).toMatchObject({ boxType: 'onetime-standard', orderType: null });

    // Browse an edition: pick a tier and sizes, reserve nothing
    await openEdition(page, shop);
    await tierCard(page, 'Премиум').click();
    await chooseSizes(page, 'M', 'L');
    await expect(section(page, shop.clothes).getByRole('group', { name: shop.top, exact: true })).toBeVisible();
    expect(await stored()).toMatchObject({ boxType: 'onetime-standard', sizeUpper: '' });

    // Back in the normal order: the draft is still there
    await page.goto('/order');
    await expect(page.getByRole('heading', { level: 2, name: 'Имаш ли хранителни ограничения?' })).toBeVisible();
    expect(await stored()).toMatchObject({ boxType: 'onetime-standard', sizeUpper: '', orderType: null });
  });

  test('a conversion or an order on behalf of someone is dropped when an edition is opened', async ({ page }) => {
    const shop = await createShop();

    await page.goto('/faqs');
    await page.evaluate(() => {
      sessionStorage.setItem(
        'fitflow-order-storage',
        JSON.stringify({
          version: 0,
          state: {
            onBehalfOfUserId: '00000000-0000-4000-8000-000000000000',
            conversionToken: 'stara-poruchka',
            boxType: 'onetime-standard',
            firstName: 'Чужда',
            email: 'chuzhda@fitflow.test',
            currentStep: 3,
          },
        }),
      );
    });

    await openEdition(page, shop);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const state = JSON.parse(sessionStorage.getItem('fitflow-order-storage')!).state;
          return [state.onBehalfOfUserId, state.conversionToken, state.firstName, state.email, state.editionSlug];
        }),
      )
      .toEqual([null, null, '', '', shop.slug]);
  });

  test('the order cannot be confirmed while "Запази отново" is waiting for its answer', async ({ page }) => {
    const shop = await createShop();

    await openEdition(page, shop);
    await fillStandardBox(page, shop);
    await fillDetailsStep(page, {
      guestEmail: `chakane.${uniqueSuffix()}@fitflow.test`,
      open: () => page.getByRole('button', { name: CONTINUE }).click(),
    });

    await page.evaluate(() => {
      const raw = JSON.parse(sessionStorage.getItem('fitflow-order-storage')!);
      raw.state.reservationExpiresAt = new Date(Date.now() - 1000).toISOString();
      sessionStorage.setItem('fitflow-order-storage', JSON.stringify(raw));
    });
    await page.reload();
    await expect(page.getByRole('button', { name: 'Запази отново' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Потвърждавам поръчката' })).toBeEnabled();

    // The answer is held back until both buttons have been seen disabled (no timing window)
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/editions/*/reservation', async (route) => {
      await gate;
      await route.continue();
    });
    await page.getByRole('button', { name: 'Запази отново' }).click();
    await expect(page.getByRole('button', { name: 'Потвърждавам поръчката' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Запази отново' })).toBeDisabled();

    // Leaving the checkout and coming back before the answer does not unlock the order
    await page.getByRole('button', { name: 'Назад' }).last().click();
    await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
    await page.getByRole('button', { name: 'Назад' }).last().click();
    await expect(page).toHaveURL(new RegExp(`/box/special/${shop.slug}$`));
    await page.goBack();
    await expect(page).toHaveURL(/\/order\?edition=/);
    await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
    await page.getByRole('button', { name: 'Напред' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Потвърждавам поръчката' })).toBeDisabled();

    // Once it is answered the countdown runs again and the order can be confirmed
    release();
    await expect(page.getByText(/Продуктите са запазени за теб още \d\d:\d\d\./)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Потвърждавам поръчката' })).toBeEnabled();
  });

  test('a reservation answered after the customer left the wizard is ignored', async ({ page }) => {
    const shop = await createShop();

    await openEdition(page, shop);
    await fillStandardBox(page, shop);

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/editions/*/reservation', async (route) => {
      await gate;
      await route.continue();
    });
    const answered = page.waitForResponse(
      (response) => response.url().includes('/reservation') && response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: CONTINUE }).click();
    await expect(page.getByRole('button', { name: 'Запазваме продуктите…' })).toBeVisible();

    // Leave through the site navigation (no page load), then let the answer arrive
    await page.getByRole('link', { name: 'Начало' }).first().click();
    await expect(page).toHaveURL(/\/$/);
    release();
    await answered;

    // Nothing is applied and nothing redirects the customer to the old checkout
    await page.waitForTimeout(1000);
    await expect(page).toHaveURL(/\/$/);
    const state = await page.evaluate(() => JSON.parse(sessionStorage.getItem('fitflow-order-storage')!).state);
    expect(state).toMatchObject({ orderType: null, reservationId: null });

    // The hold the answer made is not released from the page (the visitor's cookie may belong to a
    // newer hold in another tab): it runs out by itself
    const { data: edition } = await db.from('editions').select('id').eq('slug', shop.slug).single();
    const { data: holds } = await db.from('inventory_reservations').select('status').eq('edition_id', edition!.id);
    expect((holds ?? []).map((h) => h.status)).toEqual(['active']);

    // The normal order flow starts clean at its first step
    await page.goto('/order');
    await expect(page.getByRole('heading', { level: 3, name: 'Еднократна' })).toBeVisible();
  });

  test('a failed renewal releases the order again', async ({ page }) => {
    const shop = await createShop();

    await openEdition(page, shop);
    await fillStandardBox(page, shop);
    await fillDetailsStep(page, {
      guestEmail: `neuspeh.${uniqueSuffix()}@fitflow.test`,
      open: () => page.getByRole('button', { name: CONTINUE }).click(),
    });
    await page.evaluate(() => {
      const raw = JSON.parse(sessionStorage.getItem('fitflow-order-storage')!);
      raw.state.reservationExpiresAt = new Date(Date.now() - 1000).toISOString();
      sessionStorage.setItem('fitflow-order-storage', JSON.stringify(raw));
    });
    await page.reload();

    // The renewal cannot reach the server
    await page.route('**/api/editions/*/reservation', (route) => route.abort());
    await page.getByRole('button', { name: 'Запази отново' }).click();
    await expect(page.getByText('Няма връзка със сървъра. Опитай отново.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Потвърждавам поръчката' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Запази отново' })).toBeEnabled();
  });

  test('signing in from the details step returns to the same reservation', async ({ page }) => {
    const shop = await createShop();
    const comment = 'Подарък за майка ми, без цени в кутията.';

    await openEdition(page, shop);
    await fillStandardBox(page, shop);
    await page.getByLabel('Коментар (по желание)').pressSequentially(comment, { delay: 15 });
    await page.getByRole('button', { name: CONTINUE }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();

    const stored = () =>
      page.evaluate(() => {
        const state = JSON.parse(sessionStorage.getItem('fitflow-order-storage')!).state;
        return {
          reservationId: state.reservationId as string,
          orderType: state.orderType as string,
          editionComment: state.editionComment as string,
          items: (state.editionItems as Array<{ variantId: string; quantity: number }>).map((i) => `${i.variantId}:${i.quantity}`).sort(),
        };
      });
    const before = await stored();
    expect(before.reservationId).toBeTruthy();
    expect(before.editionComment).toBe(comment);

    await page.getByRole('link', { name: 'Вход в акаунт' }).click();
    await expect(page).toHaveURL(/\/login\?next=/);
    await page.getByRole('button', { name: 'Вход с парола' }).click();
    await page.locator('#email').fill(customer.email);
    await page.locator('#password').fill(PASSWORD);
    // Back in the checkout the customer's saved addresses load; typing before that can lose the form
    const savedAddressesLoaded = page.waitForResponse(
      (response) => new URL(response.url()).pathname === '/api/address' && response.request().method() === 'GET',
    );
    await page.locator('button[type="submit"]').click();

    // Back in the same checkout: the reservation, the selection and the comment are intact
    await expect(page).toHaveURL(new RegExp(`/order\\?edition=${shop.slug}$`));
    await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
    await savedAddressesLoaded;
    await expect(page.getByText(/Продуктите са запазени за теб още \d\d:\d\d\./)).toBeVisible();
    await expect(page.getByText(/Здравейте/)).toBeVisible();
    expect(await stored()).toEqual(before);

    // The order goes through with the comment, straight from the details step reached after logging in
    await fillDetailsStep(page, { open: async () => {}, addressesAlreadyLoaded: true });
    await expect(page.locator('main')).toContainText(`Коментар: ${comment}`);
    const orderNumber = await confirmOrder(page);
    const { data: order } = await db
      .from('orders')
      .select('additional_notes, order_type')
      .eq('order_number', orderNumber)
      .single();
    expect(order).toMatchObject({ order_type: 'immediate-self-pick', additional_notes: comment });
  });

  // A destination that is not a plain path on this site is ignored. The second one
  // looks like a path, but its dot segment turns it into "//evil.example.com/x".
  for (const next of ['//evil.example.com/x', '/.//evil.example.com/x']) {
    test(`the login page follows only a path on this site (${next})`, async ({ page }) => {
      await page.goto(`/login?next=${encodeURIComponent(next)}`);
      await page.getByRole('button', { name: 'Вход с парола' }).click();
      await page.locator('#email').fill(customer.email);
      await page.locator('#password').fill(PASSWORD);
      await page.locator('button[type="submit"]').click();
      await page.waitForURL((url) => url.pathname === '/');
      expect(new URL(page.url()).hostname).not.toBe('evil.example.com');
    });
  }

  test('the product dialog keeps the keyboard focus inside and gives it back when closed', async ({ page }) => {
    const shop = await createShop();

    await openEdition(page, shop);
    await tierCard(page, 'Стандартна').click();

    const more = card(page, shop.snacks, shop.snackA).getByRole('button', { name: 'Повече' });
    await more.click();
    const dialog = page.getByRole('dialog', { name: shop.snackA });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(dialog.getByRole('button', { name: 'Затвори' })).toBeFocused();

    const focusIsInside = () => page.evaluate(() => !!document.activeElement?.closest('dialog'));
    for (const key of ['Tab', 'Tab', 'Shift+Tab']) {
      await page.keyboard.press(key);
      expect(await focusIsInside()).toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(more).toBeFocused();
  });

  test('an expired reservation shows the notice and "Запази отново" holds the items again', async ({ page }) => {
    const shop = await createShop();

    await openEdition(page, shop);
    await fillStandardBox(page, shop);
    await page.getByRole('button', { name: CONTINUE }).click();
    await expect(page.getByText(/Продуктите са запазени за теб още \d\d:\d\d\./)).toBeVisible();

    const storedReservation = () =>
      page.evaluate(() => JSON.parse(sessionStorage.getItem('fitflow-order-storage')!).state.reservationId as string);
    const first = await storedReservation();

    // The time runs out
    await page.evaluate(() => {
      const raw = JSON.parse(sessionStorage.getItem('fitflow-order-storage')!);
      raw.state.reservationExpiresAt = new Date(Date.now() - 1000).toISOString();
      sessionStorage.setItem('fitflow-order-storage', JSON.stringify(raw));
    });
    await page.reload();
    await expect(
      page.getByText('Резервацията изтече. Ще проверим дали продуктите са още налични, когато потвърдиш поръчката.'),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Запази отново' }).click();
    await expect(page.getByText(/Продуктите са запазени за теб още 1[45]:\d\d\./)).toBeVisible();
    expect(await storedReservation()).not.toBe(first);
  });

  test('a reservation replaced in another tab is refused at confirmation and nothing is ordered', async ({ page }) => {
    const shop = await createShop();
    const email = `dva.taba.${uniqueSuffix()}@fitflow.test`;

    await openEdition(page, shop);
    await fillStandardBox(page, shop);
    await fillDetailsStep(page, {
      guestEmail: email,
      open: () => page.getByRole('button', { name: CONTINUE }).click(),
    });

    // A second tab of the same browser reserves a different box: the cookie holds one reservation
    const otherTab = await page.context().newPage();
    await openEdition(otherTab, shop);
    await tierCard(otherTab, 'Стандартна').click();
    await choose(otherTab, shop.snacks, shop.snackA);
    await card(otherTab, shop.snacks, shop.snackA).getByRole('button', { name: 'Увеличи' }).click();
    await choose(otherTab, shop.accessories, shop.accessory);
    await otherTab.getByRole('button', { name: CONTINUE }).click();
    await expect(otherTab.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();

    await page.getByRole('button', { name: 'Потвърждавам поръчката' }).click();
    await expect(page.getByText('Резервацията ти не е намерена. Моля, избери продуктите отново.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Промени избора' })).toBeVisible();

    const { data: orders } = await db.from('orders').select('id').eq('customer_email', email);
    expect(orders).toEqual([]);
    await otherTab.close();
  });

  test('an item taken by someone else before confirmation is named and can be replaced', async ({ page, secondPage }) => {
    const unique = uniqueSuffix();
    const snacks = `Тест късно ${unique}`;
    const contested = `Последен бар ${unique}`;
    const other = `Запасен бар ${unique}`;
    const snacksId = await createCategory(snacks);
    const contestedProduct = await createProduct(snacksId, contested);
    const otherProduct = await createProduct(snacksId, other);
    await createVariant(contestedProduct, '', 1);
    await createVariant(otherProduct, '', 5);
    const slug = `test-kasno-${unique}`;
    const editionId = await createEdition(slug, `Тест късно ${unique}`, ['standard']);
    const { error } = await db
      .from('edition_slots')
      .insert({ edition_id: editionId, tier: 'standard', category_id: snacksId, quantity: 1, sort_order: 0 });
    expect(error).toBeNull();
    const firstEmail = `parva.${unique}@fitflow.test`;
    const secondEmail = `vtora.${unique}@fitflow.test`;

    // The first visitor holds the last unit and is on the confirmation step
    await page.goto(`/box/special/${slug}`);
    await tierCard(page, 'Стандартна').click();
    await choose(page, snacks, contested);
    await fillDetailsStep(page, {
      guestEmail: firstEmail,
      open: () => page.getByRole('button', { name: CONTINUE }).click(),
    });

    // Their hold runs out, and the second visitor takes the unit and orders it
    const { error: expireError } = await db
      .from('inventory_reservations')
      .update({ expires_at: new Date(Date.now() - 60_000).toISOString() })
      .eq('edition_id', editionId);
    expect(expireError).toBeNull();

    await secondPage.goto(`/box/special/${slug}`);
    await tierCard(secondPage, 'Стандартна').click();
    await choose(secondPage, snacks, contested);
    await fillDetailsStep(secondPage, {
      guestEmail: secondEmail,
      open: () => secondPage.getByRole('button', { name: CONTINUE }).click(),
    });
    await confirmOrder(secondPage);

    // The first one is refused, told which item and sent back to change it
    await page.getByRole('button', { name: 'Потвърждавам поръчката' }).click();
    await expect(page.getByRole('alert').filter({ hasText: contested })).toBeVisible();
    const { data: firstOrders } = await db.from('orders').select('id').eq('customer_email', firstEmail);
    expect(firstOrders).toEqual([]);

    await page.getByRole('button', { name: 'Промени избора' }).click();
    await expect(page).toHaveURL(new RegExp(`/box/special/${slug}$`));
    const notice = page.getByRole('alert').filter({ hasText: 'Някои продукти току-що бяха изчерпани' });
    await expect(notice).toContainText(contested);
    await expect(card(page, snacks, contested).getByText('Изчерпано')).toBeVisible();
    await expect(card(page, snacks, contested).getByRole('button', { name: 'Избрано ✓' })).toHaveCount(0);

    // Another item completes the box again
    await choose(page, snacks, other);
    await expect(page.getByRole('button', { name: CONTINUE })).toBeEnabled();
  });
});

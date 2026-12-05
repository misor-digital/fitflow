import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { testDb } from './helpers';

/**
 * How special boxes are found and styled: the navigation entries (one direct link per
 * active box, none → nothing), the homepage section, the
 * list page and the "Коледен" preset.
 *
 * The answer depends on how many editions are active in the WHOLE database, so this
 * file runs as its own Playwright project after the main one (see playwright.config.ts).
 * It switches every existing edition off first (the seed has an active one) and puts
 * the previous state back at the end. Its own editions have invented names.
 */

test.describe.configure({ mode: 'serial' });

const db = testDb();

const NAV_BUTTON = 'Кутии ▾';
const MYSTERY_ENTRY = '🎁 Еднократна кутия';
const LIST_ENTRY = '✨ Специални кутии';
const CONTINUE = 'Продължи към данни за доставка';

function uniqueSuffix() {
  return `${Date.now()}${Math.floor(Math.random() * 100000)}`;
}

let previouslyActive: string[] = [];
const created: { editionIds: string[]; categoryIds: string[] } = { editionIds: [], categoryIds: [] };
/** An active category with one slot per test edition, so every active edition here has a fillable tier */
let sharedCategoryId = '';

test.beforeAll(async () => {
  const { data, error } = await db.from('editions').select('id, is_active');
  expect(error).toBeNull();
  previouslyActive = data!.filter((edition) => edition.is_active).map((edition) => edition.id as string);
  if (previouslyActive.length > 0) {
    const { error: offError } = await db.from('editions').update({ is_active: false }).in('id', previouslyActive);
    expect(offError).toBeNull();
  }

  const { data: category, error: categoryError } = await db
    .from('inventory_categories')
    .insert({ name: `Тест Откриване ${uniqueSuffix()}` })
    .select('id')
    .single();
  expect(categoryError).toBeNull();
  sharedCategoryId = category!.id;
});

test.afterEach(async () => {
  const editionIds = created.editionIds.splice(0);
  const categoryIds = created.categoryIds.splice(0);
  if (editionIds.length > 0) await db.from('editions').update({ is_active: false }).in('id', editionIds);
  if (categoryIds.length > 0) await db.from('inventory_categories').update({ is_active: false }).in('id', categoryIds);
});

test.afterAll(async () => {
  // The editions of these tests are already off; the ones that were on before are on again
  if (previouslyActive.length > 0) {
    await db.from('editions').update({ is_active: true }).in('id', previouslyActive);
  }
  if (sharedCategoryId) await db.from('inventory_categories').update({ is_active: false }).eq('id', sharedCategoryId);
});

/** An edition with one standard-tier slot, in the shared category unless another one is given. */
async function createEdition(options: {
  name: string;
  preset?: 'default' | 'christmas';
  sortOrder?: number;
  active?: boolean;
  intro?: string;
  categoryId?: string;
}): Promise<{ id: string; slug: string; name: string }> {
  const slug = `test-otkrivane-${uniqueSuffix()}`;
  const { data, error } = await db
    .from('editions')
    .insert({
      slug,
      name: options.name,
      intro: options.intro ?? 'Тестово въведение на кутията.',
      is_active: options.active ?? true,
      modes: ['self_pick'],
      tiers: ['standard'],
      delivery_working_days: 3,
      preset: options.preset ?? 'default',
      sort_order: options.sortOrder ?? 0,
    })
    .select('id')
    .single();
  expect(error).toBeNull();
  created.editionIds.push(data!.id);

  const { error: slotError } = await db.from('edition_slots').insert({
    edition_id: data!.id,
    tier: 'standard',
    category_id: options.categoryId ?? sharedCategoryId,
    quantity: 1,
    sort_order: 0,
  });
  expect(slotError).toBeNull();
  return { id: data!.id as string, slug, name: options.name };
}

/** Waits for the answer of the list of active boxes, which the navigation and the homepage load once. */
function activeListLoaded(page: Page) {
  return page.waitForResponse((response) => new URL(response.url()).pathname === '/api/editions/active');
}

async function openBoxesDropdown(page: Page) {
  await page.getByRole('button', { name: NAV_BUTTON }).hover();
  await expect(page.getByRole('link', { name: MYSTERY_ENTRY })).toBeVisible();
}

test.describe('special boxes: discovery', () => {
  test('one active box: a direct link in the menu and a section on the homepage', async ({ page }) => {
    const name = `Тест Зимна кутия ${uniqueSuffix()}`;
    const edition = await createEdition({ name, preset: 'christmas' });

    const loaded = activeListLoaded(page);
    await page.goto('/');
    await loaded;

    await openBoxesDropdown(page);
    const entry = page.getByRole('link', { name: `🎄 ${name}` });
    await expect(entry).toBeVisible();
    await expect(entry).toHaveAttribute('href', `/box/special/${edition.slug}`);
    await expect(page.getByRole('link', { name: LIST_ENTRY })).toHaveCount(0);

    // Right after „Еднократна кутия“
    const labels = await page.locator('nav a[href^="/box/"], nav a[href="/order/track"]').allInnerTexts();
    const mystery = labels.findIndex((text) => text.includes('Еднократна кутия'));
    expect(mystery).toBeGreaterThanOrEqual(0);
    expect(labels[mystery + 1]).toContain(name);

    // The homepage section, right after „Еднократна Кутия“
    await expect(page.getByRole('heading', { level: 2, name: 'Специални кутии' })).toBeVisible();
    const card = page.locator('article').filter({ has: page.getByRole('heading', { name }) });
    await expect(card).toBeVisible();
    await expect(card).toContainText('до 3 работни дни');
    await expect(card.getByRole('link', { name: 'Разгледай' })).toHaveAttribute('href', `/box/special/${edition.slug}`);
    await expect(page.getByRole('link', { name: 'Виж всички' })).toHaveCount(0);

    const headings = await page.locator('section h2').allInnerTexts();
    const mysteryAt = headings.findIndex((text) => text.includes('Еднократна Кутия'));
    expect(mysteryAt).toBeGreaterThanOrEqual(0);
    expect(headings[mysteryAt + 1]).toContain('Специални кутии');
  });

  test('the mobile menu has the same entry', async ({ page }) => {
    const name = `Тест Мобилна кутия ${uniqueSuffix()}`;
    const edition = await createEdition({ name, preset: 'christmas' });

    await page.setViewportSize({ width: 390, height: 844 });
    const loaded = activeListLoaded(page);
    await page.goto('/');
    await loaded;

    await page.getByRole('button', { name: 'Toggle menu' }).click();
    const entry = page.getByRole('link', { name: `🎄 ${name}` });
    await expect(entry).toBeVisible();
    await expect(entry).toHaveAttribute('href', `/box/special/${edition.slug}`);

    const labels = await page.locator('nav a').allInnerTexts();
    const mystery = labels.findIndex((text) => text.includes('Еднократна кутия'));
    expect(mystery).toBeGreaterThanOrEqual(0);
    expect(labels[mystery + 1]).toContain(name);
  });

  test('two active boxes: a direct menu entry for each, and a list that keeps the staff order', async ({ page }) => {
    const unique = uniqueSuffix();
    const first = await createEdition({ name: `Тест Първа кутия ${unique}`, preset: 'christmas', sortOrder: 1 });
    const second = await createEdition({ name: `Тест Втора кутия ${unique}`, preset: 'default', sortOrder: 2 });

    const loaded = activeListLoaded(page);
    await page.goto('/');
    await loaded;

    await openBoxesDropdown(page);
    await expect(page.getByRole('link', { name: LIST_ENTRY })).toHaveCount(0);
    const firstEntry = page.getByRole('link', { name: `🎄 ${first.name}` });
    const secondEntry = page.getByRole('link', { name: `✨ ${second.name}` });
    await expect(firstEntry).toHaveAttribute('href', `/box/special/${first.slug}`);
    await expect(secondEntry).toHaveAttribute('href', `/box/special/${second.slug}`);
    const labels = await page.locator('nav a[href^="/box/"]').allInnerTexts();
    const mystery = labels.findIndex((text) => text.includes('Еднократна кутия'));
    expect(labels[mystery + 1]).toContain(first.name);
    expect(labels[mystery + 2]).toContain(second.name);

    // The homepage lists both
    await expect(page.getByRole('heading', { level: 3, name: first.name })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: second.name })).toBeVisible();

    await secondEntry.click();
    await expect(page).toHaveURL(new RegExp(`/box/special/${second.slug}$`));

    await page.goto('/box/special');
    await expect(page.getByRole('heading', { level: 1, name: 'Специални кутии' })).toBeVisible();
    await expect(page.getByText('Кутии, които изпращаме веднага – до няколко работни дни.')).toBeVisible();

    const cardNames = () => page.locator('article h2').evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ''));
    await expect(page.locator('article')).toHaveCount(2);
    const [one, two] = await cardNames();
    expect(one).toContain(first.name);
    expect(two).toContain(second.name);
    await expect(page.locator('article').first()).toContainText('до 3 работни дни');
    await expect(page.locator('article').first().getByRole('link', { name: 'Разгледай' })).toHaveAttribute(
      'href',
      `/box/special/${first.slug}`,
    );

    // Staff swap the order: the list follows
    const { error } = await db.from('editions').update({ sort_order: 3 }).eq('id', first.id);
    expect(error).toBeNull();
    await page.reload();
    await expect(page.locator('article')).toHaveCount(2);
    const [swappedOne, swappedTwo] = await cardNames();
    expect(swappedOne).toContain(second.name);
    expect(swappedTwo).toContain(first.name);
  });

  test('more than three boxes: three cards on the homepage and a link to all', async ({ page }) => {
    const unique = uniqueSuffix();
    const editions = [];
    for (let i = 1; i <= 4; i++) {
      editions.push(await createEdition({ name: `Тест Кутия ${i} ${unique}`, sortOrder: i }));
    }

    const loaded = activeListLoaded(page);
    await page.goto('/');
    await loaded;

    await expect(page.getByRole('heading', { level: 3, name: editions[0].name })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: editions[2].name })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: editions[3].name })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Виж всички' })).toHaveAttribute('href', '/box/special');
  });

  test('no active box: no menu entry, no homepage section, a message on the list page', async ({ page }) => {
    // One exists but is switched off
    const off = await createEdition({ name: `Тест Изключена кутия ${uniqueSuffix()}`, active: false });

    const loaded = activeListLoaded(page);
    await page.goto('/');
    await loaded;

    await openBoxesDropdown(page);
    await expect(page.locator('nav a[href^="/box/special"]')).toHaveCount(0);
    await expect(page.getByRole('link', { name: off.name })).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 2, name: 'Специални кутии' })).toHaveCount(0);
    await expect(page.locator('section a[href^="/box/special"]')).toHaveCount(0);

    await page.goto('/box/special');
    await expect(page.getByRole('heading', { level: 1, name: 'Специални кутии' })).toBeVisible();
    await expect(page.getByText('В момента няма специални кутии.')).toBeVisible();
    await expect(page.locator('article')).toHaveCount(0);
  });

  test('the public list of boxes on offer is ordered, private-cached and has exactly the agreed fields', async ({ request }) => {
    const unique = uniqueSuffix();
    const later = await createEdition({ name: `Тест Б ${unique}`, preset: 'default', sortOrder: 2 });
    const earlier = await createEdition({ name: `Тест А ${unique}`, preset: 'christmas', sortOrder: 1 });
    await createEdition({ name: `Тест Изключена ${unique}`, active: false });

    const response = await request.get('/api/editions/active');
    expect(response.ok()).toBe(true);
    // `private`: the proxy may add a session cookie to the response, so no shared cache may keep it
    expect(response.headers()['cache-control']).toBe('private, max-age=60');
    expect(response.headers()['set-cookie']).toBeUndefined();
    const list = await response.json();
    expect(list.map((e: { slug: string }) => e.slug)).toEqual([earlier.slug, later.slug]);
    for (const entry of list) {
      expect(Object.keys(entry).sort()).toEqual(
        ['deliveryWorkingDays', 'intro', 'name', 'navIcon', 'preset', 'slug'].sort(),
      );
    }
    expect(list[0]).toEqual({
      slug: earlier.slug,
      name: earlier.name,
      intro: 'Тестово въведение на кутията.',
      preset: 'christmas',
      navIcon: '🎄',
      deliveryWorkingDays: 3,
    });
    expect(list[1]).toMatchObject({ preset: 'default', navIcon: '✨' });
  });

  test('an active box whose only category is switched off is offered nowhere (its page would be a 404)', async ({ page, request }) => {
    const unique = uniqueSuffix();
    const { data: category, error } = await db
      .from('inventory_categories')
      .insert({ name: `Тест Изключена категория ${unique}` })
      .select('id')
      .single();
    expect(error).toBeNull();
    created.categoryIds.push(category!.id);

    const broken = await createEdition({ name: `Тест Счупена кутия ${unique}`, categoryId: category!.id });
    const fine = await createEdition({ name: `Тест Здрава кутия ${unique}` });

    // Staff switch the category off after the edition was saved
    const { error: offError } = await db.from('inventory_categories').update({ is_active: false }).eq('id', category!.id);
    expect(offError).toBeNull();

    // Not in the API, the menu, the homepage or the list; the page itself is a 404
    const list = await (await request.get('/api/editions/active')).json();
    expect(list.map((e: { slug: string }) => e.slug)).toEqual([fine.slug]);
    expect((await request.get(`/box/special/${broken.slug}`)).status()).toBe(404);

    const loaded = activeListLoaded(page);
    await page.goto('/');
    await loaded;
    await openBoxesDropdown(page);
    // Only the healthy one is left: a direct link to it, never to the broken one
    await expect(page.getByRole('link', { name: `✨ ${fine.name}` })).toBeVisible();
    await expect(page.locator(`a[href="/box/special/${broken.slug}"]`)).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 3, name: broken.name })).toHaveCount(0);

    await page.goto('/box/special');
    await expect(page.locator('article')).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 2, name: fine.name })).toBeVisible();
    await expect(page.getByRole('heading', { name: broken.name })).toHaveCount(0);

    // With only the broken one active there is nothing to offer
    await db.from('editions').update({ is_active: false }).eq('id', fine.id);
    await page.reload();
    await expect(page.getByText('В момента няма специални кутии.')).toBeVisible();
  });

  test('an open page asks again when the tab is used again after a minute, but not before', async ({ page }) => {
    await createEdition({ name: `Тест Опресняване ${uniqueSuffix()}` });

    await page.clock.install();
    let requests = 0;
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/editions/active') requests++;
    });
    const loaded = activeListLoaded(page);
    await page.goto('/');
    await loaded;
    await expect.poll(() => requests).toBe(1);

    // Within the minute a focus changes nothing
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(500);
    expect(requests).toBe(1);

    // Later than a minute (the clock jumps without running any timer), the next focus revalidates
    await page.clock.setFixedTime(Date.now() + 65_000);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(() => requests).toBe(2);
  });

  test('an open page polls by itself a minute after the answer arrived, even when the answer was slow', async ({ page }) => {
    await createEdition({ name: `Тест Таймер ${uniqueSuffix()}` });

    // The first answer takes a while: the minute is counted from its arrival, not from the page opening
    await page.route('**/api/editions/active', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await route.continue();
    });
    await page.clock.install();
    let requests = 0;
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/editions/active') requests++;
    });
    const loaded = activeListLoaded(page);
    await page.goto('/');
    await loaded;
    await expect.poll(() => requests).toBe(1);
    // The next poll is set once the answer is processed
    await expect(page.getByRole('button', { name: NAV_BUTTON })).toBeVisible();
    await page.waitForTimeout(500);

    // No focus, no visibility change: just over a minute passes, and exactly one new request follows
    await page.clock.fastForward(60_500);
    await expect.poll(() => requests).toBe(2);
    await page.waitForTimeout(1_000);
    expect(requests).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Styling
// ---------------------------------------------------------------------------

async function createCategory(name: string): Promise<string> {
  const { data, error } = await db.from('inventory_categories').insert({ name }).select('id').single();
  expect(error).toBeNull();
  created.categoryIds.push(data!.id);
  return data!.id;
}

/** An edition of the given preset with one snack in stock, so that the checkout can be reached. */
async function createFillableEdition(preset: 'default' | 'christmas') {
  const unique = uniqueSuffix();
  const categoryName = `Тест Снаксове стил ${unique}`;
  const productName = `Бар Стил ${unique}`;
  const categoryId = await createCategory(categoryName);

  const { data: product, error: productError } = await db
    .from('inventory_products')
    .insert({ category_id: categoryId, name: productName })
    .select('id')
    .single();
  expect(productError).toBeNull();
  const { data: variant, error: variantError } = await db
    .from('inventory_variants')
    .insert({ product_id: product!.id, label: '' })
    .select('id')
    .single();
  expect(variantError).toBeNull();
  const { error: stockError } = await db.rpc('record_inventory_movement', {
    p_variant_id: variant!.id,
    p_delta: 3,
    p_reason: 'restock',
    p_note: 'тест',
    p_order_id: null,
    p_actor: null,
  });
  expect(stockError).toBeNull();

  const edition = await createEdition({ name: `Тест Стилна кутия ${unique}`, preset, categoryId });
  return { ...edition, categoryName, productName };
}

test.describe('special boxes: presets', () => {
  test('the Christmas page has red accents, a header image and a decoration; the checkout keeps its look', async ({ page }) => {
    const shop = await createFillableEdition('christmas');

    await page.goto(`/box/special/${shop.slug}`);
    await expect(page.getByRole('heading', { level: 1, name: shop.name })).toBeVisible();

    const wrapper = page.locator('[data-edition-preset="christmas"]').first();
    await expect(wrapper).toBeVisible();
    const vars = await wrapper.evaluate((el) => {
      const style = getComputedStyle(el);
      return ['--edition-accent', '--edition-accent-text', '--edition-accent-soft', '--edition-ink', '--edition-surface'].map((name) =>
        style.getPropertyValue(name).trim(),
      );
    });
    expect(vars).toEqual(['#b3261e', '#b3261e', '#fbeaea', '#0f3d2e', '#fffdf8']);

    // The header image and the snowfall are decoration: hidden from assistive technology, never clickable
    const decoration = wrapper.locator('section [aria-hidden="true"]').first();
    await expect(decoration.locator('img[src="/editions/christmas/header.svg"]').first()).toBeAttached();
    await expect(decoration.locator('.edition-snowflake').first()).toBeAttached();
    expect(await decoration.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
    const header = await page.request.get('/editions/christmas/header.svg');
    expect(header.ok()).toBe(true);
    expect(header.headers()['content-type']).toContain('image/svg+xml');

    // Selected cards and the continue button follow the preset
    const tier = page.getByRole('button', { name: /^Стандартна/ });
    await expect(tier).toBeVisible();
    if ((await tier.getAttribute('aria-pressed')) !== 'true') await tier.click();
    await page
      .getByRole('region', { name: shop.categoryName, exact: true })
      .getByRole('group', { name: shop.productName, exact: true })
      .getByRole('button', { name: 'Избери', exact: true })
      .click();
    const next = page.getByRole('button', { name: CONTINUE });
    await expect(next).toBeEnabled();
    await expect(next).toHaveCSS('background-color', 'rgb(179, 38, 30)');

    // The details step: the normal checkout look; only the countdown follows the preset
    await next.click();
    await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
    const activeStep = page.getByRole('button', { name: 'Стъпка 3: Данни' }).locator('div').first();
    await expect(activeStep).toHaveCSS('background-color', 'rgb(251, 125, 0)');
    const countdown = page.getByText(/Продуктите са запазени за теб още/);
    await expect(countdown).toBeVisible();
    await expect(countdown).toHaveCSS('background-color', 'rgb(251, 234, 234)');
  });

  test('the snowfall stands still for a visitor who asks for reduced motion', async ({ page }) => {
    const shop = await createFillableEdition('christmas');

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`/box/special/${shop.slug}`);
    const flake = page.locator('.edition-snowflake').first();
    await expect(flake).toBeAttached();
    expect(await flake.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');

    await page.emulateMedia({ reducedMotion: 'no-preference' });
    expect(await flake.evaluate((el) => getComputedStyle(el).animationName)).toBe('edition-snow-fall');
  });

  test('the default preset uses the site colours and has no decoration', async ({ page }) => {
    const shop = await createFillableEdition('default');

    await page.goto(`/box/special/${shop.slug}`);
    await expect(page.getByRole('heading', { level: 1, name: shop.name })).toBeVisible();
    const colours = await page
      .locator('[data-edition-preset="default"]')
      .first()
      .evaluate((el) => {
        const resolve = (variable: string) => {
          const probe = document.createElement('span');
          probe.style.color = `var(${variable})`;
          el.appendChild(probe);
          const colour = getComputedStyle(probe).color;
          probe.remove();
          return colour;
        };
        return { accent: resolve('--edition-accent'), accentText: resolve('--edition-accent-text') };
      });
    // Filled buttons keep the brand orange; accent-coloured TEXT is a darker orange that reads on light surfaces
    expect(colours).toEqual({ accent: 'rgb(251, 125, 0)', accentText: 'rgb(180, 83, 9)' });
    await expect(page.locator('.edition-snowflake')).toHaveCount(0);
    await expect(page.locator('img[src="/editions/christmas/header.svg"]')).toHaveCount(0);
  });
});

import { test, expect } from './fixtures';
import { login, testDb } from './helpers';
import { PASSWORD, staff } from './test-data';
import type { Page } from '@playwright/test';

const db = testDb();

function uniqueSuffix() {
  return `${Date.now()}${Math.floor(Math.random() * 1000)}`;
}

/** Creates an active category through the database, so the test does not depend on the seed. */
async function createCategory(name: string): Promise<string> {
  const { data, error } = await db.from('inventory_categories').insert({ name }).select('id').single();
  expect(error).toBeNull();
  return data!.id;
}

/** Removes what a test created: editions first (they hold the categories), then products and categories. */
async function cleanUp(slugs: string[], categoryIds: string[]) {
  for (const slug of slugs) await db.from('editions').delete().eq('slug', slug);
  for (const categoryId of categoryIds) {
    await db.from('inventory_products').delete().eq('category_id', categoryId);
    await db.from('inventory_categories').delete().eq('id', categoryId);
  }
}

/** Fills the name and slug of the new-edition form. */
async function fillBasics(page: Page, name: string, slug: string) {
  await page.getByLabel('Име', { exact: true }).fill(name);
  await page.getByLabel('Адрес (slug)').fill(slug);
}

test.describe('editions admin', () => {
  test('the list shows the seeded Christmas edition and the form shows the current box prices', async ({ page }) => {
    await login(page, staff.email);
    await page.goto('/admin');
    await expect(page.getByRole('link', { name: 'Специални кутии' })).toBeVisible();

    await page.goto('/admin/editions');
    const row = page.getByRole('row').filter({ hasText: 'Коледна кутия' });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('/box/special/koleda');
    await expect(row).toContainText('Избери сам, Остави избора на нас');
    await expect(row).toContainText('Стандартна, Премиум');
    await expect(row).toContainText('до 3 работни дни');
    await expect(row).toContainText('Коледен');
    await expect(row.getByText('Активна', { exact: true })).toBeVisible();

    const { data: prices } = await db
      .from('box_types')
      .select('id, price_eur')
      .in('id', ['onetime-standard', 'onetime-premium']);
    const price = (id: string) => `${Number(prices!.find((p) => p.id === id)!.price_eur).toFixed(2)} €`;

    await row.getByRole('link', { name: 'Коледна кутия' }).click();
    await expect(
      page.getByText(
        `Цената е като на еднократната кутия: Стандартна ${price('onetime-standard')}, Премиум ${price('onetime-premium')}.`,
      ),
    ).toBeVisible();
    await expect(page.getByRole('group', { name: 'Съдържание – Стандартна' }).getByTestId('slot-row')).toHaveCount(3);
    await expect(page.getByRole('group', { name: 'Съдържание – Премиум' }).getByTestId('slot-row')).toHaveCount(4);
  });

  test('a warehouse account does not see the editions pages and is refused by the API', async ({ page }) => {
    const email = `editions.warehouse.${uniqueSuffix()}@fitflow.test`;
    const { data: created, error } = await db.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
    });
    if (error || !created.user) throw error ?? new Error('Could not create the warehouse account.');
    const userId = created.user.id;

    try {
      const { error: profileError } = await db
        .from('user_profiles')
        .update({ user_type: 'staff', staff_role: 'warehouse' })
        .eq('id', userId);
      expect(profileError).toBeNull();

      await login(page, email);
      await page.goto('/admin');
      await expect(page.getByRole('link', { name: 'Склад' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Специални кутии' })).toHaveCount(0);

      for (const path of ['/admin/editions', '/admin/editions/new']) {
        const response = await page.goto(path);
        expect(response?.status(), path).toBe(403);
      }

      expect((await page.request.get('/api/admin/editions')).status()).toBe(403);
      const created403 = await page.request.post('/api/admin/editions', {
        data: { slug: `test-${uniqueSuffix()}`, name: 'Нещо', modes: ['self_pick'], tiers: [], slots: [] },
      });
      expect(created403.status()).toBe(403);
    } finally {
      await db.auth.admin.deleteUser(userId);
    }
  });

  test('staff create an edition, see it inactive in the list and switch it on', async ({ page }) => {
    const unique = uniqueSuffix();
    const slug = `test-${unique}`;
    const name = `Тест кутия ${unique}`;
    const categoryName = `Тест категория ${unique}`;
    const categoryId = await createCategory(categoryName);

    try {
      await login(page, staff.email);
      await page.goto('/admin/editions');
      await expect(page.getByRole('heading', { level: 1, name: 'Специални кутии' })).toBeVisible();

      await page.getByRole('link', { name: '+ Нова специална кутия' }).click();
      await fillBasics(page, name, slug);
      await expect(page.getByText(`/box/special/${slug}`)).toBeVisible();

      await page.getByLabel('Стандартна', { exact: true }).check();
      const block = page.getByRole('group', { name: 'Съдържание – Стандартна' });
      await block.getByRole('button', { name: '+ Добави категория' }).click();
      await block.getByLabel('Категория').selectOption({ label: categoryName });
      await block.getByLabel('Брой').fill('2');
      await page.getByRole('button', { name: 'Запази' }).click();

      await page.waitForURL((url) => url.pathname === '/admin/editions');
      const row = page.getByRole('row').filter({ hasText: name });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(`/box/special/${slug}`);
      await expect(row).toContainText('Избери сам, Остави избора на нас');
      await expect(row).toContainText('до 3 работни дни');
      await expect(row.getByText('Неактивна', { exact: true })).toBeVisible();

      await row.getByRole('switch').click();
      await expect(row.getByText('Активна', { exact: true })).toBeVisible();
      const { data: active } = await db.from('editions').select('is_active').eq('slug', slug).single();
      expect(active!.is_active).toBe(true);

      await row.getByRole('switch').click();
      await expect(row.getByText('Неактивна', { exact: true })).toBeVisible();
      const { data: inactive } = await db.from('editions').select('is_active').eq('slug', slug).single();
      expect(inactive!.is_active).toBe(false);
    } finally {
      await cleanUp([slug], [categoryId]);
    }
  });

  test('saving without a box type, with a bad or a taken address, or with a tier without categories shows the reason', async ({
    page,
  }) => {
    const unique = uniqueSuffix();

    await login(page, staff.email);
    await page.goto('/admin/editions/new');
    await fillBasics(page, `Тест кутия ${unique}`, `test-${unique}`);
    await page.getByRole('button', { name: 'Запази' }).click();
    await expect(page.locator('form').getByRole('alert')).toHaveText('Изберете поне един вид кутия.');

    await page.getByLabel('Адрес (slug)').fill('Koleda 2');
    await page.getByRole('button', { name: 'Запази' }).click();
    await expect(page.locator('form').getByRole('alert')).toHaveText(
      'Адресът може да съдържа само малки латински букви, цифри и тирета.',
    );

    // `koleda` comes from the local seed data
    await page.getByLabel('Адрес (slug)').fill('koleda');
    await page.getByRole('button', { name: 'Запази' }).click();
    await expect(page.locator('form').getByRole('alert')).toHaveText('Вече има специална кутия с този адрес.');

    await page.getByLabel('Адрес (slug)').fill('mystery');
    await page.getByRole('button', { name: 'Запази' }).click();
    await expect(page.locator('form').getByRole('alert')).toHaveText('Вече има специална кутия с този адрес.');

    await page.getByLabel('Адрес (slug)').fill(`test-${unique}`);
    await page.getByLabel('Премиум', { exact: true }).check();
    await page.getByRole('button', { name: 'Запази' }).click();
    await expect(page.locator('form').getByRole('alert')).toHaveText('Добавете поне една категория за „Премиум“.');

    const { data } = await db.from('editions').select('id').eq('slug', `test-${unique}`);
    expect(data).toHaveLength(0);
  });

  test('editing replaces the slots, and a product outside the slot categories is refused', async ({ page }) => {
    const unique = uniqueSuffix();
    const slug = `test-${unique}`;
    const firstName = `Тест първа ${unique}`;
    const secondName = `Тест втора ${unique}`;
    const otherName = `Тест друга ${unique}`;
    const firstId = await createCategory(firstName);
    const secondId = await createCategory(secondName);
    const otherId = await createCategory(otherName);
    const { data: product } = await db
      .from('inventory_products')
      .insert({ category_id: otherId, name: `Тест продукт ${unique}` })
      .select('id, name')
      .single();

    try {
      await login(page, staff.email);
      await page.goto('/admin/editions/new');
      await fillBasics(page, `Тест кутия ${unique}`, slug);
      await page.getByLabel('Стандартна', { exact: true }).check();
      const block = page.getByRole('group', { name: 'Съдържание – Стандартна' });
      await block.getByRole('button', { name: '+ Добави категория' }).click();
      await block.getByLabel('Категория').selectOption({ label: firstName });
      await page.getByRole('button', { name: 'Запази' }).click();
      await page.waitForURL((url) => url.pathname === '/admin/editions');

      const { data: edition } = await db.from('editions').select('id').eq('slug', slug).single();
      const editionId = edition!.id;
      const { data: before } = await db.from('edition_slots').select('id, category_id').eq('edition_id', editionId);
      expect(before!.map((s) => s.category_id)).toEqual([firstId]);

      // Replace the only slot with another category
      await page.goto(`/admin/editions/${editionId}`);
      const editBlock = page.getByRole('group', { name: 'Съдържание – Стандартна' });
      await editBlock.getByRole('button', { name: 'Премахни' }).click();
      await editBlock.getByRole('button', { name: '+ Добави категория' }).click();
      await editBlock.getByLabel('Категория').selectOption({ label: secondName });
      await editBlock.getByLabel('Брой').fill('3');
      await page.getByRole('button', { name: 'Запази' }).click();
      await expect(page.getByText('Запазено.')).toBeVisible();

      const { data: after } = await db
        .from('edition_slots')
        .select('id, category_id, quantity')
        .eq('edition_id', editionId);
      expect(after).toHaveLength(1);
      expect(after![0].category_id).toBe(secondId);
      expect(after![0].quantity).toBe(3);
      expect(after![0].id).not.toBe(before![0].id);

      // The limit list offers only products of the slot categories
      await expect(page.getByText(product!.name)).toHaveCount(0);

      // A direct request with a product from a category that is not in the slots
      const response = await page.request.patch(`/api/admin/editions/${editionId}`, {
        data: { product_ids: [product!.id] },
      });
      expect(response.status()).toBe(400);
      expect((await response.json()).error).toBe(`Продуктът „${product!.name}“ не е в категория от кутията.`);
      const { data: limited } = await db.from('edition_products').select('product_id').eq('edition_id', editionId);
      expect(limited).toHaveLength(0);
    } finally {
      await cleanUp([slug], [firstId, secondId, otherId]);
    }
  });
});

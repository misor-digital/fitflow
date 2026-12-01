import { test, expect } from './fixtures';
import { login, testDb } from './helpers';
import { customer, PASSWORD, staff } from './test-data';
import type { Page } from '@playwright/test';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** Creates a category, a product in it and one variant as the logged-in staff member. */
async function createCategoryProductVariant(page: Page, unique: string) {
  const categoryName = `Тест категория ${unique}`;
  const productName = `Тест продукт ${unique}`;

  await page.goto('/admin/inventory/categories/new');
  await page.getByLabel('Име', { exact: true }).fill(categoryName);
  await page.getByRole('button', { name: 'Запази' }).click();
  await expect(page.getByRole('heading', { level: 2, name: categoryName })).toBeVisible();
  const categoryId = new URL(page.url()).searchParams.get('category')!;

  await page.getByRole('link', { name: '+ Нов продукт' }).click();
  await page.getByLabel('Име', { exact: true }).fill(productName);
  await page.getByRole('button', { name: 'Запази' }).click();
  await expect(page.getByRole('heading', { level: 1, name: productName })).toBeVisible();
  const productUrl = page.url();

  await page.getByRole('button', { name: '+ Нов вариант' }).click();
  await page.getByLabel('Вариант', { exact: true }).fill('ягода');
  await page.getByRole('button', { name: 'Добави вариант' }).click();
  await expect(page.getByTestId('variant-card')).toHaveCount(1);

  return { categoryName, productName, categoryId, productUrl };
}

test.describe('inventory admin', () => {
  test('staff add stock to a variant and see it in the history', async ({ page }) => {
    const unique = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const categoryName = `Тест категория ${unique}`;
    const productName = `Тест продукт ${unique}`;

    await login(page, staff.email);
    await page.goto('/admin/inventory');
    await expect(page.getByRole('heading', { level: 1, name: 'Склад' })).toBeVisible();

    // Category
    await page.getByRole('link', { name: '+ Нова категория' }).click();
    await page.getByLabel('Име', { exact: true }).fill(categoryName);
    await page.getByRole('button', { name: 'Запази' }).click();
    await expect(page.getByRole('heading', { level: 2, name: categoryName })).toBeVisible();
    await expect(page.getByText('Все още няма продукти в тази категория.')).toBeVisible();

    // Product
    await page.getByRole('link', { name: '+ Нов продукт' }).click();
    await page.getByLabel('Име', { exact: true }).fill(productName);
    await page.getByRole('button', { name: 'Запази' }).click();
    await expect(page.getByRole('heading', { level: 1, name: productName })).toBeVisible();

    // Variant
    await page.getByRole('button', { name: '+ Нов вариант' }).click();
    await page.getByLabel('Вариант', { exact: true }).fill('ягода');
    await page.getByRole('button', { name: 'Добави вариант' }).click();

    const card = page.getByTestId('variant-card');
    await expect(card).toHaveCount(1);
    await expect(card.getByText('ягода')).toBeVisible();
    await expect(card.locator('strong')).toHaveText('0');

    // Restock +5
    await card.getByLabel('Количество').fill('5');
    await card.getByLabel('Причина').selectOption({ label: 'Доставка' });
    await card.getByRole('button', { name: 'Запиши' }).click();
    await expect(card.locator('strong')).toHaveText('5');

    await card.getByText('История', { exact: true }).click();
    const restockRow = card.getByRole('row').filter({ hasText: 'Доставка' });
    await expect(restockRow).toHaveCount(1);
    await expect(restockRow.getByRole('cell', { name: '+5', exact: true })).toBeVisible();
    await expect(restockRow.getByRole('cell', { name: '5', exact: true })).toBeVisible();
    await expect(restockRow).toContainText(staff.fullName);

    // Writing off more than is in stock is refused and nothing changes
    await card.getByLabel('Количество').fill('-6');
    await card.getByLabel('Причина').selectOption({ label: 'Отписване' });
    await card.getByLabel('Бележка').fill('Счупени бурканчета');
    await card.getByRole('button', { name: 'Запиши' }).click();
    await expect(card.getByRole('alert')).toHaveText('Наличността не може да падне под нула.');
    await expect(card.locator('strong')).toHaveText('5');
    await expect(card.getByRole('row').filter({ hasText: 'Отписване' })).toHaveCount(0);

    // The product shows in the category's table with its quantity
    await page.getByRole('link', { name: '← Склад' }).click();
    const productRow = page.getByRole('row').filter({ hasText: productName });
    await expect(productRow).toContainText('ягода');
    await expect(productRow).toContainText('Активен');
  });

  test('a customer account is refused the inventory pages and API', async ({ page }) => {
    await login(page, customer.email);

    const pageResponse = await page.goto('/admin/inventory');
    expect(pageResponse?.status()).toBe(403);

    for (const path of ['/api/admin/inventory/categories', '/api/admin/inventory/products']) {
      const response = await page.request.get(path);
      expect([401, 403], path).toContain(response.status());
    }

    const movement = await page.request.post(
      '/api/admin/inventory/variants/00000000-0000-4000-8000-000000000000/movements',
      { data: { delta: 1, reason: 'restock' } },
    );
    expect([401, 403]).toContain(movement.status());
  });

  test('photos are scaled down, saved only once uploaded and only from the upload bucket', async ({ page }) => {
    const unique = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const productName = `Тест снимка ${unique}`;

    await login(page, staff.email);
    await page.goto('/admin/inventory/categories/new');
    await page.getByLabel('Име', { exact: true }).fill(`Тест категория ${unique}`);
    await page.getByRole('button', { name: 'Запази' }).click();
    await page.getByRole('link', { name: '+ Нов продукт' }).click();
    await page.getByLabel('Име', { exact: true }).fill(productName);

    // A photo larger than the 1600 px limit, drawn in the browser so no image file is needed
    const bigPng = Buffer.from(
      await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 3200;
        canvas.height = 2400;
        const context = canvas.getContext('2d')!;
        const gradient = context.createLinearGradient(0, 0, 3200, 2400);
        gradient.addColorStop(0, '#ff7a00');
        gradient.addColorStop(1, '#0a2540');
        context.fillStyle = gradient;
        context.fillRect(0, 0, 3200, 2400);
        return canvas.toDataURL('image/png').split(',')[1];
      }),
      'base64',
    );

    // Saving is held back while the photo is still uploading, so the new photo cannot be lost
    await page.route('**/api/admin/inventory/upload', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });
    await page.getByLabel('Снимка', { exact: true }).setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: bigPng });
    await expect(page.getByRole('button', { name: 'Запази' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Премахни снимката' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Запази' })).toBeEnabled();
    await page.unroute('**/api/admin/inventory/upload');

    await page.getByRole('button', { name: 'Запази' }).click();
    await expect(page.getByRole('heading', { level: 1, name: productName })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Премахни снимката' })).toBeVisible();
    const productUrl = page.url();

    // The stored file is the scaled-down WebP, served from the bucket
    const src = (await page.locator('form img').first().getAttribute('src'))!;
    expect(src).toMatch(/\/inventory-images\/products\/[0-9a-f-]{36}\.webp$/);
    expect((await page.request.get(src)).status()).toBe(200);
    const [width, height] = await page.evaluate(async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    }, src);
    expect(Math.max(width, height)).toBeLessThanOrEqual(1600);
    expect([width, height]).toEqual([1600, 1200]);

    // The photo is the product's thumbnail in the products table
    await page.getByRole('link', { name: '← Склад' }).click();
    await expect(page.getByRole('row').filter({ hasText: productName }).locator(`img[src="${src}"]`)).toBeVisible();
    await page.goto(productUrl);
    await expect(page.getByRole('heading', { level: 1, name: productName })).toBeVisible();

    // A text file is refused with the type message and does not replace the photo
    await page.getByLabel('Снимка', { exact: true }).setInputFiles({
      name: 'a.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('not an image'),
    });
    await expect(page.getByText('Невалиден тип файл. Позволени: JPEG, PNG, WebP.')).toBeVisible();

    // The server refuses oversized files (the browser normally scales them down first)
    const tooBig = Buffer.concat([PNG, Buffer.alloc(4 * 1024 * 1024 + 1)]);
    const bigResponse = await page.request.post('/api/admin/inventory/upload', {
      multipart: { file: { name: 'big.png', mimeType: 'image/png', buffer: tooBig } },
    });
    expect(bigResponse.status()).toBe(400);
    expect((await bigResponse.json()).error).toBe('Файлът е прекалено голям (макс. 4 MB).');

    // Only the exact URL of an uploaded file is accepted as a product photo
    const productId = page.url().split('/').pop()!;
    for (const bad of [
      `${src}?x=1`,
      `${src}?`,
      `${src}#`,
      src.replace('/products/', '/products/../products/'),
      src.replace('/products/', '/products/%2e%2e/'),
      src.replace('/products/', '/other/'),
      'https://example.com/products/a.png',
    ]) {
      const response = await page.request.patch(`/api/admin/inventory/products/${productId}`, {
        data: { image_url: bad },
      });
      expect(response.status(), bad).toBe(400);
    }

    // An existing product's photo is saved by the photo control itself
    await page.getByRole('button', { name: 'Премахни снимката' }).click();
    await expect(page.getByText('Снимката е премахната.')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Премахни снимката' })).toHaveCount(0);
  });

  test('a view-only role sees categories, products and stock but no forms', async ({ page, secondPage }) => {
    const unique = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const supportEmail = `sklad.support.${unique}@fitflow.test`;
    const db = testDb();

    await login(page, staff.email);
    const { categoryName, productName, categoryId, productUrl } = await createCategoryProductVariant(page, unique);
    const propertyResponse = await page.request.post(`/api/admin/inventory/categories/${categoryId}/properties`, {
      data: { label: 'Грамаж', applies_to: 'product' },
    });
    expect(propertyResponse.status()).toBe(201);

    const { data: created, error } = await db.auth.admin.createUser({
      email: supportEmail,
      password: PASSWORD,
      email_confirm: true,
    });
    if (error || !created.user) throw error ?? new Error('Could not create the support account.');
    const userId = created.user.id;

    try {
      const { error: profileError } = await db
        .from('user_profiles')
        .update({ user_type: 'staff', staff_role: 'support' })
        .eq('id', userId);
      expect(profileError).toBeNull();

      await login(secondPage, supportEmail);

      // List: data is visible, nothing can be created
      await secondPage.goto(`/admin/inventory?category=${categoryId}`);
      await expect(secondPage.getByRole('link', { name: productName })).toBeVisible();
      await expect(secondPage.getByRole('link', { name: '+ Нова категория' })).toHaveCount(0);
      await expect(secondPage.getByRole('link', { name: '+ Нов продукт' })).toHaveCount(0);
      await expect(secondPage.getByRole('link', { name: 'Редактирай категорията' })).toHaveCount(0);

      // Category detail: the property definitions are readable, not editable
      await secondPage.getByRole('link', { name: 'Преглед на категорията' }).click();
      await expect(secondPage.getByRole('heading', { level: 1, name: `Категория „${categoryName}“` })).toBeVisible();
      await expect(secondPage.getByText('Грамаж')).toBeVisible();
      await expect(secondPage.getByRole('button', { name: 'Запази' })).toHaveCount(0);
      await expect(secondPage.getByRole('button', { name: 'Добави характеристика' })).toHaveCount(0);
      await expect(secondPage.getByRole('button', { name: 'Изтрий' })).toHaveCount(0);
      await expect(secondPage.getByLabel('Име на характеристиката')).toHaveCount(0);

      // Product detail: the product, its variants, stock and history are readable, nothing is editable
      await secondPage.goto(productUrl);
      await expect(secondPage.getByRole('heading', { level: 1, name: productName })).toBeVisible();
      await expect(secondPage.getByTestId('variant-card')).toHaveCount(1);
      await expect(secondPage.getByText('История', { exact: true })).toBeVisible();
      await expect(secondPage.getByRole('button', { name: 'Запази' })).toHaveCount(0);
      await expect(secondPage.getByRole('button', { name: '+ Нов вариант' })).toHaveCount(0);
      await expect(secondPage.getByRole('button', { name: 'Запиши' })).toHaveCount(0);
      await expect(secondPage.getByRole('button', { name: 'Редактирай варианта' })).toHaveCount(0);
      await expect(secondPage.getByLabel('Количество')).toHaveCount(0);

      // The creation and edit pages are refused, and so is the API
      for (const path of ['/admin/inventory/categories/new', `/admin/inventory/products/new?categoryId=${categoryId}`]) {
        const response = await secondPage.goto(path);
        expect(response?.status(), path).toBe(403);
      }
      const variantId = (
        await db.from('inventory_variants').select('id').eq('product_id', productUrl.split('/').pop()!).single()
      ).data!.id;
      const movement = await secondPage.request.post(`/api/admin/inventory/variants/${variantId}/movements`, {
        data: { delta: 1, reason: 'restock' },
      });
      expect(movement.status()).toBe(403);
      const properties = await secondPage.request.post(`/api/admin/inventory/categories/${categoryId}/properties`, {
        data: { label: 'Нещо', applies_to: 'product' },
      });
      expect(properties.status()).toBe(403);
      const history = await secondPage.request.get(`/api/admin/inventory/variants/${variantId}/movements`);
      expect(history.status()).toBe(200);
    } finally {
      await db.auth.admin.deleteUser(userId);
    }
  });
});

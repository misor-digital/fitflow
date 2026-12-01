import { test, expect } from './fixtures';
import { login } from './helpers';
import { customer, staff } from './test-data';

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
});

import { test, expect } from './fixtures';
import { confirmOrder, fillOneTimeOrder, login } from './helpers';
import { customer, staff } from './test-data';

test.describe('admin panel', () => {
  test('a staff member finds a new order in the orders list', async ({ page }) => {
    const email = `admin.spisak.${Date.now()}@fitflow.test`;
    await fillOneTimeOrder(page, { guestEmail: email });
    const orderNumber = await confirmOrder(page);

    await login(page, staff.email);
    const response = await page.goto('/admin/orders');
    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1, name: 'Поръчки' })).toBeVisible();

    await page.getByPlaceholder('Търси по номер, имейл, име...').fill(orderNumber);
    await page.getByRole('button', { name: 'Търси' }).click();
    await expect(page.getByText(orderNumber).first()).toBeVisible();
    await expect(page.getByText(email).first()).toBeVisible();
  });

  test('a customer account is refused the admin panel', async ({ page }) => {
    await login(page, customer.email);

    for (const path of ['/admin', '/admin/orders', '/admin/customers', '/admin/settings']) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(403);
      await expect(page.getByRole('heading', { level: 1, name: 'Нямате достъп' })).toBeVisible();
    }
  });

  test('a customer account is refused the admin API', async ({ page }) => {
    await login(page, customer.email);

    for (const path of ['/api/admin/emails', '/api/admin/campaigns', '/api/admin/feedback']) {
      const response = await page.request.get(path);
      expect([401, 403], path).toContain(response.status());
    }
  });
});

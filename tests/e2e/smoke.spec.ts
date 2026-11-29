import { test, expect } from './fixtures';

/**
 * Read-only smoke tests. They open pages and look; they never submit a form.
 */

test.describe('public pages', () => {
  test('home page shows the hero and a link to the order page', async ({ page }) => {
    const response = await page.goto('/');

    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('АКТИВНИ дами');
    await expect(page.getByRole('link', { name: 'Поръчай сега' }).first()).toHaveAttribute('href', '/order');
  });

  test('FAQ page loads', async ({ page }) => {
    const response = await page.goto('/faqs');

    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1, name: 'Често задавани въпроси' })).toBeVisible();
  });

  test('login page shows the email and password fields', async ({ page }) => {
    const response = await page.goto('/login');

    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1, name: 'Вход' })).toBeVisible();
    await expect(page.locator('#email')).toBeVisible();
    await expect(page.locator('#password')).toBeVisible();
  });

  test('register page shows the registration form', async ({ page }) => {
    const response = await page.goto('/register');

    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1, name: 'Регистрация' })).toBeVisible();
    await expect(page.locator('#firstName')).toBeVisible();
    await expect(page.locator('#lastName')).toBeVisible();
    await expect(page.locator('#email')).toBeVisible();
  });
});

test.describe('access checks for a visitor who is not logged in', () => {
  for (const path of ['/account', '/admin', '/admin/orders']) {
    test(`${path} asks the visitor to log in`, async ({ page }) => {
      const response = await page.goto(path);

      expect(response?.status()).toBe(401);
      await expect(page.getByRole('heading', { level: 1, name: 'Необходимо е вход във системата' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Вход' })).toHaveAttribute('href', '/login');
    });
  }
});

test.describe('order page', () => {
  test('first step shows the box choices with prices', async ({ page }) => {
    const response = await page.goto('/order');

    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 3, name: 'Месечна' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: 'Еднократна' })).toBeVisible();
    await expect(page.getByText('€').first()).toBeVisible();
  });
});

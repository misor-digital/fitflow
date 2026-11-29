import { test, expect } from './fixtures';
import { confirmOrder, confirmationLinkFor, defaultRecipient, fillOneTimeOrder, login, testDb } from './helpers';
import { PASSWORD, customer, customerWithoutPhone, otherCustomer } from './test-data';

test.describe('customer account', () => {
  test('a new customer registers, confirms by email and logs in', async ({ page, secondPage }) => {
    const email = `nova.klientka.${Date.now()}@fitflow.test`;

    await page.goto('/register');
    await page.locator('#firstName').fill('Нова');
    await page.locator('#lastName').fill('Клиентка');
    await page.locator('#email').fill(email);
    await page.locator('#password').fill(PASSWORD);
    await page.locator('#confirmPassword').fill(PASSWORD);
    await page.locator('button[type="submit"]').click();
    await expect(page.getByText('Регистрацията е успешна!')).toBeVisible();

    // The confirmation email is caught by Mailpit in the local stack.
    // Opening its link confirms the account and logs this visitor in.
    await page.goto(await confirmationLinkFor(email));
    await page.goto('/account');
    await expect(page.getByRole('heading', { level: 1, name: 'Моят профил' })).toBeVisible();
    await expect(page.getByText('Нова Клиентка')).toBeVisible();

    // The password chosen at registration works from another browser.
    await login(secondPage, email);
    await secondPage.goto('/account');
    await expect(secondPage.getByRole('heading', { level: 1, name: 'Моят профил' })).toBeVisible();
    await expect(secondPage.getByText(email)).toBeVisible();
  });

  test('an unconfirmed account cannot log in', async ({ page }) => {
    const email = `nepotvardena.${Date.now()}@fitflow.test`;

    await page.goto('/register');
    await page.locator('#firstName').fill('Непотвърдена');
    await page.locator('#lastName').fill('Клиентка');
    await page.locator('#email').fill(email);
    await page.locator('#password').fill(PASSWORD);
    await page.locator('#confirmPassword').fill(PASSWORD);
    await page.locator('button[type="submit"]').click();
    await expect(page.getByText('Регистрацията е успешна!')).toBeVisible();

    await page.goto('/login');
    await page.locator('#email').fill(email);
    await page.locator('#password').fill(PASSWORD);
    await page.locator('button[type="submit"]').click();
    await expect(page.getByText('Невалиден имейл или парола')).toBeVisible();
  });

  test('a logged-in customer places an order and finds it in the account', async ({ page }) => {
    await login(page, customer.email);

    await fillOneTimeOrder(page);
    const orderNumber = await confirmOrder(page);

    const { data: order } = await testDb()
      .from('orders')
      .select('customer_email, user_id')
      .eq('order_number', orderNumber)
      .single();
    expect(order!.customer_email).toBe(customer.email);
    expect(order!.user_id).not.toBeNull();

    await page.goto('/account/orders');
    await expect(page.getByRole('heading', { level: 1, name: 'Моите поръчки' })).toBeVisible();
    await expect(page.locator('main').getByText(orderNumber)).toBeVisible();

    await page.goto(`/account/orders/${orderNumber}`);
    await expect(page.locator('main')).toContainText(defaultRecipient.street);
  });

  // Known bug, not yet fixed. The order API requires a contact phone, but a
  // logged-in customer is never asked for one: the form only reads it from the
  // profile, and the register form does not collect it. The order is refused
  // on the last step with "Телефонният номер е задължителен.", although the
  // recipient phone was entered. Remove `fixme` when this is fixed.
  test.fixme('a customer without a phone in their profile can place an order', async ({ page }) => {
    await login(page, customerWithoutPhone.email);

    await fillOneTimeOrder(page);
    await confirmOrder(page);
  });

  test("a customer cannot open another customer's order", async ({ page, secondPage }) => {
    const theirAddress = { ...defaultRecipient, firstName: 'Елена', lastName: 'Пробна', street: 'бул. Чужда 99' };

    await login(secondPage, otherCustomer.email);
    await fillOneTimeOrder(secondPage, { recipient: theirAddress });
    const orderNumber = await confirmOrder(secondPage);

    await login(page, customer.email);

    // The page streams a loading state first, so the status code is 200 even
    // when the order is refused. What matters is what the visitor sees.
    await page.goto(`/account/orders/${orderNumber}`);
    await expect(page.getByText('This page could not be found')).toBeVisible();
    await expect(page.locator('body')).not.toContainText(theirAddress.street);
    await expect(page.locator('body')).not.toContainText(otherCustomer.email);

    await page.goto('/account/orders');
    await expect(page.getByRole('heading', { level: 1, name: 'Моите поръчки' })).toBeVisible();
    await expect(page.locator('main')).not.toContainText(orderNumber);
  });
});

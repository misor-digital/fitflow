import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { confirmOrder, field, fillOneTimeOrder, login, testDb } from './helpers';
import { staff } from './test-data';

test('one-time personalization can be closed and reopened without changing the order', async ({ page }) => {
  await fillOneTimeOrder(page, { guestEmail: `close.${randomUUID()}@fitflow.test` });
  const number = await confirmOrder(page);
  const { data: before, error } = await testDb().from('orders')
    .select('id,dietary,personalization_token').eq('order_number', number).single();
  expect(error).toBeNull();
  await page.getByRole('button', { name: /персонализирай/ }).click();
  await page.getByRole('button', { name: 'Хранителен режим' }).click();
  await page.getByRole('button', { name: 'Веган', exact: true }).click();
  await page.keyboard.press('Escape');
  // Close via the modal's cancel control if Escape is not handled.
  const cancel = page.getByRole('button', { name: /Отказ/ });
  if (await cancel.isVisible()) await cancel.click();
  await expect(page.getByRole('heading', { name: 'Промяна на предпочитания' })).toBeHidden();
  const { data: after } = await testDb().from('orders')
    .select('id,dietary,personalization_token').eq('order_number', number).single();
  expect(after).toEqual(before);
  await page.reload();
  await page.getByRole('button', { name: /персонализирай/ }).click();
  await expect(page.getByRole('heading', { name: 'Промяна на предпочитания' })).toBeVisible();
});

test('confirmation rejects an order missing the required dietary selection', async ({ page }) => {
  await fillOneTimeOrder(page, { guestEmail: `guard.${randomUUID()}@fitflow.test` });
  await page.evaluate(() => {
    const key = 'fitflow-order-storage';
    const current = JSON.parse(sessionStorage.getItem(key)!);
    current.state.dietary = [];
    sessionStorage.setItem(key, JSON.stringify(current));
  });

  await page.goto('/order/confirm');
  await expect(page).toHaveURL(/\/order$/);
});

test('other dietary restriction requires details before delivery', async ({ page }) => {
  await page.goto('/order?boxType=onetime-standard');
  await page.getByText('Други', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Данни за доставка' })).toBeHidden();
  await page.getByPlaceholder('Какво ограничение?').fill('Без сусам');
  await expect(page.getByRole('heading', { name: 'Данни за доставка' })).toBeVisible();
});

test('expired promo after review is rejected instead of charging the full price', async ({ page }) => {
  const code = `AUDIT${randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase()}`;
  const db = testDb();
  const { error } = await db.from('promo_codes').insert({ code, discount_percent: 10, is_enabled: true });
  expect(error).toBeNull();
  const email = `stale.${randomUUID()}@fitflow.test`;
  await page.goto(`/?promocode=${code}`);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('fitflow-order-storage'))).toContain(code);
  await fillOneTimeOrder(page, { guestEmail: email });
  await expect(page.locator('main')).toContainText('26.91');
  const { error: disableError } = await db.from('promo_codes').update({ is_enabled: false }).eq('code', code);
  expect(disableError).toBeNull();
  const submitted = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/order' && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Потвърждавам поръчката' }).click();
  expect((await submitted).status()).toBe(400);
  const { count } = await db.from('orders').select('id', { head: true, count: 'exact' }).eq('customer_email', email);
  expect(count).toBe(0);
  await page.getByRole('button', { name: 'Премахни промо кода' }).click();
  await expect(page.locator('main')).toContainText('29.90');
  const number = await confirmOrder(page);
  const { data: order } = await db.from('orders').select('promo_code,final_price_eur').eq('order_number', number).single();
  expect(order!.promo_code).toBeNull();
  expect(Number(order!.final_price_eur)).toBe(29.9);
});

test('staff subscription and address belong to the selected customer', async ({ page }) => {
  const email = `staff-target.${randomUUID()}@fitflow.test`;
  const { data: target, error } = await testDb().auth.admin.createUser({
    email, email_confirm: true, user_metadata: { full_name: 'Тестова Клиентка' },
  });
  expect(error).toBeNull();
  await login(page, staff.email);
  await page.goto('/order?boxType=monthly-standard');
  await page.getByText('Не', { exact: true }).click();
  await page.locator('#admin-customer-firstName').fill('Тестова');
  await page.locator('#admin-customer-lastName').fill('Клиентка');
  await page.locator('#admin-customer-email').fill(email);
  await page.locator('#admin-customer-email').blur();
  await expect(page.locator('#admin-customer-email')).toHaveAttribute('readonly', '');
  await page.getByRole('button', { name: /До адрес/ }).click();
  await field(page, 'Име на получател').fill('Тестова');
  await field(page, 'Фамилия на получател').fill('Клиентка');
  await field(page, 'Телефон').fill('0888111222');
  await field(page, 'Град').fill('София');
  await field(page, 'Пощенски код').fill('1000');
  await field(page, 'Адрес (улица, номер)').fill('ул. Тестова 99');
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  const submitted = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/subscription' && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Потвърждавам поръчката' }).click();
  const response = await submitted;
  expect(response.request().postDataJSON().onBehalfOfUserId).toBe(target.user!.id);
  expect(response.status()).toBe(201);
  const { subscription } = await response.json();
  expect(subscription.user_id).toBe(target.user!.id);
  const { data: address } = await testDb().from('addresses').select('user_id')
    .eq('id', subscription.default_address_id).single();
  expect(address?.user_id).toBe(target.user!.id);
});

for (const path of ['/api/order', '/api/subscription'] as const) {
  test(`${path} rejects a null JSON root`, async ({ page }) => {
    const response = await page.request.post(path, { data: null });
    expect(response.status()).toBe(400);
  });
}

test('rapid repeated confirmation creates only one order', async ({ page }) => {
  const email = `double.${randomUUID()}@fitflow.test`;
  await fillOneTimeOrder(page, { guestEmail: email });
  let submissions = 0;
  await page.route('**/api/order', async (route) => {
    if (route.request().method() === 'POST') {
      submissions++;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    await route.continue();
  });
  await page.getByRole('button', { name: 'Потвърждавам поръчката' }).evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(page.getByRole('heading', { name: /благодарим/i })).toBeVisible();
  const { count, error } = await testDb().from('orders').select('id', { head: true, count: 'exact' })
    .eq('customer_email', email);
  expect(error).toBeNull();
  expect(submissions).toBe(1);
  expect(count).toBe(1);
});

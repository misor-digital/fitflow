import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { confirmOrder, defaultRecipient, field, login, testDb } from './helpers';
import { PASSWORD } from './test-data';

const OTHER_MESSAGE = 'Опиши какво е ограничението.';
const SIZE_MESSAGE = 'Избери размер за горна и долна част.';
const DIETARY_MESSAGE = 'Избери поне един отговор.';

/** Opens /order, picks the one-time standard box and answers dietary with "Не". */
async function startStandardOrder(page: Page) {
  await page.goto('/order');
  await page.getByRole('heading', { level: 3, name: 'Еднократна' }).waitFor();
  await page.getByRole('heading', { level: 4, name: 'Стандартна' }).nth(1).click();
  await page.getByText('Не', { exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
}

/** Fills the guest contact and the address form (recipient follows the contact). */
async function fillGuestDelivery(page: Page, email: string) {
  await page.getByRole('button', { name: 'Продължи като гост' }).click();
  await field(page, 'Име').fill(defaultRecipient.firstName);
  await field(page, 'Фамилия').fill(defaultRecipient.lastName);
  await field(page, 'Имейл').fill(email);
  await field(page, 'Телефон', 0).fill(defaultRecipient.phone);
  await page.getByRole('button', { name: /До адрес/ }).click();
  await field(page, 'Град').fill(defaultRecipient.city);
  await field(page, 'Пощенски код').fill(defaultRecipient.postalCode);
  await field(page, 'Адрес (улица, номер)').fill(defaultRecipient.street);
}

test('ticking "other" without text keeps the delivery form and is caught on "Напред"', async ({ page }) => {
  const email = `sticky.${randomUUID()}@fitflow.test`;
  await startStandardOrder(page);
  await fillGuestDelivery(page, email);

  await page.getByText('Други', { exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
  await expect(field(page, 'Име')).toHaveValue(defaultRecipient.firstName);
  await expect(field(page, 'Имейл')).toHaveValue(email);
  await expect(field(page, 'Адрес (улица, номер)')).toHaveValue(defaultRecipient.street);
  await expect(page.getByText(OTHER_MESSAGE)).toBeHidden();

  await page.getByRole('button', { name: 'Напред' }).click();
  await expect(page.getByText(OTHER_MESSAGE)).toBeVisible();
  await expect(page.getByText(OTHER_MESSAGE)).toBeInViewport();
  await expect(page).toHaveURL(/\/order$/);

  await page.getByPlaceholder('Какво ограничение?').fill('Без сусам');
  await expect(page.getByText(OTHER_MESSAGE)).toBeHidden();
  await page.getByRole('button', { name: 'Напред' }).click();

  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();
  await expect(page.getByText(`${defaultRecipient.firstName} ${defaultRecipient.lastName}`).first()).toBeVisible();
  await expect(page.getByText(defaultRecipient.street).first()).toBeVisible();
});

test('clearing every dietary answer keeps the delivery form and is caught on "Напред"', async ({ page }) => {
  await startStandardOrder(page);
  await fillGuestDelivery(page, `sticky.${randomUUID()}@fitflow.test`);

  // "Други" with text, then untick it so no dietary answer is left.
  await page.getByText('Други', { exact: true }).click();
  await page.getByPlaceholder('Какво ограничение?').fill('Без сусам');
  await page.getByText('Други', { exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
  await expect(field(page, 'Адрес (улица, номер)')).toHaveValue(defaultRecipient.street);

  await page.getByRole('button', { name: 'Напред' }).click();
  await expect(page.getByText(DIETARY_MESSAGE)).toBeVisible();
  await expect(page).toHaveURL(/\/order$/);

  await page.getByText('Не', { exact: true }).click();
  await expect(page.getByText(DIETARY_MESSAGE)).toBeHidden();
});

test('switching to a premium box keeps the delivery form and asks for sizes on "Напред"', async ({ page }) => {
  await startStandardOrder(page);
  await fillGuestDelivery(page, `sticky.${randomUUID()}@fitflow.test`);

  await page.getByRole('heading', { level: 4, name: 'Премиум', exact: true }).nth(1).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
  await expect(field(page, 'Адрес (улица, номер)')).toHaveValue(defaultRecipient.street);

  await page.getByRole('button', { name: 'Напред' }).click();
  await expect(page.getByText(SIZE_MESSAGE)).toBeVisible();
  await expect(page).toHaveURL(/\/order$/);

  await page.getByRole('button', { name: 'M', exact: true }).nth(0).click();
  await page.getByRole('button', { name: 'L', exact: true }).nth(1).click();
  await expect(page.getByText(SIZE_MESSAGE)).toBeHidden();
  await page.getByRole('button', { name: 'Напред' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();
});

test('typed guest contact and address survive a reload', async ({ page }) => {
  const email = `reload.${randomUUID()}@fitflow.test`;
  await startStandardOrder(page);
  await fillGuestDelivery(page, email);

  await page.reload();
  await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
  await expect(field(page, 'Име')).toHaveValue(defaultRecipient.firstName);
  await expect(field(page, 'Фамилия')).toHaveValue(defaultRecipient.lastName);
  await expect(field(page, 'Имейл')).toHaveValue(email);
  await expect(field(page, 'Телефон', 0)).toHaveValue(defaultRecipient.phone);
  await expect(field(page, 'Град')).toHaveValue(defaultRecipient.city);
  await expect(field(page, 'Адрес (улица, номер)')).toHaveValue(defaultRecipient.street);
  await expect(field(page, 'Име на получател')).toHaveValue(defaultRecipient.firstName);
});

test('a fresh visit hides the delivery form until the questions are answered', async ({ page }) => {
  await page.goto('/order');
  await page.getByRole('heading', { level: 3, name: 'Еднократна' }).waitFor();
  await page.getByRole('heading', { level: 4, name: 'Премиум', exact: true }).nth(1).click();
  await page.getByText('Не', { exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeHidden();
  await page.getByRole('button', { name: 'M', exact: true }).nth(0).click();
  await page.getByRole('button', { name: 'L', exact: true }).nth(1).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
});

test('"Напред" shows the question error and the delivery errors on the same click', async ({ page }) => {
  await startStandardOrder(page);
  await page.getByRole('heading', { level: 4, name: 'Премиум', exact: true }).nth(1).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
  await page.getByRole('button', { name: 'Продължи като гост' }).click();
  await page.getByRole('button', { name: /До адрес/ }).click();

  await page.getByRole('button', { name: 'Напред' }).click();
  await expect(page.getByText(SIZE_MESSAGE)).toBeVisible();
  await expect(page.getByText(SIZE_MESSAGE)).toBeInViewport();
  await expect(page.getByText('Името трябва да е поне 2 символа')).toBeVisible();
  await expect(page).toHaveURL(/\/order$/);
});

test('a guest recipient is not mistaken for a different person because of a trailing space', async ({ page }) => {
  const email = `space.${randomUUID()}@fitflow.test`;
  await startStandardOrder(page);
  await fillGuestDelivery(page, email);
  await field(page, 'Име').fill(`${defaultRecipient.firstName} `);
  await page.getByRole('button', { name: 'Напред' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
  await field(page, 'Име').fill('Мария');
  await page.getByRole('button', { name: 'Напред' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();
  await expect(page.locator('main')).toContainText(`Мария ${defaultRecipient.lastName}`);
  await expect(page.locator('main')).not.toContainText(defaultRecipient.firstName);

  const number = await confirmOrder(page);
  const { data } = await testDb().from('orders').select('customer_first_name, shipping_address').eq('order_number', number).single();
  expect(data?.customer_first_name).toBe('Мария');
  expect(data?.shipping_address).toMatchObject({ first_name: 'Мария', last_name: defaultRecipient.lastName });
});

test('editing a new address after going back from review is what the review shows and what is ordered', async ({ page }) => {
  const email = `sticky.customer.${randomUUID()}@fitflow.test`;
  const { data: created, error: createError } = await testDb().auth.admin.createUser({
    email, password: PASSWORD, email_confirm: true, user_metadata: { full_name: 'Тестова Клиентка' },
  });
  expect(createError).toBeNull();
  const { error: profileError } = await testDb().from('user_profiles')
    .update({ phone: '0888111222' }).eq('id', created.user!.id);
  expect(profileError).toBeNull();
  const { error: addressError } = await testDb().from('addresses').insert([
    {
      user_id: created.user!.id, first_name: 'Първа', last_name: 'Получателка', phone: '0888111222',
      city: 'София', postal_code: '1000', street_address: 'ул. Първа 1', is_default: true,
    },
    {
      user_id: created.user!.id, first_name: 'Втора', last_name: 'Получателка', phone: '0888222333',
      city: 'Варна', postal_code: '9000', street_address: 'ул. Втора 2', is_default: false,
    },
  ]);
  expect(addressError).toBeNull();
  await login(page, email);

  await page.goto('/order');
  await page.getByRole('heading', { level: 3, name: 'Еднократна' }).waitFor();
  await page.getByRole('heading', { level: 4, name: 'Стандартна' }).nth(1).click();
  const loaded = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/address' && response.request().method() === 'GET');
  await page.getByText('Не', { exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
  await loaded;
  await page.getByRole('button', { name: 'Напред' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();
  await expect(page.locator('main')).toContainText('ул. Първа 1');

  await page.goBack();
  await page.getByRole('button', { name: '+ Добави нов адрес' }).click();
  await field(page, 'Адрес (улица, номер)').fill('ул. Нова 5');
  await page.goForward();

  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();
  await expect(page.locator('main')).toContainText('ул. Нова 5');
  await expect(page.locator('main')).not.toContainText('ул. Първа 1');

  const number = await confirmOrder(page);
  const { data } = await testDb().from('orders').select('shipping_address').eq('order_number', number).single();
  expect(data?.shipping_address).toMatchObject({ street_address: 'ул. Нова 5' });
});

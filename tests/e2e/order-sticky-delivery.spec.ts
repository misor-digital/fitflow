import { createHash, randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { confirmOrder, defaultRecipient, field, login, testDb } from './helpers';
import { PASSWORD, staff } from './test-data';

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
  // The recipient is the contact: the checkbox is unticked and the recipient fields are hidden.
  await expect(page.getByLabel('Получателят е друг човек')).not.toBeChecked();
  await expect(field(page, 'Име на получател')).toBeHidden();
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

/** Creates a signed-up customer with two saved addresses (the first is the default). */
async function createCustomerWithAddresses() {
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
  return email;
}

/** Signed-in customer: standard box, "Не", "Напред" with the default saved address, review is open. */
async function reviewDefaultSavedAddress(page: Page, email: string) {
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
}

test('a new address edited after going back from review is confirmed with "Напред" before it is shown or ordered', async ({ page }) => {
  // Records whether the submit button was ever in the page, so that a button
  // that is on screen only for a moment before the redirect is caught too.
  await page.addInitScript(() => {
    const w = window as unknown as { __sawSubmit: boolean };
    w.__sawSubmit = false;
    new MutationObserver(() => {
      if ([...document.querySelectorAll('button')].some((b) => b.textContent?.includes('Потвърждавам поръчката'))) {
        w.__sawSubmit = true;
      }
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  const sawSubmit = () => page.evaluate(() => (window as unknown as { __sawSubmit: boolean }).__sawSubmit);

  await reviewDefaultSavedAddress(page, await createCustomerWithAddresses());

  await page.goBack();
  await page.getByRole('button', { name: '+ Добави нов адрес' }).click();
  await field(page, 'Адрес (улица, номер)').fill('ул. Нова 5');
  await page.evaluate(() => { (window as unknown as { __sawSubmit: boolean }).__sawSubmit = false; });
  await page.goForward();

  // The edit was not confirmed yet, so Forward does not reach the review.
  await expect(page).toHaveURL(/\/order$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Потвърждавам поръчката' })).toHaveCount(0);
  expect(await sawSubmit()).toBe(false);
  await expect(field(page, 'Адрес (улица, номер)')).toHaveValue('ул. Нова 5');

  await page.getByRole('button', { name: 'Напред' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();
  await expect(page.locator('main')).toContainText('ул. Нова 5');
  await expect(page.locator('main')).not.toContainText('ул. Първа 1');

  const number = await confirmOrder(page);
  const { data } = await testDb().from('orders').select('shipping_address').eq('order_number', number).single();
  expect(data?.shipping_address).toMatchObject({ street_address: 'ул. Нова 5' });
});

test('leaving the new-address form restores the saved address, and Forward waits for "Напред"', async ({ page }) => {
  await reviewDefaultSavedAddress(page, await createCustomerWithAddresses());

  await page.goBack();
  await page.getByRole('button', { name: '+ Добави нов адрес' }).click();
  await field(page, 'Адрес (улица, номер)').fill('ул. Изоставена 9');
  await page.getByRole('button', { name: '← Назад към запазените адреси' }).click();
  await expect(page.getByRole('button', { name: '+ Добави нов адрес' })).toBeVisible();
  await page.goForward();

  await expect(page).toHaveURL(/\/order$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeHidden();
  // The abandoned draft is not what the list (or a reload) comes back to.
  await expect(page.getByRole('button', { name: '+ Добави нов адрес' })).toBeVisible();
  await expect(page.getByText('ул. Първа 1')).toBeVisible();

  await page.getByRole('button', { name: 'Напред' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();
  await expect(page.locator('main')).toContainText('ул. Първа 1');
  await expect(page.locator('main')).not.toContainText('ул. Изоставена 9');

  const number = await confirmOrder(page);
  const { data } = await testDb().from('orders').select('shipping_address').eq('order_number', number).single();
  expect(data?.shipping_address).toMatchObject({ street_address: 'ул. Първа 1' });
});

test('a non-default saved address chosen before opening the new-address form is still the choice after a reload', async ({ page }) => {
  await reviewDefaultSavedAddress(page, await createCustomerWithAddresses());

  // Choose and confirm the second (non-default) saved address.
  await page.goBack();
  await page.getByText('ул. Втора 2').click();
  await page.getByRole('button', { name: 'Напред' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();
  await expect(page.locator('main')).toContainText('ул. Втора 2');

  await page.goBack();
  await page.getByRole('button', { name: '+ Добави нов адрес' }).click();
  await page.reload();
  const back = page.getByRole('button', { name: '← Назад към запазените адреси' });
  await expect(back).toBeVisible();
  await back.click();
  // The saved list comes back to the earlier choice, not to the default.
  await page.getByRole('button', { name: 'Напред' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();
  await expect(page.locator('main')).toContainText('ул. Втора 2');
  await expect(page.locator('main')).not.toContainText('ул. Първа 1');

  const number = await confirmOrder(page);
  const { data } = await testDb().from('orders').select('shipping_address').eq('order_number', number).single();
  expect(data?.shipping_address).toMatchObject({ street_address: 'ул. Втора 2' });
});

test('switching a guest to login after going back from review does not leave a review that cannot be submitted', async ({ page }) => {
  const orderRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/order' && request.method() === 'POST') orderRequests.push(request.url());
  });
  await startStandardOrder(page);
  await fillGuestDelivery(page, `login.switch.${randomUUID()}@fitflow.test`);
  await page.getByRole('button', { name: 'Напред' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();

  await page.goBack();
  await page.getByRole('button', { name: 'Вход в акаунт' }).click();
  await page.goForward();

  await expect(page).toHaveURL(/\/order$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Потвърждавам поръчката' })).toBeHidden();
  expect(orderRequests).toEqual([]);
});

/**
 * Signed-in customer with saved addresses: standard box, "Не", then the new
 * address form with only a street, a recipient and a phone typed, no "Напред".
 */
async function typeNewAddressWithoutConfirming(page: Page, email: string) {
  await login(page, email);
  await page.goto('/order');
  await page.getByRole('heading', { level: 3, name: 'Еднократна' }).waitFor();
  await page.getByRole('heading', { level: 4, name: 'Стандартна' }).nth(1).click();
  await page.getByText('Не', { exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
  await page.getByRole('button', { name: '+ Добави нов адрес' }).click();
  await page.getByRole('button', { name: /До адрес/ }).click();
  await field(page, 'Име на получател').fill('Забравена');
  await field(page, 'Телефон').fill('0877000111');
  await field(page, 'Адрес (улица, номер)').fill('ул. Забравена 77');
}

test('a customer who reloads keeps a partly typed new address and the form it is in', async ({ page }) => {
  await typeNewAddressWithoutConfirming(page, await createCustomerWithAddresses());

  await page.reload();
  await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
  await expect(page.getByRole('button', { name: '+ Добави нов адрес' })).toBeHidden();
  await expect(field(page, 'Адрес (улица, номер)')).toHaveValue('ул. Забравена 77');
  await expect(field(page, 'Име на получател')).toHaveValue('Забравена');
  await expect(field(page, 'Телефон')).toHaveValue('0877000111');
});

/**
 * Makes the inline sign-in code "123456" for the email (the mail is not sent),
 * then signs in as that existing account from the guest form with "Вход в акаунт".
 */
async function signInInline(page: Page, email: string) {
  const otp = '123456';
  await page.route('**/api/auth/send-otp', async (route) => {
    const { error: otpError } = await testDb().from('email_otp_verifications').upsert({
      email, otp_hash: createHash('sha256').update(otp).digest('hex'),
      attempts: 0, expires_at: new Date(Date.now() + 600_000).toISOString(),
    });
    expect(otpError).toBeNull();
    await route.fulfill({ json: { success: true, expiresInSeconds: 600 } });
  });
  await page.getByRole('button', { name: 'Вход в акаунт' }).click();
  await page.getByRole('button', { name: 'Вече имам акаунт', exact: true }).click();
  await page.locator('#inline-auth-email').fill(email);
  await page.getByRole('button', { name: 'Изпрати код за потвърждение' }).click();
  const verifyOtpResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/auth/verify-otp' && response.request().method() === 'POST');
  const profileResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/auth/profile' && response.request().method() === 'GET');
  for (let i = 0; i < 6; i++) {
    const digit = page.getByRole('textbox', { name: `Цифра ${i + 1} от 6`, exact: true });
    await digit.fill(otp[i]);
    await expect(digit).toHaveValue(otp[i]);
  }
  expect((await verifyOtpResponse).status()).toBe(200);
  expect((await profileResponse).status()).toBe(200);
  await expect(page.getByText('Здравейте,', { exact: false })).toBeVisible();
}

test('a guest who fills the delivery form and signs in inline keeps what was typed', async ({ page }) => {
  const email = `inline.guest.${randomUUID()}@fitflow.test`;
  const { error } = await testDb().auth.admin.createUser({
    email, email_confirm: true, user_metadata: { full_name: 'Тестова Клиентка' },
  });
  expect(error).toBeNull();

  await startStandardOrder(page);
  await fillGuestDelivery(page, `typed.${randomUUID()}@fitflow.test`);
  // Reloaded, so the form is the one restored from the draft.
  await page.reload();
  await expect(field(page, 'Адрес (улица, номер)')).toHaveValue(defaultRecipient.street);

  await signInInline(page, email);
  await expect(page.getByRole('button', { name: '+ Добави нов адрес' })).toBeHidden();
  await expect(field(page, 'Адрес (улица, номер)')).toHaveValue(defaultRecipient.street);

  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();
  await expect(page.locator('main')).toContainText(defaultRecipient.street);
});

test('a guest who confirmed an address, went back and signs in to an account with saved addresses keeps the typed address', async ({ page }) => {
  const email = await createCustomerWithAddresses();
  await startStandardOrder(page);
  await fillGuestDelivery(page, `typed.${randomUUID()}@fitflow.test`);
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();
  await expect(page.locator('main')).toContainText(defaultRecipient.street);

  await page.goBack();
  await expect(field(page, 'Адрес (улица, номер)')).toHaveValue(defaultRecipient.street);
  await signInInline(page, email);

  // The saved list does not take over: the typed address is still the delivery.
  // Waiting for the form's own "back" link means the saved addresses have loaded.
  await expect(page.getByRole('button', { name: '← Назад към запазените адреси' })).toBeVisible();
  await expect(page.getByRole('button', { name: '+ Добави нов адрес' })).toBeHidden();
  await expect(field(page, 'Адрес (улица, номер)')).toHaveValue(defaultRecipient.street);
  await expect(page.getByText('ул. Първа 1')).toBeHidden();

  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();
  await expect(page.locator('main')).toContainText(defaultRecipient.street);
  await expect(page.locator('main')).not.toContainText('ул. Първа 1');
});

test('staff going back to an on-behalf subscription and forward to the review again are not sent back by a late customer lookup', async ({ page }) => {
  const email = `late.lookup.${randomUUID()}@fitflow.test`;
  const { error } = await testDb().auth.admin.createUser({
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
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();

  // The lookup that starts when the form is shown again answers late.
  await page.route('**/api/admin/customer-lookup*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  const lookedUp = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/admin/customer-lookup');
  await page.goBack();
  await expect(page.getByText('Проверяване...')).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();

  await lookedUp;
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/order\/confirm$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Потвърждавам поръчката' })).toBeVisible();
});

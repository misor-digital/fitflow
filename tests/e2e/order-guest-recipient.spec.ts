import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { confirmOrder, defaultRecipient, field, testDb } from './helpers';

const CHECKBOX = 'Получателят е друг човек';
const OTHER = { firstName: 'Друга', lastName: 'Получателка', phone: '0888999888' };

type Delivery = 'address' | 'speedy_office' | 'speedy_automat';

/** Guest: standard box, "Не", "Продължи като гост" and the contact filled in. Returns the guest email. */
async function startGuestOrder(page: Page) {
  const email = `recipient.${randomUUID()}@fitflow.test`;
  await page.goto('/order');
  await page.getByRole('heading', { level: 3, name: 'Еднократна' }).waitFor();
  await page.getByRole('heading', { level: 4, name: 'Стандартна' }).nth(1).click();
  await page.getByText('Не', { exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
  await page.getByRole('button', { name: 'Продължи като гост' }).click();
  await field(page, 'Име').fill(defaultRecipient.firstName);
  await field(page, 'Фамилия').fill(defaultRecipient.lastName);
  await field(page, 'Имейл').fill(email);
  await field(page, 'Телефон', 0).fill(defaultRecipient.phone);
  return email;
}

/** Chooses the delivery method and fills the address, or picks a Speedy point with the simulated widget message. */
async function fillDelivery(page: Page, delivery: Delivery) {
  await page.getByRole('button', {
    name: delivery === 'address' ? /До адрес/ : delivery === 'speedy_office' ? /Speedy офис/ : /Speedy автомат/,
  }).click();
  if (delivery === 'address') {
    await field(page, 'Град').fill(defaultRecipient.city);
    await field(page, 'Пощенски код').fill(defaultRecipient.postalCode);
    await field(page, 'Адрес (улица, номер)').fill(defaultRecipient.street);
  } else {
    await page.locator('iframe[title="Избор на офис на Speedy"]').waitFor();
    await page.evaluate((method) => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://services.speedy.bg',
        data: { id: '999999', name: 'Тестов пункт', fullAddressString: 'София, ул. Тестова 99', type: method === 'speedy_automat' ? 'APT' : 'OFFICE' },
      }));
    }, delivery);
    await expect(page.getByText('Тестов пункт', { exact: true })).toBeVisible();
  }
}

async function expectRecipientHidden(page: Page) {
  await expect(page.getByLabel(CHECKBOX)).toBeVisible();
  await expect(page.getByLabel(CHECKBOX)).not.toBeChecked();
  await expect(field(page, 'Име на получател')).toHaveCount(0);
  await expect(field(page, 'Фамилия на получател')).toHaveCount(0);
  // Only the contact "Телефон" is left.
  await expect(field(page, 'Телефон', 0)).toHaveCount(1);
  await expect(field(page, 'Телефон', 1)).toHaveCount(0);
}

async function toReview(page: Page) {
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();
}

async function savedOrder(number: string) {
  const { data, error } = await testDb().from('orders')
    .select('customer_first_name, customer_last_name, customer_phone, shipping_address')
    .eq('order_number', number).single();
  expect(error).toBeNull();
  return data!;
}

test('a guest sees the recipient checkbox unticked and no recipient fields for address, office and automat', async ({ page }) => {
  await startGuestOrder(page);
  for (const delivery of ['address', 'speedy_office', 'speedy_automat'] as const) {
    await page.getByRole('button', {
      name: delivery === 'address' ? /До адрес/ : delivery === 'speedy_office' ? /Speedy офис/ : /Speedy автомат/,
    }).click();
    await expectRecipientHidden(page);
  }
});

for (const delivery of ['address', 'speedy_office'] as const) {
  test(`guest ${delivery} order with the checkbox unticked has the contact as recipient`, async ({ page }) => {
    await startGuestOrder(page);
    await fillDelivery(page, delivery);
    await expectRecipientHidden(page);
    await toReview(page);
    await expect(page.locator('main')).toContainText(`${defaultRecipient.firstName} ${defaultRecipient.lastName}`);

    const order = await savedOrder(await confirmOrder(page));
    expect(order).toMatchObject({
      customer_first_name: defaultRecipient.firstName,
      customer_last_name: defaultRecipient.lastName,
      customer_phone: defaultRecipient.phone,
      shipping_address: {
        first_name: defaultRecipient.firstName,
        last_name: defaultRecipient.lastName,
        phone: defaultRecipient.phone,
      },
    });
  });
}

test('the recipient follows the contact while the checkbox is unticked, also after a reload', async ({ page }) => {
  await startGuestOrder(page);
  await fillDelivery(page, 'address');
  await field(page, 'Име').fill('Мария');
  await field(page, 'Телефон', 0).fill('0877111222');
  await page.reload();
  await expect(field(page, 'Име')).toHaveValue('Мария');
  await expectRecipientHidden(page);

  await toReview(page);
  const order = await savedOrder(await confirmOrder(page));
  expect(order.customer_first_name).toBe('Мария');
  expect(order.shipping_address).toMatchObject({ first_name: 'Мария', last_name: defaultRecipient.lastName, phone: '0877111222' });
});

test('a different recipient is stored in the address and the contact stays the customer', async ({ page }) => {
  await startGuestOrder(page);
  await fillDelivery(page, 'address');

  await page.getByLabel(CHECKBOX).check();
  // Ticked for the first time: the recipient fields start empty, with their usual labels.
  await expect(field(page, 'Име на получател')).toHaveValue('');
  await expect(field(page, 'Фамилия на получател')).toHaveValue('');
  await expect(field(page, 'Телефон', 1)).toHaveValue('');
  await field(page, 'Име на получател').fill(OTHER.firstName);
  await field(page, 'Фамилия на получател').fill(OTHER.lastName);
  await field(page, 'Телефон', 1).fill(OTHER.phone);
  // Contact typing does not touch a different recipient.
  await field(page, 'Име').fill('Мария');
  await expect(field(page, 'Име на получател')).toHaveValue(OTHER.firstName);

  await toReview(page);
  await expect(page.locator('main')).toContainText(`${OTHER.firstName} ${OTHER.lastName}`);

  // Back from the review: ticked, with the recipient filled in.
  await page.goBack();
  await expect(page.getByLabel(CHECKBOX)).toBeChecked();
  await expect(field(page, 'Име на получател')).toHaveValue(OTHER.firstName);
  await expect(field(page, 'Фамилия на получател')).toHaveValue(OTHER.lastName);
  await expect(field(page, 'Телефон', 1)).toHaveValue(OTHER.phone);
  await expect(field(page, 'Име')).toHaveValue('Мария');
  await toReview(page);

  const order = await savedOrder(await confirmOrder(page));
  expect(order).toMatchObject({
    customer_first_name: 'Мария',
    customer_last_name: defaultRecipient.lastName,
    customer_phone: defaultRecipient.phone,
    shipping_address: { first_name: OTHER.firstName, last_name: OTHER.lastName, phone: OTHER.phone },
  });
});

test('a different Speedy recipient survives a reload with the checkbox ticked', async ({ page }) => {
  await startGuestOrder(page);
  await fillDelivery(page, 'speedy_office');
  await page.getByLabel(CHECKBOX).check();
  await field(page, 'Име на получател').fill(OTHER.firstName);
  await field(page, 'Фамилия на получател').fill(OTHER.lastName);
  await field(page, 'Телефон', 1).fill(OTHER.phone);

  await page.reload();
  await expect(page.getByLabel(CHECKBOX)).toBeChecked();
  await expect(field(page, 'Име на получател')).toHaveValue(OTHER.firstName);
  await expect(field(page, 'Телефон', 1)).toHaveValue(OTHER.phone);
});

test('ticking, entering a different recipient and unticking uses the contact', async ({ page }) => {
  await startGuestOrder(page);
  await fillDelivery(page, 'address');

  await page.getByLabel(CHECKBOX).check();
  await field(page, 'Име на получател').fill(OTHER.firstName);
  await field(page, 'Фамилия на получател').fill(OTHER.lastName);
  await field(page, 'Телефон', 1).fill(OTHER.phone);
  await page.getByLabel(CHECKBOX).uncheck();
  await expectRecipientHidden(page);

  await toReview(page);
  await expect(page.locator('main')).toContainText(`${defaultRecipient.firstName} ${defaultRecipient.lastName}`);
  await expect(page.locator('main')).not.toContainText(OTHER.firstName);

  // Back from the review the recipient is the contact again, so the box is unticked.
  await page.goBack();
  await expectRecipientHidden(page);
  await toReview(page);

  const order = await savedOrder(await confirmOrder(page));
  expect(order.shipping_address).toMatchObject({
    first_name: defaultRecipient.firstName,
    last_name: defaultRecipient.lastName,
    phone: defaultRecipient.phone,
  });
  expect(order.shipping_address).not.toMatchObject({ first_name: OTHER.firstName });
});

for (const delivery of ['address', 'speedy_office'] as const) {
  test(`with the checkbox unticked, ${delivery} errors show under the contact fields and block "Напред"`, async ({ page }) => {
    await startGuestOrder(page);
    await field(page, 'Име').fill('');
    await field(page, 'Телефон', 0).fill('');
    await page.getByRole('button', {
      name: delivery === 'address' ? /До адрес/ : /Speedy офис/,
    }).click();
    await expectRecipientHidden(page);

    await page.getByRole('button', { name: 'Напред', exact: true }).click();
    await expect(page.getByText('Името трябва да е поне 2 символа')).toBeVisible();
    await expect(page.getByText('Телефонният номер е задължителен')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeHidden();
    await expect(page).toHaveURL(/\/order$/);
  });
}

import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { confirmOrder, field, fillOneTimeOrder, login, testDb } from './helpers';
import { PASSWORD, staff } from './test-data';

const NOTES = 'Моля, кутията да е без допълнителна опаковка.';
const NOTES_LABEL = 'Бележки към поръчката';

/** The notes subsection within "Данни за поръчката" on the review page. */
function reviewNotesHeading(page: Page) {
  return page.getByRole('heading', { level: 4, name: NOTES_LABEL, exact: true });
}

test('a guest order keeps the typed notes without counting as personalization', async ({ page }) => {
  const email = `notes.${randomUUID()}@fitflow.test`;
  await fillOneTimeOrder(page, { guestEmail: email, notes: NOTES });

  const card = page.locator('div.shadow-lg').filter({ has: page.getByRole('heading', { name: 'Данни за поръчката', exact: true }) }).last();
  await expect(card).toContainText(NOTES);
  await expect(card.getByRole('heading', { level: 4, name: NOTES_LABEL, exact: true })).toBeVisible();
  // Notes are inside the order-data section, before delivery details.
  const headings = await page.getByRole('heading', { level: 3 }).allInnerTexts();
  expect(headings.indexOf('Данни за поръчката')).toBeGreaterThan(-1);
  expect(headings.indexOf('Данни за доставка')).toBe(headings.indexOf('Данни за поръчката') + 1);

  const number = await confirmOrder(page);
  const { data, error } = await testDb().from('orders')
    .select('additional_notes,wants_personalization,dietary,sports,colors,flavors')
    .eq('order_number', number).single();
  expect(error).toBeNull();
  expect(data).toMatchObject({ additional_notes: NOTES, wants_personalization: false, dietary: ['none'] });

  // The thank-you popup no longer offers notes and leaves them as stored
  await page.getByRole('button', { name: /персонализирай/ }).click();
  await expect(page.getByRole('heading', { name: 'Промяна на предпочитания' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Допълнителни бележки' })).toHaveCount(0);
  await expect(page.getByText('Допълнителни бележки')).toHaveCount(0);
  await page.getByRole('button', { name: 'Хранителен режим' }).click();
  await page.getByRole('button', { name: 'Веган', exact: true }).click();
  const saved = page.waitForResponse((response) =>
    new URL(response.url()).pathname.startsWith('/api/order/') && response.request().method() === 'PATCH');
  await page.getByRole('button', { name: 'Запази', exact: true }).click();
  const response = await saved;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON().preferences).not.toHaveProperty('additional_notes');
  const { data: after } = await testDb().from('orders')
    .select('additional_notes,dietary,wants_personalization').eq('order_number', number).single();
  expect(after).toMatchObject({ additional_notes: NOTES, dietary: ['vegan'], wants_personalization: false });
});

test('notes of a placed order are not prefilled in the next order after following a thank-you link', async ({ page }) => {
  await fillOneTimeOrder(page, { guestEmail: `next.${randomUUID()}@fitflow.test`, notes: NOTES });
  const number = await confirmOrder(page);
  expect(number).toBeTruthy();
  await page.getByRole('link', { name: 'тук', exact: true }).click();
  await expect(page).toHaveURL(/\/order\/track/);
  await page.goto('/order');
  await expect(field(page, NOTES_LABEL)).toBeVisible();
  await expect(field(page, NOTES_LABEL)).toHaveValue('');
  await expect(page.getByText('0/500', { exact: true })).toBeVisible();
});

test('an order without notes has no notes card on the review page', async ({ page }) => {
  await fillOneTimeOrder(page, { guestEmail: `nonotes.${randomUUID()}@fitflow.test` });
  await expect(reviewNotesHeading(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Данни за поръчката', exact: true })).toBeVisible();
  const number = await confirmOrder(page);
  const { data } = await testDb().from('orders').select('additional_notes').eq('order_number', number).single();
  expect(data!.additional_notes).toBeNull();
});

test('notes survive a reload and a change after review has to be confirmed again', async ({ page }) => {
  await fillOneTimeOrder(page, { guestEmail: `reload.${randomUUID()}@fitflow.test`, notes: NOTES });
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(page).toHaveURL(/\/order$/);
  await expect(field(page, NOTES_LABEL)).toHaveValue(NOTES);
  await page.reload();
  await expect(field(page, NOTES_LABEL)).toHaveValue(NOTES);

  // Changing the notes cancels the earlier confirmation: the review is not
  // reachable until "Напред" is pressed again, and then shows the new text.
  await field(page, NOTES_LABEL).fill(`${NOTES} Нова бележка.`);
  await page.goto('/order/confirm');
  await expect(page).toHaveURL(/\/order$/);
  await expect(field(page, NOTES_LABEL)).toHaveValue(`${NOTES} Нова бележка.`);
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();
  await expect(page.locator('div.shadow-lg').filter({ has: reviewNotesHeading(page) }).last())
    .toContainText(`${NOTES} Нова бележка.`);
});

test('the notes field stops at 500 characters, shows a counter and the order keeps all 500', async ({ page }) => {
  const email = `limit.${randomUUID()}@fitflow.test`;
  const text = 'б'.repeat(500);
  await page.goto('/order');
  await page.getByRole('heading', { level: 4, name: 'Стандартна' }).nth(1).click();
  await page.getByText('Не', { exact: true }).click();
  await expect(field(page, NOTES_LABEL)).toBeVisible();
  await expect(page.getByText('0/500', { exact: true })).toBeVisible();
  await expect(field(page, NOTES_LABEL)).toHaveAttribute('maxlength', '500');
  await expect(field(page, NOTES_LABEL)).toHaveAttribute(
    'placeholder', 'Нещо, което искаш да знаем за поръчката (по желание)');
  await field(page, NOTES_LABEL).fill('б'.repeat(499));
  await expect(page.getByText('499/500', { exact: true })).toBeVisible();
  await field(page, NOTES_LABEL).press('End');
  await page.keyboard.type('бв');
  await expect(field(page, NOTES_LABEL)).toHaveValue(text);
  await expect(page.getByText('500/500', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Продължи като гост' }).click();
  await field(page, 'Име').fill('Тестова');
  await field(page, 'Фамилия').fill('Клиентка');
  await field(page, 'Имейл').fill(email);
  await field(page, 'Телефон', 0).fill('0888111222');
  await page.getByRole('button', { name: /До адрес/ }).click();
  await field(page, 'Град').fill('София');
  await field(page, 'Пощенски код').fill('1000');
  await field(page, 'Адрес (улица, номер)').fill('ул. Тестова 1');
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  const number = await confirmOrder(page);
  const { data } = await testDb().from('orders').select('additional_notes').eq('order_number', number).single();
  expect(data!.additional_notes).toBe(text);
});

test('POST /api/order rejects notes of 501 characters and creates no order', async ({ page }) => {
  const email = `toolong.${randomUUID()}@fitflow.test`;
  await fillOneTimeOrder(page, { guestEmail: email, notes: 'б'.repeat(500) });
  // Rewrites the request as if the browser's 500-character limit was bypassed.
  await page.route('**/api/order', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const body = route.request().postDataJSON();
    body.preferences.additionalNotes = 'б'.repeat(501);
    await route.continue({ postData: JSON.stringify(body) });
  });
  const submitted = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/order' && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Потвърждавам поръчката' }).click();
  const response = await submitted;
  expect(response.status()).toBe(400);
  expect((await response.json()).error).toBe('Бележките са прекалено дълги.');
  await expect(page.getByText('Бележките са прекалено дълги.')).toBeVisible();
  const { count, error } = await testDb().from('orders').select('id', { head: true, count: 'exact' })
    .eq('customer_email', email);
  expect(error).toBeNull();
  expect(count).toBe(0);
});

test('a customer with a saved address can add notes', async ({ page }) => {
  const email = `saved.${randomUUID()}@fitflow.test`;
  const { data: user, error } = await testDb().auth.admin.createUser({
    email, password: PASSWORD, email_confirm: true, user_metadata: { full_name: 'Тестова Клиентка' },
  });
  expect(error).toBeNull();
  const { error: addressError } = await testDb().from('addresses').insert({
    user_id: user.user!.id, first_name: 'Запазена', last_name: 'Получателка', phone: '0888555444',
    city: 'Варна', postal_code: '9000', street_address: 'ул. Запазена 77', is_default: true,
  });
  expect(addressError).toBeNull();
  await login(page, email);
  await page.goto('/order?boxType=onetime-standard');
  await page.getByText('Не', { exact: true }).click();
  await expect(page.getByText(/ул. Запазена 77/)).toBeVisible();
  await expect(field(page, NOTES_LABEL)).toBeVisible();
  await field(page, NOTES_LABEL).fill(NOTES);
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await expect(page.locator('div.shadow-lg').filter({ has: reviewNotesHeading(page) }).last()).toContainText(NOTES);
  const number = await confirmOrder(page);
  const { data: order } = await testDb().from('orders')
    .select('additional_notes,wants_personalization').eq('order_number', number).single();
  expect(order).toMatchObject({ additional_notes: NOTES, wants_personalization: false });
});

test('staff ordering a subscription for a customer can add notes', async ({ page }) => {
  const targetEmail = `staff-notes.${randomUUID()}@fitflow.test`;
  const { data: target, error: targetError } = await testDb().auth.admin.createUser({
    email: targetEmail, email_confirm: true, user_metadata: { full_name: 'Тестова Клиентка' },
  });
  expect(targetError).toBeNull();
  await login(page, staff.email);
  await page.goto('/order?boxType=monthly-standard');
  await page.getByText('Не', { exact: true }).click();
  // No customer yet: no "Напред" and no notes field
  await expect(field(page, NOTES_LABEL)).toHaveCount(0);
  await page.locator('#admin-customer-firstName').fill('Тестова');
  await page.locator('#admin-customer-lastName').fill('Клиентка');
  await page.locator('#admin-customer-email').fill(targetEmail);
  await page.locator('#admin-customer-email').blur();
  await expect(page.locator('#admin-customer-email')).toHaveAttribute('readonly', '');
  await page.getByRole('button', { name: /До адрес/ }).click();
  await field(page, 'Име на получател').fill('Тестова');
  await field(page, 'Фамилия на получател').fill('Клиентка');
  await field(page, 'Телефон').fill('0888111222');
  await field(page, 'Град').fill('София');
  await field(page, 'Пощенски код').fill('1000');
  await field(page, 'Адрес (улица, номер)').fill('ул. Тестова 99');
  await field(page, NOTES_LABEL).fill(NOTES);
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  const created = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/subscription' && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Потвърждавам поръчката' }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  const { subscription } = await response.json();
  expect(subscription.user_id).toBe(target.user!.id);
  const { data: stored } = await testDb().from('subscriptions')
    .select('additional_notes').eq('id', subscription.id).single();
  expect(stored!.additional_notes).toBe(NOTES);
});

test('a revealed box has no notes field', async ({ page, secondPage }) => {
  const { data: cycle, error: cycleError } = await testDb().from('delivery_cycles').upsert({
    delivery_date: '2101-06-01', order_cutoff_at: '2101-05-20T12:00:00Z',
    status: 'delivered', is_revealed: true, title: 'Разкрита кутия с бележки',
  }, { onConflict: 'delivery_date' }).select('id').single();
  expect(cycleError).toBeNull();
  await login(secondPage, staff.email);
  const refresh = await secondPage.request.patch(`/api/admin/delivery/${cycle!.id}`, {
    data: { title: 'Разкрита кутия с бележки' },
  });
  expect(refresh.status()).toBe(200);
  await page.goto(`/order?boxType=onetime-standard&orderType=onetime-revealed&cycleId=${cycle!.id}`);
  await expect(page.getByRole('heading', { name: 'Данни за доставка' })).toBeVisible();
  await page.getByRole('button', { name: 'Продължи като гост' }).click();
  await expect(page.getByRole('button', { name: 'Напред', exact: true })).toBeVisible();
  await expect(field(page, NOTES_LABEL)).toHaveCount(0);
});

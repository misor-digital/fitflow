import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { testDb } from './helpers';

async function sourceOrder(premium = false, promoCode: string | null = null, notesOnly = false) {
  const token = randomUUID();
  const { data, error } = await testDb().from('orders').insert({
    customer_first_name: 'Тестова', customer_last_name: 'Клиентка',
    customer_email: `conversion.${randomUUID()}@fitflow.test`, customer_phone: '0888111222',
    box_type: premium ? 'onetime-premium' : 'onetime-standard', promo_code: promoCode,
    wants_personalization: !notesOnly, dietary: ['none'], sports: notesOnly ? null : ['yoga'],
    additional_notes: 'Бележка от поръчката',
    ...(premium ? { size_upper: 'S', size_lower: 'XL' } : {}),
    shipping_address: {
      first_name: 'Тестова', last_name: 'Клиентка', phone: '0888111222',
      city: 'София', postal_code: '1000', street_address: 'ул. Тестова 99',
    },
    status: 'delivered', subscription_conversion_token: token,
    subscription_conversion_status: 'pending',
    subscription_conversion_token_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
  }).select('id').single();
  expect(error).toBeNull();
  return { token, id: data!.id };
}

for (const premium of [false, true]) {
  test(`conversion preserves explicitly cleared notes for ${premium ? 'premium' : 'standard'}`, async ({ page }) => {
    const source = await sourceOrder(premium);
    await page.goto(`/subscription/convert?token=${source.token}`);
    await page.getByRole('button', { name: /Месечна/ }).click();
    await page.getByRole('button', { name: 'Напред', exact: true }).click();
    await page.getByRole('button', { name: /До адрес/ }).click();
    await page.getByRole('button', { name: 'Промени предпочитания', exact: true }).click();
    await page.getByPlaceholder('Напр. алергии, предпочитания, размери...').fill('');
    await page.getByRole('button', { name: 'Напред', exact: true }).click();
    const submitted = page.waitForResponse((response) =>
      new URL(response.url()).pathname === '/api/subscription' && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Потвърди абонамент', exact: true }).click();
    const response = await submitted;
    expect(response.status()).toBe(201);
    const { subscription } = await response.json();
    expect(subscription.additional_notes).toBeNull();
    const { data } = await testDb().from('orders').select('additional_notes,converted_to_subscription_id')
      .eq('id', source.id).single();
    expect(data).toMatchObject({ additional_notes: 'Бележка от поръчката', converted_to_subscription_id: subscription.id });
    await page.goto(`/subscription/convert?token=${source.token}`);
    await expect(page.getByRole('button', { name: 'Потвърди абонамент' })).toBeHidden();
  });
}

test('conversion of a notes-only order shows the notes and lets the customer clear them', async ({ page }) => {
  const source = await sourceOrder(false, null, true);
  await page.goto(`/subscription/convert?token=${source.token}`);
  await page.getByRole('button', { name: /Месечна/ }).click();
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await page.getByRole('button', { name: /До адрес/ }).click();
  const notes = page.getByPlaceholder('Напр. алергии, предпочитания, размери...');
  await expect(notes).toHaveValue('Бележка от поръчката');
  await expect(page.getByRole('button', { name: 'Промени предпочитания', exact: true })).toBeHidden();
  await notes.fill('Променена бележка');
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await expect(page.locator('main')).toContainText('Променена бележка');
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(page).toHaveURL(/\/subscription\/convert\?token=/);
  await expect(notes).toHaveValue('Променена бележка');
  await notes.fill('');
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await expect(page.locator('main')).not.toContainText('Бележка от поръчката');
  const submitted = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/subscription' && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Потвърди абонамент', exact: true }).click();
  const response = await submitted;
  expect(response.status()).toBe(201);
  const { subscription } = await response.json();
  expect(subscription.additional_notes).toBeNull();
});

test('conversion of a notes-only order keeps the notes in the subscription when untouched', async ({ page }) => {
  const source = await sourceOrder(false, null, true);
  await page.goto(`/subscription/convert?token=${source.token}`);
  await page.getByRole('button', { name: /Месечна/ }).click();
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await page.getByRole('button', { name: /До адрес/ }).click();
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await expect(page.locator('main')).toContainText('Бележка от поръчката');
  const submitted = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/subscription' && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Потвърди абонамент', exact: true }).click();
  const response = await submitted;
  expect(response.status()).toBe(201);
  const { subscription } = await response.json();
  expect(subscription.additional_notes).toBe('Бележка от поръчката');
});

test('conversion of a notes-only premium order lets the customer review and edit dietary and sizes', async ({ page }) => {
  const source = await sourceOrder(true, null, true);
  await page.goto(`/subscription/convert?token=${source.token}`);
  await page.getByRole('button', { name: /Месечна/ }).click();
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await page.getByRole('button', { name: /До адрес/ }).click();
  await expect(page.getByRole('button', { name: 'Промени предпочитания', exact: true })).toBeHidden();
  await expect(page.getByText('Хранителни предпочитания', { exact: true })).toBeVisible();
  const [upper, lower] = [page.locator('select').nth(0), page.locator('select').nth(1)];
  await expect(upper).toHaveValue('S');
  await expect(lower).toHaveValue('XL');
  await page.getByText('Не', { exact: true }).click();
  await page.getByText('Други', { exact: true }).click();
  await page.getByPlaceholder('Уточнете хранителни предпочитания...').fill('Без ядки');
  await upper.selectOption('M');
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await expect(page.locator('main')).toContainText('Без ядки');
  await expect(page.locator('main')).toContainText('Размери:');
  await expect(page.locator('main')).toContainText('Бележка от поръчката');
  const submitted = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/subscription' && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Потвърди абонамент', exact: true }).click();
  const response = await submitted;
  expect(response.status()).toBe(201);
  const { subscription } = await response.json();
  expect(subscription.dietary).toEqual(['other']);
  expect(subscription.dietary_other).toBe('Без ядки');
  expect(subscription.size_upper).toBe('M');
  expect(subscription.size_lower).toBe('XL');
  expect(subscription.additional_notes).toBe('Бележка от поръчката');
});

for (const path of ['/order/convert', '/subscription/convert'] as const) {
  for (const kind of ['missing', 'malformed', 'unknown'] as const) {
    test(`${path} rejects a ${kind} conversion token`, async ({ page }) => {
      const token = kind === 'missing' ? '' : kind === 'malformed' ? 'not-a-token' : randomUUID();
      await page.goto(`${path}${token ? `?token=${token}` : ''}`);
      await expect(page.getByRole('button', { name: /Потвър/ })).toBeHidden();
      await expect(page.locator('main')).toContainText(/Липсва|Невалиден|невалиден/);
    });
  }
}

test('conversion rejects a null notes value without consuming the link', async ({ page }) => {
  const source = await sourceOrder();
  await page.goto(`/subscription/convert?token=${source.token}`);
  await page.getByRole('button', { name: /Месечна/ }).click();
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await page.getByRole('button', { name: /До адрес/ }).click();
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await page.route('**/api/subscription', async (route) => {
    const body = route.request().postDataJSON();
    body.preferences.additionalNotes = null;
    await route.continue({ postData: JSON.stringify(body) });
  });
  const submitted = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/subscription' && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Потвърди абонамент', exact: true }).click();
  expect((await submitted).status()).toBe(400);
  const { data } = await testDb().from('orders').select('subscription_conversion_status,converted_to_subscription_id')
    .eq('id', source.id).single();
  expect(data).toMatchObject({ subscription_conversion_status: 'pending', converted_to_subscription_id: null });
});

test('conversion persists the inherited promo price shown in review', async ({ page }) => {
  const source = await sourceOrder(false, 'TEST10');
  await page.goto(`/subscription/convert?token=${source.token}`);
  await page.getByRole('button', { name: /Месечна/ }).click();
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await page.getByRole('button', { name: /До адрес/ }).click();
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await expect(page.locator('main')).toContainText('22.41');
  const submitted = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/subscription' && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Потвърди абонамент', exact: true }).click();
  const response = await submitted;
  expect(response.status()).toBe(201);
  const { subscription } = await response.json();
  expect(subscription.promo_code).toBe('TEST10');
  expect(Number(subscription.current_price_eur)).toBe(22.41);
});

test('stale conversion promo can be removed without saving duplicate addresses', async ({ page }) => {
  const code = `CONV${randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase()}`;
  const db = testDb();
  const { error } = await db.from('promo_codes').insert({ code, discount_percent: 10, is_enabled: true });
  expect(error).toBeNull();
  const source = await sourceOrder();
  await page.goto(`/subscription/convert?token=${source.token}&promo=${code}`);
  await page.getByRole('button', { name: /Месечна/ }).click();
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await page.getByRole('button', { name: /До адрес/ }).click();
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  const { error: disableError } = await db.from('promo_codes').update({ is_enabled: false }).eq('code', code);
  expect(disableError).toBeNull();
  const first = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/subscription' && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Потвърди абонамент', exact: true }).click();
  expect((await first).status()).toBe(400);
  await page.getByRole('button', { name: 'Премахни промо кода' }).click();
  await expect(page.locator('main')).toContainText('24.90');
  const second = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/subscription' && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Потвърди абонамент', exact: true }).click();
  const response = await second;
  expect(response.status()).toBe(201);
  const { subscription } = await response.json();
  const { count } = await db.from('addresses').select('id', { head: true, count: 'exact' })
    .eq('user_id', subscription.user_id);
  expect(count).toBe(1);
});

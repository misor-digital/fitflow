import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { confirmOrder, defaultRecipient, field, login, testDb } from './helpers';
import { PASSWORD } from './test-data';

type Delivery = 'address' | 'speedy_office' | 'speedy_automat';
type Box = 'onetime-standard' | 'onetime-premium' | 'monthly-standard' | 'monthly-premium' | 'monthly-premium-seasonal';

test('mobile checkout displays review without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await chooseBox(page, 'onetime-premium', false);
  await fillDetails(page, 'address', `mobile.${randomUUID()}@fitflow.test`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await confirmOrder(page);
});

test('review shows dietary and sizes in a plain section for premium boxes', async ({ page }) => {
  await chooseBox(page, 'onetime-premium', false, 'Без ядки');
  await fillDetails(page, 'address', `review.${randomUUID()}@fitflow.test`);
  const card = page.locator('div.shadow-lg').filter({ has: page.getByRole('heading', { name: 'Данни за поръчката', exact: true }) }).last();
  await expect(card).toContainText('Други (Без ядки)');
  await expect(card).toContainText('Горна: M / Долна: L');
  await expect(page.getByRole('button', { name: 'Редактирай', exact: true })).toHaveCount(0);
  await expectNoPersonalizationCopy(page);
});

test('review shows only dietary for standard boxes, even after premium sizes were picked', async ({ page }) => {
  await page.goto('/order');
  await page.getByRole('heading', { level: 4, name: 'Премиум', exact: true }).nth(1).click();
  await page.getByRole('button', { name: 'M', exact: true }).nth(0).click();
  await page.getByRole('button', { name: 'L', exact: true }).nth(1).click();
  await page.getByRole('heading', { level: 4, name: 'Стандартна', exact: true }).nth(1).click();
  await page.getByText('Не', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Данни за доставка' })).toBeVisible();
  await fillDetails(page, 'address', `review.${randomUUID()}@fitflow.test`);
  const card = page.locator('div.shadow-lg').filter({ has: page.getByRole('heading', { name: 'Данни за поръчката', exact: true }) }).last();
  await expect(card).toContainText('Хранителни ограничения:');
  await expect(card.getByText('Хранителни ограничения:', { exact: true }).locator('xpath=following-sibling::div')).toHaveText('Не');
  await expect(page.getByText('Размери:')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Редактирай', exact: true })).toHaveCount(0);
  await expectNoPersonalizationCopy(page);
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(page).toHaveURL(/\/order$/);
});

async function expectNoPersonalizationCopy(page: Page) {
  for (const text of ['Персонализация', 'не гарантират', 'Оставям избора на вас']) {
    await expect(page.getByText(text)).toHaveCount(0);
  }
}

test('a different customer cannot edit subscription preferences', async ({ page, secondPage }) => {
  const owner = await newCustomer(page);
  const { data: address, error: addressError } = await testDb().from('addresses').insert({
    user_id: owner.id, first_name: 'Тестова', last_name: 'Клиентка', phone: '0888111222',
    city: 'София', postal_code: '1000', street_address: 'ул. Тестова 99',
  }).select('id').single();
  expect(addressError).toBeNull();
  const { data: subscription, error: subError } = await testDb().from('subscriptions').insert({
    user_id: owner.id, box_type: 'monthly-standard', frequency: 'monthly',
    dietary: ['none'], default_address_id: address!.id, base_price_eur: 24.9, current_price_eur: 24.9,
  }).select('id').single();
  expect(subError).toBeNull();
  await newCustomer(secondPage);
  const response = await secondPage.request.patch(`/api/subscription/${subscription!.id}`, {
    data: { action: 'update_preferences', preferences: { dietary: ['vegan'] } },
  });
  expect([403, 404]).toContain(response.status());
  const { data } = await testDb().from('subscriptions').select('dietary').eq('id', subscription!.id).single();
  expect(data?.dietary).toEqual(['none']);
});

test('changing the saved delivery address from review updates the order', async ({ page }) => {
  const account = await newCustomer(page);
  const { error } = await testDb().from('addresses').insert([
    {
      user_id: account.id, first_name: 'Първа', last_name: 'Получателка', phone: '0888111222',
      city: 'София', postal_code: '1000', street_address: 'ул. Първа 1', is_default: true,
    },
    {
      user_id: account.id, first_name: 'Втора', last_name: 'Получателка', phone: '0888222333',
      city: 'Варна', postal_code: '9000', street_address: 'ул. Втора 2', is_default: false,
    },
  ]);
  expect(error).toBeNull();
  await chooseBox(page, 'onetime-standard', true);
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await expect(page.locator('main')).toContainText('ул. Първа 1');
  await expect(page).toHaveURL(/\/order\/confirm$/);
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(page).toHaveURL(/\/order$/);
  await page.getByText('ул. Втора 2', { exact: true }).click();
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await expect(page.locator('main')).toContainText('ул. Втора 2');
  const number = await confirmOrder(page);
  const { data } = await testDb().from('orders').select('shipping_address').eq('order_number', number).single();
  expect(data?.shipping_address).toMatchObject({
    first_name: 'Втора', phone: '0888222333', street_address: 'ул. Втора 2',
  });
});

async function newCustomer(page: Page) {
  const email = `refactor.${randomUUID()}@fitflow.test`;
  const { data, error } = await testDb().auth.admin.createUser({
    email, password: PASSWORD, email_confirm: true, user_metadata: { full_name: 'Тестова Клиентка' },
  });
  expect(error).toBeNull();
  const { error: profileError } = await testDb().from('user_profiles')
    .update({ phone: '0888111222' }).eq('id', data.user!.id);
  expect(profileError).toBeNull();
  await login(page, email);
  return { email, id: data.user!.id };
}

async function chooseBox(page: Page, box: Box, authenticated: boolean, dietaryOther?: string) {
  await page.goto('/order');
  if (box === 'monthly-premium-seasonal') {
    await page.getByRole('button', { name: 'Всеки 3 месеца', exact: true }).click();
  } else {
    await page.getByRole('heading', {
      level: 4, name: box.includes('premium') ? 'Премиум' : 'Стандартна', exact: true,
    }).nth(box.startsWith('monthly') ? 0 : 1).click();
  }
  if (box.includes('premium')) {
    await page.getByRole('button', { name: 'M', exact: true }).nth(0).click();
    await page.getByRole('button', { name: 'L', exact: true }).nth(1).click();
  }
  const loaded = authenticated
    ? page.waitForResponse((response) =>
        new URL(response.url()).pathname === '/api/address' && response.request().method() === 'GET')
    : null;
  await page.getByText(dietaryOther ? 'Други' : 'Не', { exact: true }).click();
  if (dietaryOther) await page.getByPlaceholder('Какво ограничение?').fill(dietaryOther);
  await expect(page.getByRole('heading', { name: 'Данни за доставка' })).toBeVisible();
  await loaded;
}

async function fillDetails(page: Page, delivery: Delivery, guestEmail?: string, notes?: string) {
  if (guestEmail) {
    await page.getByRole('button', { name: 'Продължи като гост' }).click();
    await field(page, 'Име').fill(defaultRecipient.firstName);
    await field(page, 'Фамилия').fill(defaultRecipient.lastName);
    await field(page, 'Имейл').fill(guestEmail);
    await field(page, 'Телефон', 0).fill(defaultRecipient.phone);
  }
  await page.getByRole('button', {
    name: delivery === 'address' ? /До адрес/ : delivery === 'speedy_office' ? /Speedy офис/ : /Speedy автомат/,
  }).click();
  const addNew = page.getByRole('button', { name: '+ Добави нов адрес' });
  if (await addNew.isVisible()) await addNew.click();
  // A guest's recipient is the contact unless the checkbox is ticked.
  if (guestEmail) await page.getByLabel('Получателят е друг човек').check();
  await field(page, 'Име на получател').fill('Друга');
  await field(page, 'Фамилия на получател').fill('Получателка');
  await field(page, 'Телефон', guestEmail ? 1 : 0).fill('0888999888');
  if (delivery === 'address') {
    await field(page, 'Град').fill('София');
    await field(page, 'Пощенски код').fill('1000');
    await field(page, 'Адрес (улица, номер)').fill('ул. Тестова 99');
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
  await field(page, 'Бележки за доставка').fill('Позвънете преди доставка');
  if (notes !== undefined) await field(page, 'Бележки към поръчката').fill(notes);
  await page.getByRole('button', { name: 'Напред', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Преглед на поръчката' })).toBeVisible();
}

for (const authenticated of [false, true]) {
  for (const box of ['onetime-standard', 'onetime-premium'] as const) {
    for (const delivery of ['address', 'speedy_office', 'speedy_automat'] as const) {
      test(`${authenticated ? 'customer' : 'guest'} ${box} ${delivery}`, async ({ page }) => {
        const account = authenticated ? await newCustomer(page) : null;
        const email = account?.email ?? `guest.${randomUUID()}@fitflow.test`;
        await chooseBox(page, box, authenticated);
        await fillDetails(page, delivery, authenticated ? undefined : email);
        const number = await confirmOrder(page);
        const { data, error } = await testDb().from('orders').select('*').eq('order_number', number).single();
        expect(error).toBeNull();
        expect(data).toMatchObject({
          user_id: account?.id ?? null, customer_email: email, box_type: box,
          delivery_method: delivery, dietary: ['none'], wants_personalization: false,
          shipping_address: {
            first_name: 'Друга', last_name: 'Получателка', phone: '0888999888',
            delivery_notes: 'Позвънете преди доставка',
          },
        });
        expect(Number(data!.delivery_fee_eur)).toBe(delivery === 'address' ? 7 : delivery === 'speedy_office' ? 5 : 4);
        if (box.includes('premium')) expect(data).toMatchObject({ size_upper: 'M', size_lower: 'L' });
      });
    }
  }
}

test('subscription thank-you personalization saves to the customer subscription and keeps the order notes', async ({ page }) => {
    const account = await newCustomer(page);
    const notes = 'Моля, без шумно звънене на вратата.';
    await chooseBox(page, 'monthly-premium', true);
    await fillDetails(page, 'address', undefined, notes);
    await expect(page.getByText('Бележки към поръчката:', { exact: true })).toBeVisible();
    await expect(page.getByText(notes, { exact: true })).toBeVisible();
    const created = page.waitForResponse((response) =>
      new URL(response.url()).pathname === '/api/subscription' && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Потвърждавам поръчката' }).click();
    const response = await created;
    expect(response.status()).toBe(201);
    const { subscription } = await response.json();
    const { data: stored } = await testDb().from('subscriptions')
      .select('additional_notes,wants_personalization').eq('id', subscription.id).single();
    expect(stored).toMatchObject({ additional_notes: notes, wants_personalization: false });
    await page.getByRole('button', { name: /персонализирай/ }).click();
    await expect(page.getByRole('button', { name: 'Допълнителни бележки' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Хранителен режим' }).click();
    await page.getByRole('button', { name: 'Веган', exact: true }).click();
    await page.getByRole('button', { name: 'Размери' }).click();
    await page.getByRole('combobox').nth(0).selectOption('XS');
    await page.getByRole('combobox').nth(1).selectOption('XL');
    const saved = page.waitForResponse((r) =>
      new URL(r.url()).pathname === `/api/subscription/${subscription.id}` && r.request().method() === 'PATCH');
    await page.getByRole('button', { name: 'Запази', exact: true }).click();
    expect((await saved).status()).toBe(200);
    const { data } = await testDb().from('subscriptions')
      .select('user_id,dietary,size_upper,size_lower,additional_notes').eq('id', subscription.id).single();
    expect(data).toMatchObject({
      user_id: account.id, dietary: ['vegan'], size_upper: 'XS', size_lower: 'XL', additional_notes: notes,
    });
});

test('a subscription with more than 500 characters of notes is rejected, 500 are accepted', async ({ page }) => {
    await newCustomer(page);
    await chooseBox(page, 'monthly-standard', true);
    await fillDetails(page, 'address', undefined, 'а'.repeat(500));
    // Rewrites the request as if the browser's 500-character limit was bypassed.
    let tooLong = true;
    await page.route('**/api/subscription', async (route) => {
      if (route.request().method() !== 'POST' || !tooLong) return route.continue();
      const body = route.request().postDataJSON();
      body.preferences.additionalNotes = 'а'.repeat(501);
      await route.continue({ postData: JSON.stringify(body) });
    });
    const rejected = page.waitForResponse((r) =>
      new URL(r.url()).pathname === '/api/subscription' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Потвърждавам поръчката' }).click();
    const first = await rejected;
    expect(first.status()).toBe(400);
    expect((await first.json()).error).toBe('Бележките са прекалено дълги.');
    await expect(page.getByText('Бележките са прекалено дълги.')).toBeVisible();

    tooLong = false;
    const accepted = page.waitForResponse((r) =>
      new URL(r.url()).pathname === '/api/subscription' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Потвърждавам поръчката' }).click();
    const second = await accepted;
    expect(second.status()).toBe(201);
    const { subscription } = await second.json();
    const { data } = await testDb().from('subscriptions').select('additional_notes').eq('id', subscription.id).single();
    expect(data!.additional_notes).toBe('а'.repeat(500));
});

test('stale subscription promo can be removed and retried without duplicate addresses', async ({ page }) => {
    const account = await newCustomer(page);
    const code = `SUB${randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase()}`;
    const db = testDb();
    const { error } = await db.from('promo_codes').insert({ code, discount_percent: 10, is_enabled: true });
    expect(error).toBeNull();
    await page.goto(`/?promocode=${code}`);
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('fitflow-order-storage'))).toContain(code);
    await chooseBox(page, 'monthly-standard', true);
    await fillDetails(page, 'address');
    const { error: disableError } = await db.from('promo_codes').update({ is_enabled: false }).eq('code', code);
    expect(disableError).toBeNull();
    const submitted = page.waitForResponse((response) =>
      new URL(response.url()).pathname === '/api/subscription' && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Потвърждавам поръчката' }).click();
    expect((await submitted).status()).toBe(400);
    await page.getByRole('button', { name: 'Премахни промо кода' }).click();
    const retried = page.waitForResponse((response) =>
      new URL(response.url()).pathname === '/api/subscription' && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Потвърждавам поръчката' }).click();
    const response = await retried;
    expect(response.status()).toBe(201);
    const { subscription } = await response.json();
    expect(subscription).toMatchObject({ user_id: account.id, promo_code: null });
    const { count } = await db.from('addresses').select('id', { head: true, count: 'exact' }).eq('user_id', account.id);
    expect(count).toBe(1);
});

for (const box of ['monthly-standard', 'monthly-premium', 'monthly-premium-seasonal'] as const) {
  for (const delivery of ['address', 'speedy_office', 'speedy_automat'] as const) {
    test(`subscription ${box} ${delivery}`, async ({ page }) => {
      const account = await newCustomer(page);
      await chooseBox(page, box, true);
      await fillDetails(page, delivery);
      const submitted = page.waitForResponse((response) =>
        new URL(response.url()).pathname === '/api/subscription' && response.request().method() === 'POST');
      await page.getByRole('button', { name: 'Потвърждавам поръчката' }).click();
      const response = await submitted;
      expect(response.status()).toBe(201);
      const { subscription } = await response.json();
      expect(subscription).toMatchObject({
        user_id: account.id, dietary: ['none'], wants_personalization: false,
        frequency: box.endsWith('seasonal') ? 'seasonal' : 'monthly',
      });
      const { data: address, error } = await testDb().from('addresses')
        .select('*').eq('id', subscription.default_address_id).single();
      expect(error).toBeNull();
      expect(address).toMatchObject({
        user_id: account.id, delivery_method: delivery, first_name: 'Друга', last_name: 'Получателка',
        phone: '0888999888', delivery_notes: 'Позвънете преди доставка',
      });
    });
  }
}

  for (const authenticated of [false, true]) {
    for (const box of ['onetime-standard', 'onetime-premium'] as const) {
      test(`${authenticated ? 'customer' : 'guest'} ${box} can personalize after checkout`, async ({ page }) => {
        const account = authenticated ? await newCustomer(page) : null;
        const email = account?.email ?? `personalize.${randomUUID()}@fitflow.test`;
        await chooseBox(page, box, authenticated);
        await fillDetails(page, 'address', authenticated ? undefined : email);
        const number = await confirmOrder(page);
        await page.getByRole('button', { name: /персонализирай/ }).click();
        await page.getByRole('button', { name: 'Хранителен режим' }).click();
        await page.getByRole('button', { name: 'Веган', exact: true }).click();
        const saved = page.waitForResponse((response) =>
          new URL(response.url()).pathname.startsWith('/api/order/') && response.request().method() === 'PATCH');
        await page.getByRole('button', { name: 'Запази', exact: true }).click();
        expect((await saved).status()).toBe(200);
        const { data, error } = await testDb().from('orders')
          .select('dietary,size_upper,size_lower,personalization_token').eq('order_number', number).single();
        expect(error).toBeNull();
        expect(data).toMatchObject({
          dietary: ['vegan'], personalization_token: null,
          size_upper: box.includes('premium') ? 'M' : null,
          size_lower: box.includes('premium') ? 'L' : null,
        });
      });
    }
  }

  for (const delivery of ['address', 'speedy_office', 'speedy_automat'] as const) {
    test(`saved ${delivery} is shown in review and used for the order`, async ({ page }) => {
      const account = await newCustomer(page);
      const { error } = await testDb().from('addresses').insert({
        user_id: account.id, first_name: 'Запазена', last_name: 'Получателка', phone: '0888555444',
        city: delivery === 'address' ? 'Варна' : '',
        postal_code: delivery === 'address' ? '9000' : '',
        street_address: delivery === 'address' ? 'ул. Запазена 77' : '',
        delivery_method: delivery, is_default: true,
        speedy_office_id: delivery === 'address' ? null : '999999',
        speedy_office_name: delivery === 'address' ? null : 'Запазен пункт',
        speedy_office_address: delivery === 'address' ? null : 'Варна, ул. Тестова 99',
      });
      expect(error).toBeNull();
      await chooseBox(page, 'onetime-standard', true);
      await expect(page.getByText(delivery === 'address' ? /ул. Запазена 77/ : /Запазен пункт/)).toBeVisible();
      await page.getByRole('button', { name: 'Напред', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Преглед на поръчката' })).toBeVisible();
      await expect(page.locator('main')).toContainText(delivery === 'address' ? 'ул. Запазена 77' : 'Запазен пункт');
      await expect(page.locator('main')).toContainText('Запазена Получателка');
      const number = await confirmOrder(page);
      const { data } = await testDb().from('orders').select('shipping_address,delivery_method')
        .eq('order_number', number).single();
      expect(data).toMatchObject({
        delivery_method: delivery,
        shipping_address: { first_name: 'Запазена', last_name: 'Получателка', phone: '0888555444' },
      });
    });
  }

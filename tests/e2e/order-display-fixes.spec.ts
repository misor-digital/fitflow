import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { login, testDb } from './helpers';
import { PASSWORD, customer, staff } from './test-data';
import { generateConfirmationEmail } from '../../lib/email/templates';
import { buildPersonalizationLines } from '../../lib/email/personalization-lines';
import { buildOrderPreferenceRows } from '../../lib/order/format';

async function seedOrderWithoutPersonalization(
  dietaryOther: string,
  dietary: string[] = ['other'],
  sizes: { upper: string; lower: string } = { upper: 'M', lower: 'L' },
) {
  const { data, error } = await testDb().from('orders').insert({
    customer_first_name: 'Тестова',
    customer_last_name: 'Клиентка',
    customer_email: `display.${randomUUID()}@fitflow.test`,
    customer_phone: '0888111222',
    box_type: 'onetime-premium',
    status: 'pending',
    shipping_address: {
      first_name: 'Тестова', last_name: 'Клиентка', phone: '0888111222',
      city: 'София', postal_code: '1000', street_address: 'ул. Тестова 99',
    },
    wants_personalization: false,
    dietary,
    dietary_other: dietaryOther,
    size_upper: sizes.upper,
    size_lower: sizes.lower,
    sports: ['yoga'],
  }).select('id, order_number').single();
  expect(error).toBeNull();
  return { id: data!.id as string, orderNumber: data!.order_number as string };
}

async function seedOrderWithPersonalization(texts: { sport: string; flavor: string; dietary: string; notes: string }) {
  const { data, error } = await testDb().from('orders').insert({
    customer_first_name: 'Тестова',
    customer_last_name: 'Клиентка',
    customer_email: `display.${randomUUID()}@fitflow.test`,
    customer_phone: '0888111222',
    box_type: 'onetime-premium',
    status: 'pending',
    shipping_address: {
      first_name: 'Тестова', last_name: 'Клиентка', phone: '0888111222',
      city: 'София', postal_code: '1000', street_address: 'ул. Тестова 99',
    },
    wants_personalization: true,
    sports: ['other'],
    sport_other: texts.sport,
    flavors: ['other'],
    flavor_other: texts.flavor,
    dietary: ['other'],
    dietary_other: texts.dietary,
    size_upper: 'M',
    size_lower: 'L',
    additional_notes: texts.notes,
  }).select('id, order_number').single();
  expect(error).toBeNull();
  return { id: data!.id as string, orderNumber: data!.order_number as string };
}

async function seedCustomerFacingOrder(
  overrides: Record<string, unknown>,
  deliveryNotes?: string,
) {
  const email = `display.${randomUUID()}@fitflow.test`;
  const { data, error } = await testDb().from('orders').insert({
    customer_first_name: 'Тестова',
    customer_last_name: 'Клиентка',
    customer_email: email,
    customer_phone: '0888111222',
    box_type: 'onetime-premium',
    status: 'pending',
    shipping_address: {
      first_name: 'Тестова', last_name: 'Клиентка', phone: '0888111222',
      city: 'София', postal_code: '1000', street_address: 'ул. Тестова 99',
      ...(deliveryNotes ? { delivery_notes: deliveryNotes } : {}),
    },
    ...overrides,
  }).select('id, order_number').single();
  expect(error).toBeNull();
  return { email, orderNumber: data!.order_number as string };
}

test.describe('order display fixes', () => {
  test('the tracking page shows preferences, order notes and courier notes', async ({ page }) => {
    const suffix = randomUUID().slice(0, 8);
    const dietaryOther = `Без ядки ${suffix}`;
    const notes = `Оставете при портиера ${suffix}`;
    const courier = `Звънете два пъти ${suffix}`;
    const order = await seedCustomerFacingOrder({
      user_id: null,
      wants_personalization: true,
      dietary: ['vegan', 'other'],
      dietary_other: dietaryOther,
      size_upper: 'M',
      size_lower: 'L',
      sports: ['yoga'],
      additional_notes: notes,
    }, courier);

    await page.goto('/order/track');
    await page.locator('#orderNumber').fill(order.orderNumber);
    await page.locator('#email').fill(order.email);
    const response = page.waitForResponse((r) => r.url().includes('/api/order/track'));
    await page.getByRole('button', { name: 'Проследи' }).click();
    const body = await (await response).json();

    const card = page.locator('div').filter({ has: page.getByRole('heading', { name: 'Предпочитания' }) }).last();
    await expect(card).toBeVisible();
    await expect(card.getByText('Хранителни ограничения')).toBeVisible();
    await expect(card.getByText(`Веган, Други (${dietaryOther})`)).toBeVisible();
    await expect(card.getByText('Горна част: M / Долна част: L')).toBeVisible();
    await expect(card.getByText('Спорт', { exact: true })).toBeVisible();
    await expect(card.getByText('Йога/пилатес')).toBeVisible();
    await expect(card.getByText('Бележки към поръчката')).toBeVisible();
    await expect(card.getByText(notes)).toBeVisible();
    await expect(page.getByText(`Бележки за доставка: ${courier}`)).toBeVisible();

    // The response gains the preferences and nothing identifying.
    expect(Array.isArray(body.order.preferences)).toBe(true);
    for (const key of ['customer_email', 'email', 'id', 'user_id', 'token']) {
      expect(body.order).not.toHaveProperty(key);
    }
    expect(JSON.stringify(body)).not.toContain(order.email);
  });

  test('the tracking page shows dietary but not stored sports when personalization is off', async ({ page }) => {
    const dietaryOther = `Без соя ${randomUUID().slice(0, 8)}`;
    const order = await seedCustomerFacingOrder({
      user_id: null,
      wants_personalization: false,
      dietary: ['other'],
      dietary_other: dietaryOther,
      size_upper: 'M',
      size_lower: 'L',
      sports: ['yoga'],
    });

    await page.goto('/order/track');
    await page.locator('#orderNumber').fill(order.orderNumber);
    await page.locator('#email').fill(order.email);
    await page.getByRole('button', { name: 'Проследи' }).click();

    const card = page.locator('div').filter({ has: page.getByRole('heading', { name: 'Предпочитания' }) }).last();
    await expect(card.getByText(`(${dietaryOther})`)).toBeVisible();
    await expect(card.getByText('Горна част: M / Долна част: L')).toBeVisible();
    await expect(card.getByText('Спорт', { exact: true })).toHaveCount(0);
    await expect(card.getByText('Цветове')).toHaveCount(0);
    await expect(card.getByText('Вкусове')).toHaveCount(0);
    await expect(page.getByText('Бележки за доставка')).toHaveCount(0);
  });

  test('the tracking page has no preferences card when nothing is saved', async ({ page }) => {
    const order = await seedCustomerFacingOrder({
      user_id: null,
      order_type: 'onetime-revealed',
      box_type: 'onetime-premium',
      wants_personalization: false,
    });

    await page.goto('/order/track');
    await page.locator('#orderNumber').fill(order.orderNumber);
    await page.locator('#email').fill(order.email);
    await page.getByRole('button', { name: 'Проследи' }).click();

    await expect(page.getByRole('heading', { name: 'Детайли на поръчката' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Предпочитания' })).toHaveCount(0);
  });

  test('the account order page shows preferences, order notes and courier notes', async ({ page }) => {
    const suffix = randomUUID().slice(0, 8);
    const dietaryOther = `Без ядки ${suffix}`;
    const notes = `Оставете при портиера ${suffix}`;
    const courier = `Звънете два пъти ${suffix}`;
    const { data: users, error: listError } = await testDb().auth.admin.listUsers({ perPage: 1000 });
    expect(listError).toBeNull();
    const owner = users.users.find((u) => u.email === customer.email);
    expect(owner).toBeTruthy();
    const order = await seedCustomerFacingOrder({
      user_id: owner!.id,
      wants_personalization: false,
      dietary: ['other'],
      dietary_other: dietaryOther,
      size_upper: 'M',
      size_lower: 'L',
      sports: ['yoga'],
      additional_notes: notes,
    }, courier);

    await login(page, customer.email);
    await page.goto(`/account/orders/${order.orderNumber}`);

    const card = page.locator('div').filter({ has: page.getByRole('heading', { name: 'Предпочитания' }) }).last();
    await expect(card.getByText(`(${dietaryOther})`)).toBeVisible();
    await expect(card.getByText('Горна част: M / Долна част: L')).toBeVisible();
    await expect(card.getByText(notes)).toBeVisible();
    await expect(card.getByText('Спорт', { exact: true })).toHaveCount(0);
    await expect(page.getByText(`Бележки за доставка: ${courier}`)).toBeVisible();
  });
  test('preference formatters skip blank-only lists, blank ids and blank labels', () => {
    const blank = { sports: {}, flavors: {}, dietary: {}, colors: {}, sizes: {} };
    expect(buildOrderPreferenceRows(
      {
        wants_personalization: true,
        dietary: ['', '  '],
        sports: [' '],
        colors: ['', ' '],
        flavors: [''],
        size_upper: ' ',
        size_lower: '',
        additional_notes: '  ',
      },
      blank,
    )).toEqual([]);
    expect(buildPersonalizationLines(
      { wants_personalization: true, dietary: ['', ' '], sports: [''], colors: [' ', ''], flavors: [' '] },
      { ...blank, contents: {}, boxTypes: {} },
    )).toEqual([]);

    // A blank label is skipped, and real entries still show.
    const rows = buildOrderPreferenceRows(
      { wants_personalization: false, dietary: ['a', 'vegan', ''] },
      { ...blank, dietary: { a: '  ', vegan: 'Веган' } },
    );
    expect(rows).toEqual([{ label: 'Хранителни ограничения', value: 'Веган' }]);
  });

  test('buildPersonalizationLines ignores inherited keys and null entries', () => {
    const lines = buildPersonalizationLines(
      {
        wants_personalization: false,
        dietary: [null, 'vegan', '__proto__'] as unknown as string[],
        size_upper: '__proto__',
        sports: ['yoga'],
      },
      { sports: {}, flavors: {}, dietary: { vegan: 'Веган' }, colors: {}, contents: {}, boxTypes: {}, sizes: {} },
    );

    expect(lines.join('\n')).not.toContain('[object Object]');
    expect(lines.every((line) => line.trim() !== '' && !/:\s*$/.test(line))).toBe(true);
    expect(lines).toContain('Диета: Веган, __proto__');
    expect(lines).toContain('Размер (горна): __proto__');
    expect(lines.join('\n')).not.toContain('Спортове');

    expect(buildPersonalizationLines(
      { wants_personalization: true, dietary: [null] as unknown as string[], sports: [null] as unknown as string[], additional_notes: '  ' },
      { sports: {}, flavors: {}, dietary: {}, colors: {}, contents: {}, boxTypes: {}, sizes: {} },
    )).toEqual([]);
  });

  test('the confirmation email does not fail or trust inherited object properties as labels', () => {
    const html = generateConfirmationEmail(
      {
        firstName: 'Тест',
        lastName: 'Клиент',
        email: 'inherited@fitflow.test',
        boxType: 'onetime-premium',
        boxTypeDisplay: 'Премиум',
        wantsPersonalization: true,
        orderId: 'FF-000000-TEST',
        sports: ['constructor'],
        flavors: ['hasOwnProperty'],
        dietary: ['constructor', '__proto__'],
        sizeUpper: 'toString',
        sizeLower: '__proto__',
        colors: ['constructor', '#12ab34'],
        hasPromoCode: false,
      },
      'order',
      { sports: {}, flavors: {}, dietary: {}, colors: {}, sizes: {} },
    );

    expect(html).toContain('<strong>Диетични предпочитания:</strong> constructor, __proto__');
    expect(html).toContain('<strong>Размер (горна част):</strong> toString');
    expect(html).toContain('<strong>Размер (долна част):</strong> __proto__');
    expect(html).toContain('<strong>Спортове:</strong> constructor');
    expect(html).toContain('<strong>Вкусове:</strong> hasOwnProperty');
  });

  test('the confirmation email skips non-string saved entries instead of failing', () => {
    const html = generateConfirmationEmail(
      {
        firstName: 'Тест',
        lastName: 'Клиент',
        email: 'nulls@fitflow.test',
        boxType: 'onetime-premium',
        boxTypeDisplay: 'Премиум',
        wantsPersonalization: true,
        orderId: 'FF-000000-TEST',
        dietary: [null, 'vegan'] as unknown as string[],
        sports: [null, 'yoga'] as unknown as string[],
        flavors: [null] as unknown as string[],
        colors: [null, '#12ab34'] as unknown as string[],
        sizeUpper: 5 as unknown as string,
        additionalNotes: 7 as unknown as string,
        hasPromoCode: false,
      },
      'order',
      { sports: {}, flavors: {}, dietary: {}, colors: {}, sizes: {} },
    );

    expect(html).toContain('<strong>Диетични предпочитания:</strong> vegan');
    expect(html).toContain('<strong>Спортове:</strong> yoga');
    expect(html).toContain('background-color: #12ab34;');
    expect(html).not.toContain('Вкусове');
    expect(html).not.toContain('Размер (горна част)');
    expect(html).not.toContain('Допълнителни бележки');
  });

  test('the confirmation email renders only #RRGGBB colours as swatches', () => {
    const html = generateConfirmationEmail(
      {
        firstName: 'Тест',
        lastName: 'Клиент',
        email: 'colors@fitflow.test',
        boxType: 'onetime-premium',
        boxTypeDisplay: 'Премиум',
        wantsPersonalization: true,
        orderId: 'FF-000000-TEST',
        colors: ['#12ab34', 'red; background-image: url(https://example.test/x)', '#12ab34; color: red', '#fff', 'url(x)'],
        hasPromoCode: false,
      },
      'order',
      { colors: {} },
    );

    expect(html).toContain('width: 24px; height: 24px; background-color: #12ab34;');
    expect(html.match(/width: 24px; height: 24px/g)).toHaveLength(1);
    expect(html).not.toContain('background-image');
    expect(html).not.toContain('example.test');
    expect(html).not.toContain('color: red');
    expect(html).not.toContain('url(');

    const none = generateConfirmationEmail(
      {
        firstName: 'Тест',
        lastName: 'Клиент',
        email: 'colors@fitflow.test',
        boxType: 'onetime-premium',
        boxTypeDisplay: 'Премиум',
        wantsPersonalization: true,
        orderId: 'FF-000000-TEST',
        colors: ['red; background-image: url(https://example.test/x)'],
        hasPromoCode: false,
      },
      'order',
      { colors: {} },
    );
    expect(none).not.toContain('Любими цветове');
    expect(none).not.toContain('background-image');
  });

  test('the confirmation email escapes unknown dietary and size values when personalization is off', () => {
    const html = generateConfirmationEmail(
      {
        firstName: 'Тест',
        lastName: 'Клиент',
        email: 'escape@fitflow.test',
        boxType: 'onetime-premium',
        boxTypeDisplay: 'Премиум',
        wantsPersonalization: false,
        orderId: 'FF-000000-TEST',
        dietary: ['<b>x</b>', 'other'],
        dietaryOther: '<i>y</i>',
        sizeUpper: '<u>m</u>',
        sizeLower: '"><script>alert(1)</script>',
        hasPromoCode: false,
      },
      'order',
      { dietary: { other: 'Други' }, sizes: {} },
    );

    expect(html).toContain('Диетични предпочитания');
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).toContain('&lt;i&gt;y&lt;/i&gt;');
    expect(html).toContain('&lt;u&gt;m&lt;/u&gt;');
    expect(html).not.toContain('<b>x</b>');
    expect(html).not.toContain('<i>y</i>');
    expect(html).not.toContain('<u>m</u>');
    expect(html).not.toContain('<script>');
  });

  test('the simple confirmation email preview shows dietary and sizes without personalization', async ({ page }) => {
    await login(page, staff.email);
    const response = await page.request.get('/api/admin/email-preview?template=order-confirmation-simple');
    expect(response.status()).toBe(200);
    const html = await response.text();

    expect(html).toContain('Диетични предпочитания');
    expect(html).toContain('Без ядки');
    expect(html).toContain('Размер (горна част)');
    expect(html).toContain('Размер (долна част)');
    expect(html).toContain('Персонализация:</strong> Не');
    expect(html).not.toContain('Спортове:');
  });

  test('the order confirmation email preview with personalization still shows sports', async ({ page }) => {
    await login(page, staff.email);
    const response = await page.request.get('/api/admin/email-preview?template=order-confirmation');
    expect(response.status()).toBe(200);
    const html = await response.text();

    expect(html).toContain('Спортове:');
    expect(html).toContain('Вкусове:');
    expect(html).toContain('Любими цветове');
    expect(html).toMatch(/background-color: #(0A1A33|000000);/);
    expect(html).toContain('Диетични предпочитания');
    expect(html).toContain('Размер (горна част)');
    expect(html).toContain('Допълнителни бележки');
  });

  test('the admin order row shows dietary and sizes but hides sports when personalization is off', async ({ page }) => {
    const dietaryOther = `Без ядки ${randomUUID().slice(0, 8)}`;
    const order = await seedOrderWithoutPersonalization(dietaryOther);

    await login(page, staff.email);
    // The list defaults to the current delivery cycle; the seeded order has none.
    await page.goto('/admin/orders?cycleId=all');
    await page.getByPlaceholder('Търси по номер, имейл, име...').fill(order.orderNumber);
    await page.getByRole('button', { name: 'Търси' }).click();

    const row = page.locator('tbody tr').filter({ hasText: order.orderNumber });
    await expect(row).toHaveCount(1);
    await page.waitForLoadState('networkidle');
    await row.getByRole('button', { name: /Детайли/ }).click();
    await expect(row.getByRole('button', { name: /Скрий/ })).toBeVisible();

    const detail = page.locator('tbody tr').filter({ hasText: 'Без персонализация' });
    await expect(detail.getByText(dietaryOther)).toBeVisible();
    await expect(detail.getByText('Размер горна част').locator('xpath=following-sibling::dd')).toHaveText('M');
    await expect(detail.getByText('Размер долна част').locator('xpath=following-sibling::dd')).toHaveText('L');
    await expect(detail.getByText('Без персонализация')).toBeVisible();
    await expect(detail.getByText('Спортове', { exact: true })).toHaveCount(0);
  });

  test('the admin order row shows unknown saved option names as raw text without crashing', async ({ page }) => {
    const dietaryOther = `Без ядки ${randomUUID().slice(0, 8)}`;
    const order = await seedOrderWithoutPersonalization(dietaryOther, ['constructor', 'other'], {
      upper: '__proto__',
      lower: 'constructor',
    });

    await login(page, staff.email);
    await page.goto('/admin/orders?cycleId=all');
    await page.getByPlaceholder('Търси по номер, имейл, име...').fill(order.orderNumber);
    await page.getByRole('button', { name: 'Търси' }).click();

    const row = page.locator('tbody tr').filter({ hasText: order.orderNumber });
    await expect(row).toHaveCount(1);
    await page.waitForLoadState('networkidle');
    await row.getByRole('button', { name: /Детайли/ }).click();
    await expect(row.getByRole('button', { name: /Скрий/ })).toBeVisible();

    const detail = page.locator('tbody tr').filter({ hasText: 'Без персонализация' });
    await expect(detail.getByText('Размер горна част').locator('xpath=following-sibling::dd')).toHaveText('__proto__');
    await expect(detail.getByText('Размер долна част').locator('xpath=following-sibling::dd')).toHaveText('constructor');
    await expect(detail.getByText(dietaryOther)).toBeVisible();
  });

  test('the admin order row shows sports, flavours, sizes, dietary and notes when personalization is on', async ({ page }) => {
    const suffix = randomUUID().slice(0, 8);
    const texts = {
      sport: `Скално катерене ${suffix}`,
      flavor: `Касис ${suffix}`,
      dietary: `Без соя ${suffix}`,
      notes: `Звънете на портиера ${suffix}`,
    };
    const order = await seedOrderWithPersonalization(texts);

    await login(page, staff.email);
    await page.goto('/admin/orders?cycleId=all');
    await page.getByPlaceholder('Търси по номер, имейл, име...').fill(order.orderNumber);
    await page.getByRole('button', { name: 'Търси' }).click();

    const row = page.locator('tbody tr').filter({ hasText: order.orderNumber });
    await expect(row).toHaveCount(1);
    await page.waitForLoadState('networkidle');
    await row.getByRole('button', { name: /Детайли/ }).click();
    await expect(row.getByRole('button', { name: /Скрий/ })).toBeVisible();

    const detail = page.locator('tbody tr').filter({ hasText: texts.sport });
    await expect(detail).toHaveCount(1);
    await expect(detail.getByText('Спортове', { exact: true })).toBeVisible();
    await expect(detail.getByText(texts.sport)).toBeVisible();
    await expect(detail.getByText(texts.flavor)).toBeVisible();
    await expect(detail.getByText('Размер горна част')).toBeVisible();
    await expect(detail.getByText('Размер долна част')).toBeVisible();
    await expect(detail.getByText(texts.dietary)).toBeVisible();
    await expect(detail.getByText(texts.notes)).toBeVisible();
    await expect(detail.getByText('Без персонализация')).toHaveCount(0);
  });

  test('the admin subscription page shows dietary, sizes and notes but not sports when personalization is off', async ({ page }) => {
    const suffix = randomUUID().slice(0, 8);
    const sportOther = `Скално катерене ${suffix}`;
    const dietaryOther = `Без соя ${suffix}`;
    const notes = `Звънете на портиера ${suffix}`;
    const db = testDb();
    const { data: user, error: userError } = await db.auth.admin.createUser({
      email: `display.sub.${randomUUID()}@fitflow.test`, password: PASSWORD, email_confirm: true,
      user_metadata: { full_name: 'Тестова Клиентка' },
    });
    expect(userError).toBeNull();
    const { data: address, error: addressError } = await db.from('addresses').insert({
      user_id: user.user!.id, first_name: 'Тестова', last_name: 'Клиентка', phone: '0888111222',
      city: 'София', postal_code: '1000', street_address: 'ул. Тестова 99',
    }).select('id').single();
    expect(addressError).toBeNull();
    const { data: sub, error: subError } = await db.from('subscriptions').insert({
      user_id: user.user!.id, box_type: 'monthly-standard', frequency: 'monthly',
      wants_personalization: false, default_address_id: address!.id,
      base_price_eur: 24.9, current_price_eur: 24.9,
      sports: ['other'], sport_other: sportOther,
      dietary: ['other'], dietary_other: dietaryOther,
      size_upper: 'M', size_lower: 'L', additional_notes: notes,
    }).select('id').single();
    expect(subError).toBeNull();

    await login(page, staff.email);
    await page.goto(`/admin/subscriptions/${sub!.id}`);
    const section = page.locator('div').filter({ has: page.getByRole('heading', { name: 'Персонализация' }) }).last();
    await expect(section.getByText(dietaryOther)).toBeVisible();
    await expect(section.getByText('Горе: M')).toBeVisible();
    await expect(section.getByText('Долу: L')).toBeVisible();
    await expect(section.getByText(notes)).toBeVisible();
    await expect(page.getByText(sportOther)).toHaveCount(0);
  });

  test('the admin order row hides dietary other text when "other" is no longer selected', async ({ page }) => {
    const withdrawn = `Оттеглено ${randomUUID().slice(0, 8)}`;
    const order = await seedOrderWithoutPersonalization(withdrawn, ['vegan']);

    await login(page, staff.email);
    await page.goto('/admin/orders?cycleId=all');
    await page.getByPlaceholder('Търси по номер, имейл, име...').fill(order.orderNumber);
    await page.getByRole('button', { name: 'Търси' }).click();

    const row = page.locator('tbody tr').filter({ hasText: order.orderNumber });
    await expect(row).toHaveCount(1);
    await page.waitForLoadState('networkidle');
    await row.getByRole('button', { name: /Детайли/ }).click();
    await expect(row.getByRole('button', { name: /Скрий/ })).toBeVisible();

    const detail = page.locator('tbody tr').filter({ hasText: 'Без персонализация' });
    await expect(detail.getByText('Размер горна част')).toBeVisible();
    await expect(detail.getByText(withdrawn)).toHaveCount(0);
  });

  test('POST /api/order rejects preference lists that are not arrays of strings', async ({ page }) => {
    const email = `badprefs.${randomUUID()}@fitflow.test`;
    const base = {
      firstName: 'Тестова',
      lastName: 'Клиентка',
      email,
      phone: '0888111222',
      isGuest: true,
      boxType: 'onetime-premium',
      deliveryMethod: 'address',
    };

    for (const body of [
      { ...base, preferences: { dietary: [null] } },
      { ...base, preferences: { sports: 'yoga' } },
      { ...base, sizes: { upper: 5 } },
    ]) {
      const response = await page.request.post('/api/order', { data: body });
      expect(response.status()).toBe(400);
      expect((await response.json()).error).toBe('Невалидни данни за предпочитания.');
    }

    const { count, error } = await testDb().from('orders').select('id', { head: true, count: 'exact' })
      .eq('customer_email', email);
    expect(error).toBeNull();
    expect(count).toBe(0);
  });
});

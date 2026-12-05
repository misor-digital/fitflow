import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { emailsAboutOrder, testDb } from './helpers';

/** Notes the seeded orders were created with (as if typed on the order page). */
const SEEDED_NOTES = 'Бележка от поръчката';

async function seedOrder(options: { status?: string; expired?: boolean; premium?: boolean } = {}) {
  const token = randomUUID();
  const { data, error } = await testDb().from('orders').insert({
    customer_first_name: 'Тестова',
    customer_last_name: 'Клиентка',
    customer_email: `token.${randomUUID()}@fitflow.test`,
    customer_phone: '0888111222',
    box_type: options.premium ? 'onetime-premium' : 'onetime-standard',
    status: options.status ?? 'pending',
    shipping_address: {
      first_name: 'Тестова', last_name: 'Клиентка', phone: '0888111222',
      city: 'София', postal_code: '1000', street_address: 'ул. Тестова 99',
    },
    wants_personalization: false,
    dietary: ['none'],
    additional_notes: SEEDED_NOTES,
    size_upper: options.premium ? 'M' : null,
    size_lower: options.premium ? 'L' : null,
    personalization_token: token,
    personalization_token_expires_at: new Date(Date.now() + (options.expired ? -60_000 : 60_000)).toISOString(),
  }).select('id').single();
  expect(error).toBeNull();
  return { id: data!.id, token };
}

// The popup never touches the order notes, even when a client sends the key.
const preferences = {
  dietary: ['vegan'], sports: ['yoga'], additional_notes: 'Тестова бележка',
};

test('one-time personalization saves once and rejects reuse, keeping the order notes', async ({ page }) => {
  const order = await seedOrder();
  const payload = { action: 'update_preferences', token: order.token, preferences };
  const first = await page.request.patch(`/api/order/${order.id}`, { data: payload });
  expect(first.status()).toBe(200);
  const second = await page.request.patch(`/api/order/${order.id}`, { data: payload });
  expect(second.status()).toBe(404);
  const { data, error } = await testDb().from('orders')
    .select('dietary,sports,additional_notes,wants_personalization,personalization_token')
    .eq('id', order.id).single();
  expect(error).toBeNull();
  expect(data).toMatchObject({
    dietary: ['vegan'], sports: ['yoga'], additional_notes: SEEDED_NOTES,
    wants_personalization: true, personalization_token: null,
  });
});

test('notes alone do not make the saved order personalized', async ({ page }) => {
  const order = await seedOrder();
  const response = await page.request.patch(`/api/order/${order.id}`, {
    data: { action: 'update_preferences', token: order.token, preferences: { dietary: ['vegan'], additional_notes: 'Тестова бележка' } },
  });
  expect(response.status()).toBe(200);
  const { data } = await testDb().from('orders').select('additional_notes,wants_personalization').eq('id', order.id).single();
  expect(data).toMatchObject({ additional_notes: SEEDED_NOTES, wants_personalization: false });
});

for (const scenario of ['unknown', 'expired', 'other-order', 'delivered', 'processing'] as const) {
  test(`personalization rejects ${scenario} token without modifying the order`, async ({ page }) => {
    const status = scenario === 'delivered' || scenario === 'processing' ? scenario : 'pending';
    const order = await seedOrder({ expired: scenario === 'expired', status });
    const other = scenario === 'other-order' ? await seedOrder() : null;
    const response = await page.request.patch(`/api/order/${order.id}`, {
      data: { action: 'update_preferences', token: other?.token ?? (scenario === 'unknown' ? randomUUID() : order.token), preferences },
    });
    expect(response.status()).toBe(404);
    const { data, error } = await testDb().from('orders').select('dietary,personalization_token').eq('id', order.id).single();
    expect(error).toBeNull();
    expect(data).toMatchObject({ dietary: ['none'], personalization_token: order.token });
  });
}

test('invalid preferences preserve the token and can be corrected', async ({ page }) => {
  const order = await seedOrder({ premium: true });
  const url = `/api/order/${order.id}`;
  const invalid = await page.request.patch(url, {
    data: { action: 'update_preferences', token: order.token, preferences: { dietary: ['other'], size_upper: 'M' } },
  });
  expect(invalid.status()).toBe(400);
  const valid = await page.request.patch(url, {
    data: { action: 'update_preferences', token: order.token, preferences: { dietary: ['none'], size_upper: 'M', size_lower: 'L' } },
  });
  expect(valid.status()).toBe(200);
});

for (const body of [null, [], 'invalid'] as const) {
  test(`malformed personalization body ${JSON.stringify(body)} is rejected`, async ({ page }) => {
    const order = await seedOrder();
    const response = await page.request.patch(`/api/order/${order.id}`, { data: body });
    expect(response.status()).toBe(400);
  });
}

test('concurrent use of one token can update the order only once', async ({ page }) => {
  const order = await seedOrder();
  const responses = await Promise.all([['fitness'], ['running']].map((sports) =>
    page.request.patch(`/api/order/${order.id}`, {
      data: { action: 'update_preferences', token: order.token, preferences: { dietary: ['none'], sports } },
    })));
  expect(responses.filter((response) => response.ok())).toHaveLength(1);
  const { data, error } = await testDb().from('orders').select('sports,personalization_token').eq('id', order.id).single();
  expect(error).toBeNull();
  expect([['fitness'], ['running']]).toContainEqual(data!.sports);
  expect(data!.personalization_token).toBeNull();
});

test('personalization rate limiting rejects repeated invalid updates without consuming the token', async ({ page }) => {
  const order = await seedOrder();
  for (let attempt = 0; attempt < 10; attempt++) {
    const response = await page.request.patch(`/api/order/${order.id}`, {
      data: { action: 'update_preferences', token: order.token, preferences: {} },
    });
    expect(response.status()).toBe(400);
  }
  const blocked = await page.request.patch(`/api/order/${order.id}`, {
    data: { action: 'update_preferences', token: order.token, preferences: { dietary: ['none'] } },
  });
  expect(blocked.status()).toBe(429);
  const { data } = await testDb().from('orders').select('personalization_token,dietary').eq('id', order.id).single();
  expect(data).toMatchObject({ personalization_token: order.token, dietary: ['none'] });
});

test('a popup save is recorded as a guest change and sends one update email', async ({ page }) => {
  const order = await seedOrder({ status: 'confirmed' });
  const response = await page.request.patch(`/api/order/${order.id}`, {
    data: { action: 'update_preferences', token: order.token, preferences: { dietary: ['vegan'], sports: ['yoga'] } },
  });
  expect(response.status()).toBe(200);

  const { data: changes, error } = await testDb().from('order_changes')
    .select('change_type, author_type, author_user_id, author_name, author_email, lines, reviewed_at')
    .eq('order_id', order.id).order('change_type');
  expect(error).toBeNull();
  const { data: stored } = await testDb().from('orders').select('customer_email').eq('id', order.id).single();
  expect(changes!.map((c) => c.change_type)).toEqual(['dietary_sizes', 'personalization']);
  for (const change of changes!) {
    expect(change).toMatchObject({
      author_type: 'guest', author_user_id: null, author_name: 'Тестова Клиентка',
      author_email: stored!.customer_email, reviewed_at: null,
    });
  }
  expect(changes![0].lines).toEqual([{ label: 'Хранителни ограничения', old: 'Не', new: 'Веган' }]);

  const emails = await emailsAboutOrder(order.id, 'order-updated', 1);
  expect(emails).toHaveLength(1);
  expect(emails[0].recipient_email).toBe(stored!.customer_email);
});

test('a popup save without changes uses up the token but records and emails nothing', async ({ page }) => {
  const order = await seedOrder();
  const response = await page.request.patch(`/api/order/${order.id}`, {
    data: { action: 'update_preferences', token: order.token, preferences: { dietary: ['none'] } },
  });
  expect(response.status()).toBe(200);
  const { data } = await testDb().from('orders').select('personalization_token').eq('id', order.id).single();
  expect(data!.personalization_token).toBeNull();
  const { count } = await testDb().from('order_changes').select('id', { count: 'exact', head: true }).eq('order_id', order.id);
  expect(count).toBe(0);
  expect(await emailsAboutOrder(order.id, 'order-updated', 0)).toHaveLength(0);
});

test('a popup save is refused once the order moved on, even with a valid token', async ({ page }) => {
  const order = await seedOrder();
  await testDb().from('orders').update({ status: 'processing' }).eq('id', order.id);
  const response = await page.request.patch(`/api/order/${order.id}`, {
    data: { action: 'update_preferences', token: order.token, preferences: { dietary: ['vegan'] } },
  });
  expect(response.status()).toBe(404);
  const { data } = await testDb().from('orders').select('dietary, personalization_token').eq('id', order.id).single();
  expect(data).toMatchObject({ dietary: ['none'], personalization_token: order.token });
});

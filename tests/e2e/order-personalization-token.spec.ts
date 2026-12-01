import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { testDb } from './helpers';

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
    size_upper: options.premium ? 'M' : null,
    size_lower: options.premium ? 'L' : null,
    personalization_token: token,
    personalization_token_expires_at: new Date(Date.now() + (options.expired ? -60_000 : 60_000)).toISOString(),
  }).select('id').single();
  expect(error).toBeNull();
  return { id: data!.id, token };
}

const preferences = {
  dietary: ['vegan'], sports: ['yoga'], additional_notes: 'Тестова бележка',
};

test('one-time personalization saves once and rejects reuse', async ({ page }) => {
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
    dietary: ['vegan'], sports: ['yoga'], additional_notes: 'Тестова бележка',
    wants_personalization: true, personalization_token: null,
  });
});

for (const scenario of ['unknown', 'expired', 'other-order', 'delivered'] as const) {
  test(`personalization rejects ${scenario} token without modifying the order`, async ({ page }) => {
    const order = await seedOrder({ expired: scenario === 'expired', status: scenario === 'delivered' ? 'delivered' : 'pending' });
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
  const responses = await Promise.all(['Първа', 'Втора'].map((note) =>
    page.request.patch(`/api/order/${order.id}`, {
      data: { action: 'update_preferences', token: order.token, preferences: { dietary: ['none'], additional_notes: note } },
    })));
  expect(responses.filter((response) => response.ok())).toHaveLength(1);
  const { data, error } = await testDb().from('orders').select('additional_notes,personalization_token').eq('id', order.id).single();
  expect(error).toBeNull();
  expect(['Първа', 'Втора']).toContain(data!.additional_notes);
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

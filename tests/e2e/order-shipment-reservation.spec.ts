import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { login, testDb } from './helpers';
import { staff } from './test-data';

/**
 * Creating a waybill reserves the order before Speedy is called, so customer
 * delivery edits and cancellations cannot slip in between. Speedy is blocked
 * in the tests, so every attempt fails at the Speedy call.
 */
async function seedOrder(startedAt: string | null = null) {
  const { data, error } = await testDb().from('orders').insert({
    customer_first_name: 'Тестова',
    customer_last_name: 'Резервация',
    customer_email: `reserve.${randomUUID()}@fitflow.test`,
    customer_phone: '0888111222',
    box_type: 'onetime-standard',
    status: 'confirmed',
    shipping_address: {
      first_name: 'Тестова', last_name: 'Резервация', phone: '0888111222',
      city: 'София', postal_code: '1000', street_address: 'ул. Тестова 5',
    },
    wants_personalization: false,
    dietary: ['none'],
    speedy_shipment_started_at: startedAt,
  }).select('id').single();
  expect(error).toBeNull();
  return data!.id as string;
}

async function readOrder(id: string) {
  const { data } = await testDb().from('orders')
    .select('speedy_waybill_id, speedy_shipment_started_at').eq('id', id).single();
  return data!;
}

test.describe('waybill reservation', () => {
  test.beforeEach(async ({ page }) => {
    await login(page, staff.email);
  });

  test('a failed waybill attempt releases the order again', async ({ page }) => {
    const id = await seedOrder();
    const response = await page.request.post('/api/admin/speedy/shipment', { data: { orderId: id } });
    expect(response.ok()).toBe(false);
    expect(response.status()).not.toBe(409);
    expect(await readOrder(id)).toEqual({ speedy_waybill_id: null, speedy_shipment_started_at: null });
  });

  test('a waybill is not started while another attempt holds the order', async ({ page }) => {
    const startedAt = new Date().toISOString();
    const id = await seedOrder(startedAt);

    const single = await page.request.post('/api/admin/speedy/shipment', { data: { orderId: id } });
    expect(single.status()).toBe(409);

    const bulk = await page.request.post('/api/admin/speedy/shipment/bulk', { data: { orderIds: [id] } });
    expect(bulk.ok()).toBe(true);
    const body = await bulk.json();
    expect(body).toMatchObject({ total: 1, created: 0, failed: 0, skipped: 1 });
    expect(body.results[0]).toMatchObject({ orderId: id, status: 'skipped' });

    // The other attempt's reservation is left as it was.
    const order = await readOrder(id);
    expect(new Date(order.speedy_shipment_started_at!).getTime()).toBe(new Date(startedAt).getTime());
  });

  test('an abandoned reservation does not block a new attempt', async ({ page }) => {
    const id = await seedOrder(new Date(Date.now() - 20 * 60_000).toISOString());
    const response = await page.request.post('/api/admin/speedy/shipment/bulk', { data: { orderIds: [id] } });
    const body = await response.json();
    expect(body).toMatchObject({ total: 1, failed: 1, skipped: 0 });
    expect(await readOrder(id)).toEqual({ speedy_waybill_id: null, speedy_shipment_started_at: null });
  });
});

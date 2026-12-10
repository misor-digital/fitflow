import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { testDb } from './helpers';

/**
 * Guest order tracking and promo codes are looked up with ILIKE. The input
 * must match exactly (ignoring letter case): `%`, `_` and `*` are not wildcards.
 *
 * The track API allows 5 lookups per 15 minutes per IP, so the local counters
 * are cleared around each test. Local test database only.
 */

const NOT_FOUND = 'Поръчка с тези данни не е намерена.';

async function clearTrackRateLimits() {
  const { error } = await testDb().from('rate_limits').delete().like('key', 'order_track:%');
  expect(error).toBeNull();
}

async function seedGuestOrder() {
  const email = `track.${randomUUID()}@fitflow.test`;
  const { data, error } = await testDb().from('orders').insert({
    customer_first_name: 'Тестова',
    customer_last_name: 'Клиентка',
    customer_email: email,
    customer_phone: '0888111222',
    box_type: 'onetime-standard',
    status: 'pending',
    user_id: null,
    shipping_address: {
      first_name: 'Тестова', last_name: 'Клиентка', phone: '0888111222',
      city: 'София', postal_code: '1000', street_address: 'ул. Тестова 99',
    },
  }).select('order_number').single();
  expect(error).toBeNull();
  return { email, orderNumber: data!.order_number as string };
}

test.describe('guest order tracking needs the exact email', () => {
  test.beforeEach(clearTrackRateLimits);
  test.afterEach(clearTrackRateLimits);

  async function track(page: Page, email: string, order: string) {
    const query = new URLSearchParams({ email, order });
    return page.request.get(`/api/order/track?${query.toString()}`);
  }

  test('wildcard emails do not find an order', async ({ page }) => {
    const order = await seedGuestOrder();
    const [local, domain] = order.email.split('@');
    const patterns = [
      '%@%.%',
      '*@*.*',
      `${local.slice(0, 6)}%@${domain}`,
      `${local.slice(0, 3)}_${local.slice(4)}@${domain}`,
    ];

    for (const email of patterns) {
      const response = await track(page, email, order.orderNumber);
      expect(response.status(), email).toBe(404);
      const text = await response.text();
      expect(JSON.parse(text)).toEqual({ error: NOT_FOUND });
      expect(text).not.toContain('Тестова');
    }
  });

  test('the exact email finds the order whatever its letter case', async ({ page }) => {
    const order = await seedGuestOrder();

    const upper = await track(page, order.email.toUpperCase(), order.orderNumber);
    expect(upper.status()).toBe(200);
    expect((await upper.json()).order.orderNumber).toBe(order.orderNumber);

    const exact = await track(page, order.email, order.orderNumber);
    expect(exact.status()).toBe(200);
    expect((await exact.json()).order.customerFirstName).toBe('Тестова');
  });

  test('an email stored with capital letters is still found by the lower-case email', async ({ page }) => {
    const order = await seedGuestOrder();
    const mixed = order.email.replace('track.', 'Track.');
    const { error } = await testDb().from('orders').update({ customer_email: mixed }).eq('order_number', order.orderNumber);
    expect(error).toBeNull();

    const response = await track(page, order.email, order.orderNumber);
    expect(response.status()).toBe(200);
  });
});

test.describe('promo codes need the exact code', () => {
  test('patterns give no discount and the exact code works in any letter case', async ({ page }) => {
    const db = testDb();
    const code = `WLDX${randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase()}`;
    const { error: insertError } = await db.from('promo_codes').insert({ code, discount_percent: 10, is_enabled: true });
    expect(insertError).toBeNull();

    // With this one enabled, `%` and a prefix each match exactly one code.
    const { data: others, error: listError } = await db
      .from('promo_codes').select('id').eq('is_enabled', true).neq('code', code);
    expect(listError).toBeNull();
    const otherIds = (others ?? []).map((row) => row.id as string);
    if (otherIds.length > 0) {
      const { error } = await db.from('promo_codes').update({ is_enabled: false }).in('id', otherIds);
      expect(error).toBeNull();
    }

    try {
      const patterns = [
        '%',
        'WLDX%',
        'wldx%',
        `${code.slice(0, 5)}_${code.slice(6)}`,
        `WLDX*`,
        `${code}%`,
        `%${code.slice(2)}`,
      ];

      for (const pattern of patterns) {
        const validate = await page.request.get(`/api/promo/validate?code=${encodeURIComponent(pattern)}`);
        expect((await validate.json()).valid, `validate ${pattern}`).toBe(false);

        const prices = await page.request.get(`/api/catalog?type=prices&promoCode=${encodeURIComponent(pattern)}`);
        const body = await prices.json();
        expect(body.prices['onetime-standard'].discountPercent, `prices ${pattern}`).toBe(0);
      }

      // A pattern cannot be used to place an order: it is refused like a stale code.
      const staleError = 'Промо кодът вече не е валиден. Премахнете го и опитайте отново.';
      const email = `wildcard.${randomUUID()}@fitflow.test`;
      const orderBody = {
        firstName: 'Тестова',
        lastName: 'Клиентка',
        email,
        phone: '0888111222',
        isGuest: true,
        boxType: 'onetime-standard',
        deliveryMethod: 'speedy_office',
        speedyOffice: { id: '1', name: 'Офис Тест', address: 'ул. Тестова 1' },
      };
      for (const pattern of ['%', 'WLDX%']) {
        const response = await page.request.post('/api/order', { data: { ...orderBody, promoCode: pattern } });
        expect(response.status(), `order ${pattern}`).toBe(400);
        expect((await response.json()).error).toBe(staleError);
      }
      const { count, error: countError } = await db.from('orders')
        .select('id', { head: true, count: 'exact' }).eq('customer_email', email);
      expect(countError).toBeNull();
      expect(count).toBe(0);

      // The exact code works whatever its letter case.
      const lower = code.toLowerCase();
      const validate = await page.request.get(`/api/promo/validate?code=${encodeURIComponent(lower)}`);
      expect(await validate.json()).toMatchObject({ valid: true, code, discountPercent: 10 });

      const prices = await page.request.get(`/api/catalog?type=prices&promoCode=${encodeURIComponent(lower)}`);
      expect((await prices.json()).prices['onetime-standard'].discountPercent).toBe(10);

      const placed = await page.request.post('/api/order', { data: { ...orderBody, promoCode: lower } });
      expect(placed.status()).toBe(201);
      const { data: order, error: orderError } = await db.from('orders')
        .select('promo_code, discount_percent, original_price_eur, final_price_eur')
        .eq('customer_email', email).single();
      expect(orderError).toBeNull();
      expect(order!.promo_code).toBe(lower);
      expect(Number(order!.discount_percent)).toBe(10);
      expect(Number(order!.final_price_eur)).toBeLessThan(Number(order!.original_price_eur));

      const { data: promoRow } = await db.from('promo_codes').select('current_uses').eq('code', code).single();
      expect(promoRow!.current_uses).toBe(1);
    } finally {
      await db.from('promo_codes').update({ is_enabled: false }).eq('code', code);
      if (otherIds.length > 0) {
        await db.from('promo_codes').update({ is_enabled: true }).in('id', otherIds);
      }
    }
  });
});

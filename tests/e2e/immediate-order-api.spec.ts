import type { APIRequestContext, APIResponse } from '@playwright/test';
import { test as base, expect } from './fixtures';
import { login, testDb } from './helpers';
import { promo, staff, PASSWORD } from './test-data';
import { computeImmediateDeliveryDates } from '../../lib/utils/working-days';
import { todaySofia } from '../../lib/utils/sofia-time';
import { generateConfirmationEmail } from '../../lib/email/templates';

/**
 * Immediate ordering: turning a reservation into an order (POST /api/order with
 * orderType "immediate-self-pick"), the restock on cancellation and the guard on
 * cancelled orders.
 *
 * Every test creates its own category, products, variants and edition through the
 * database, so parallel tests never share stock. Each visitor is a request
 * context with its own cookie jar and its own x-forwarded-for (the order route
 * rate-limits per IP). The reservation API requires the site's own Origin.
 */

const db = testDb();

const test = base.extend<{ visitor: () => Promise<APIRequestContext> }>({
  visitor: async ({ playwright, baseURL }, provide) => {
    const contexts: APIRequestContext[] = [];
    await provide(async () => {
      const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
      const context = await playwright.request.newContext({
        baseURL,
        extraHTTPHeaders: { 'x-forwarded-for': ip, origin: new URL(baseURL!).origin },
      });
      contexts.push(context);
      return context;
    });
    await Promise.all(contexts.map((c) => c.dispose()));
  },
});

function uniqueSuffix() {
  return `${Date.now()}${Math.floor(Math.random() * 100000)}`;
}

async function createVariant(productId: string, label: string, quantity: number): Promise<string> {
  const { data, error } = await db
    .from('inventory_variants')
    .insert({ product_id: productId, label })
    .select('id')
    .single();
  expect(error).toBeNull();
  const { error: stockError } = await db.rpc('record_inventory_movement', {
    p_variant_id: data!.id,
    p_delta: quantity,
    p_reason: 'restock',
    p_note: 'тест',
    p_order_id: null,
    p_actor: null,
  });
  expect(stockError).toBeNull();
  return data!.id as string;
}

interface Box {
  slug: string;
  editionName: string;
  editionId: string;
  categoryId: string;
  productAId: string;
  productBId: string;
  productAName: string;
  /** Stock 1 */
  a1: string;
  /** Stock 5 */
  a2: string;
  /** Stock 5 */
  b1: string;
}

/** An active self-pick edition with one standard tier: 2 snacks. */
async function createBox(): Promise<Box> {
  const unique = uniqueSuffix();
  const { data: category, error: categoryError } = await db
    .from('inventory_categories')
    .insert({ name: `Тест поръчка снаксове ${unique}` })
    .select('id')
    .single();
  expect(categoryError).toBeNull();

  const productAName = `Тест продукт А ${unique}`;
  const { data: productA } = await db
    .from('inventory_products')
    .insert({ category_id: category!.id, name: productAName })
    .select('id')
    .single();
  const { data: productB } = await db
    .from('inventory_products')
    .insert({ category_id: category!.id, name: `Тест продукт Б ${unique}` })
    .select('id')
    .single();

  const box: Box = {
    slug: `test-order-${unique}`,
    editionName: `Тест кутия ${unique}`,
    editionId: '',
    categoryId: category!.id,
    productAId: productA!.id,
    productBId: productB!.id,
    productAName,
    a1: await createVariant(productA!.id, 'едно', 1),
    a2: await createVariant(productA!.id, 'много', 5),
    b1: await createVariant(productB!.id, 'обикновен', 5),
  };

  const { data: edition, error } = await db
    .from('editions')
    .insert({
      slug: box.slug,
      name: box.editionName,
      is_active: true,
      modes: ['self_pick'],
      tiers: ['standard'],
      delivery_working_days: 3,
    })
    .select('id')
    .single();
  expect(error).toBeNull();
  box.editionId = edition!.id;

  const { error: slotsError } = await db.from('edition_slots').insert({
    edition_id: box.editionId,
    tier: 'standard',
    category_id: box.categoryId,
    quantity: 2,
    sort_order: 0,
  });
  expect(slotsError).toBeNull();

  return box;
}

/** Variants cannot be deleted (they have history), so the test data is switched off instead. */
async function cleanUp(box: Box) {
  await db.from('orders').delete().eq('edition_id', box.editionId);
  await db.from('editions').delete().eq('id', box.editionId);
  await db.from('inventory_categories').update({ is_active: false }).eq('id', box.categoryId);
}

const variantIds = (box: Box) => [box.a1, box.a2, box.b1];

async function stockOf(ids: string[]): Promise<Record<string, number>> {
  const { data, error } = await db.from('inventory_variants').select('id, quantity').in('id', ids);
  expect(error).toBeNull();
  return Object.fromEntries(data!.map((v) => [v.id, v.quantity as number]));
}

async function movementsOf(ids: string[], reason?: string) {
  let query = db.from('inventory_movements').select('*').in('variant_id', ids).order('seq');
  if (reason) query = query.eq('reason', reason);
  const { data, error } = await query;
  expect(error).toBeNull();
  return data!;
}

async function ordersOf(box: Box) {
  const { data, error } = await db.from('orders').select('*').eq('edition_id', box.editionId);
  expect(error).toBeNull();
  return data!;
}

async function reserve(visitor: APIRequestContext, box: Box, variants: string[]): Promise<string> {
  const response = await visitor.post(`/api/editions/${box.slug}/reservation`, {
    data: { tier: 'standard', items: variants.map((variantId) => ({ variantId, quantity: 1 })) },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).reservationId as string;
}

async function expire(reservationId: string) {
  const { error } = await db
    .from('inventory_reservations')
    .update({ expires_at: new Date(Date.now() - 60_000).toISOString() })
    .eq('id', reservationId);
  expect(error).toBeNull();
}

function orderBody(box: Box, reservationId: string | undefined, extra: Record<string, unknown> = {}) {
  const unique = uniqueSuffix();
  return {
    firstName: 'Гергана',
    lastName: 'Гостева',
    email: `gergana.${unique}@fitflow.test`,
    phone: '0888123456',
    isGuest: true,
    deliveryMethod: 'address',
    address: {
      label: '',
      firstName: 'Гергана',
      lastName: 'Гостева',
      phone: '0888123456',
      city: 'София',
      postalCode: '1000',
      streetAddress: 'ул. Тестова 1',
      buildingEntrance: '',
      floor: '',
      apartment: '',
      deliveryNotes: '',
      isDefault: false,
    },
    boxType: 'onetime-standard',
    orderType: 'immediate-self-pick',
    editionSlug: box.slug,
    reservationId,
    ...extra,
  };
}

function placeOrder(
  visitor: APIRequestContext,
  box: Box,
  reservationId: string | undefined,
  extra: Record<string, unknown> = {},
): Promise<APIResponse> {
  return visitor.post('/api/order', { data: orderBody(box, reservationId, extra) });
}

const RESERVATION_GONE = 'Резервацията ти не е намерена. Моля, избери продуктите отново.';

test.describe('immediate orders', () => {
  test('a reservation becomes an order with item lines, stock movements and one history row', async ({ visitor }) => {
    const box = await createBox();
    try {
      const guest = await visitor();
      const reservationId = await reserve(guest, box, [box.a2, box.b1]);

      const response = await placeOrder(guest, box, reservationId, { comment: 'Без ядки, моля' });
      expect(response.status(), await response.text()).toBe(201);
      const body = await response.json();
      expect(body.orderNumber).toMatch(/^FF-/);
      const { deliverBy, shipBy } = computeImmediateDeliveryDates(todaySofia(), 3);
      expect(body.deliverByDate).toBe(deliverBy);

      const [order] = await ordersOf(box);
      expect(order).toMatchObject({
        id: body.orderId,
        order_type: 'immediate-self-pick',
        delivery_cycle_id: null,
        edition_id: box.editionId,
        additional_notes: 'Без ядки, моля',
        ship_by_date: shipBy,
        deliver_by_date: deliverBy,
        status: 'pending',
        wants_personalization: false,
        box_type: 'onetime-standard',
        user_id: null,
      });
      expect(order.sports).toBeNull();

      const { data: boxType } = await db.from('box_types').select('price_eur').eq('id', 'onetime-standard').single();
      expect(Number(order.final_price_eur)).toBe(Number(boxType!.price_eur));

      const { data: reservation } = await db.from('inventory_reservations').select('*').eq('id', reservationId).single();
      expect(reservation).toMatchObject({ status: 'consumed', order_id: order.id });
      expect(order.edition_slots).toEqual(reservation!.edition_slots);
      expect(order.edition_product_ids).toEqual(reservation!.edition_product_ids);

      const { data: items } = await db.from('order_items').select('*').eq('order_id', order.id);
      expect(items!.map((i) => i.variant_id).sort()).toEqual([box.a2, box.b1].sort());
      for (const item of items!) {
        expect(item).toMatchObject({ quantity: 1, source: 'customer', restocked_at: null, category_name: expect.stringContaining('Тест поръчка снаксове') });
      }
      expect(items!.find((i) => i.variant_id === box.a2)).toMatchObject({ product_name: box.productAName, variant_label: 'много' });

      expect(await stockOf(variantIds(box))).toEqual({ [box.a1]: 1, [box.a2]: 4, [box.b1]: 4 });
      const orderMovements = (await movementsOf(variantIds(box), 'order')).filter((m) => m.order_id === order.id);
      expect(orderMovements.map((m) => [m.variant_id, m.delta]).sort()).toEqual(
        [[box.a2, -1], [box.b1, -1]].sort(),
      );

      const { data: history } = await db.from('order_status_history').select('*').eq('order_id', order.id);
      expect(history).toHaveLength(1);
      expect(history![0]).toMatchObject({ from_status: null, to_status: 'pending' });

      // The reservation is used up: the same cookie cannot order again
      const again = await placeOrder(guest, box, reservationId);
      expect(again.status()).toBe(409);
      expect((await again.json()).error).toBe(RESERVATION_GONE);
      expect(await ordersOf(box)).toHaveLength(1);
    } finally {
      await cleanUp(box);
    }
  });

  test('a promo code lowers the price by its percentage and counts as used', async ({ visitor }) => {
    const box = await createBox();
    try {
      const guest = await visitor();
      const { data: before } = await db.from('promo_codes').select('current_uses').eq('code', promo.code).single();

      const reservationId = await reserve(guest, box, [box.a2, box.b1]);
      const response = await placeOrder(guest, box, reservationId, { promoCode: promo.code });
      expect(response.status(), await response.text()).toBe(201);

      const [order] = await ordersOf(box);
      expect(order.promo_code).toBe(promo.code);
      expect(Number(order.discount_percent)).toBe(promo.discountPercent);
      expect(Number(order.final_price_eur)).toBeCloseTo(Number(order.original_price_eur) * 0.9, 2);

      // Other tests use the same code at the same time, so only "at least one more" is certain
      const { data: after } = await db.from('promo_codes').select('current_uses').eq('code', promo.code).single();
      expect(after!.current_uses).toBeGreaterThanOrEqual(before!.current_uses + 1);
    } finally {
      await cleanUp(box);
    }
  });

  test('an item taken by someone else after the hold ran out refuses the order and writes nothing', async ({ visitor }) => {
    const box = await createBox();
    try {
      const sessionA = await visitor();
      const sessionB = await visitor();

      // A holds the last unit of a1, then the hold runs out and B takes it
      const reservationA = await reserve(sessionA, box, [box.a1, box.b1]);
      await expire(reservationA);
      const reservationB = await reserve(sessionB, box, [box.a1, box.b1]);
      const orderB = await placeOrder(sessionB, box, reservationB);
      expect(orderB.status(), await orderB.text()).toBe(201);
      const stockAfterB = await stockOf(variantIds(box));
      expect(stockAfterB[box.a1]).toBe(0);

      const movementsBefore = (await movementsOf(variantIds(box))).length;
      const orderA = await placeOrder(sessionA, box, reservationA);
      expect(orderA.status()).toBe(409);
      const body = await orderA.json();
      expect(body.error).toContain(box.productAName);
      expect(body.error).toContain('едно');
      expect(body.soldOut).toEqual([
        { variantId: box.a1, productName: box.productAName, variantLabel: 'едно', size: null },
      ]);

      // Nothing for A: one order (B's), its two lines, unchanged stock and ledger, A's hold still active
      expect(await ordersOf(box)).toHaveLength(1);
      const { count } = await db.from('order_items').select('id', { count: 'exact', head: true }).eq('order_id', (await ordersOf(box))[0].id);
      expect(count).toBe(2);
      expect(await stockOf(variantIds(box))).toEqual(stockAfterB);
      expect((await movementsOf(variantIds(box))).length).toBe(movementsBefore);
      const { data: held } = await db.from('inventory_reservations').select('status').eq('id', reservationA).single();
      expect(held!.status).toBe('active');
    } finally {
      await cleanUp(box);
    }
  });

  test('an expired hold whose items are still free still becomes an order', async ({ visitor }) => {
    const box = await createBox();
    try {
      const guest = await visitor();
      const reservationId = await reserve(guest, box, [box.a2, box.b1]);
      await expire(reservationId);

      const response = await placeOrder(guest, box, reservationId);
      expect(response.status(), await response.text()).toBe(201);
      expect(await stockOf(variantIds(box))).toEqual({ [box.a1]: 1, [box.a2]: 4, [box.b1]: 4 });
    } finally {
      await cleanUp(box);
    }
  });

  test('requests that cannot be an immediate order are refused before anything is written', async ({ visitor }) => {
    const box = await createBox();
    const withReservation = async (extra: Record<string, unknown> = {}) => {
      const guest = await visitor();
      const reservationId = await reserve(guest, box, [box.a2, box.b1]);
      const response = await placeOrder(guest, box, reservationId, extra);
      const { data: held } = await db
        .from('inventory_reservations')
        .select('status')
        .eq('id', reservationId)
        .single();
      expect(held?.status).toBe('active');
      expect((await guest.delete(`/api/editions/${box.slug}/reservation`)).status()).toBe(204);
      return response;
    };
    try {
      const cycle = await withReservation({ deliveryCycleId: crypto.randomUUID() });
      expect(cycle.status()).toBe(400);
      expect((await cycle.json()).error).toBe('Невалиден тип поръчка.');

      // An edition that does not offer "Остави избора на нас" cannot be ordered that way
      const staffPick = await withReservation({ orderType: 'immediate-staff-pick' });
      expect(staffPick.status()).toBe(400);
      expect((await staffPick.json()).error).toBe('Тази кутия в момента не е достъпна.');

      // A conversion token would override the box type and the price: refused before it is looked up
      const conversion = await withReservation({ conversionToken: crypto.randomUUID() });
      expect(conversion.status()).toBe(400);
      expect((await conversion.json()).error).toBe('Невалиден тип поръчка.');

      const guest = await visitor();
      const noReservation = await placeOrder(guest, box, undefined);
      expect(noReservation.status()).toBe(409);
      expect((await noReservation.json()).error).toBe(RESERVATION_GONE);

      const unknownEdition = await withReservation({ editionSlug: 'няма-такава' });
      expect(unknownEdition.status()).toBe(400);
      expect((await unknownEdition.json()).error).toBe('Тази кутия не е намерена.');

      const premium = await withReservation({ boxType: 'onetime-premium' });
      expect(premium.status()).toBe(400);
      expect((await premium.json()).error).toBe('Невалиден тип кутия.');

      const longComment = await withReservation({ comment: 'а'.repeat(2001) });
      expect(longComment.status()).toBe(400);

      // A visitor with no cookie has no reservation to turn into an order
      const holder = await visitor();
      const heldReservationId = await reserve(holder, box, [box.a2, box.b1]);
      const stranger = await visitor();
      const strangerOrder = await placeOrder(stranger, box, heldReservationId);
      expect(strangerOrder.status()).toBe(409);
      expect((await strangerOrder.json()).error).toBe(RESERVATION_GONE);
      const { data: held } = await db
        .from('inventory_reservations')
        .select('status')
        .eq('id', heldReservationId)
        .single();
      expect(held?.status).toBe('active');
      expect((await holder.delete(`/api/editions/${box.slug}/reservation`)).status()).toBe(204);

      expect(await ordersOf(box)).toHaveLength(0);
      expect(await stockOf(variantIds(box))).toEqual({ [box.a1]: 1, [box.a2]: 5, [box.b1]: 5 });
    } finally {
      await cleanUp(box);
    }
  });

  test('only the reservation the visitor holds now can be ordered', async ({ visitor }) => {
    const box = await createBox();
    try {
      const guest = await visitor();
      const first = await reserve(guest, box, [box.a2, box.b1]);
      const second = await reserve(guest, box, [box.a1, box.b1]);

      const stale = await placeOrder(guest, box, first);
      expect(stale.status()).toBe(409);
      expect((await stale.json()).error).toBe(RESERVATION_GONE);
      expect(await ordersOf(box)).toHaveLength(0);

      const current = await placeOrder(guest, box, second);
      expect(current.status(), await current.text()).toBe(201);
      const [order] = await ordersOf(box);
      const { data: items } = await db.from('order_items').select('variant_id').eq('order_id', order.id);
      expect(items!.map((i) => i.variant_id).sort()).toEqual([box.a1, box.b1].sort());
    } finally {
      await cleanUp(box);
    }
  });

  test('the order keeps the box as it was when reserved, not as the edition is now', async ({ visitor }) => {
    const box = await createBox();
    try {
      const { error: limitError } = await db.from('edition_products').insert([
        { edition_id: box.editionId, product_id: box.productAId },
        { edition_id: box.editionId, product_id: box.productBId },
      ]);
      expect(limitError).toBeNull();

      const guest = await visitor();
      const reservationId = await reserve(guest, box, [box.a2, box.b1]);
      const { data: reservation } = await db.from('inventory_reservations').select('*').eq('id', reservationId).single();
      expect(reservation!.edition_product_ids).toHaveLength(2);

      // Staff change the edition while the customer is on the checkout page
      await db.from('edition_slots').update({ quantity: 3 }).eq('edition_id', box.editionId);
      await db.from('edition_products').delete().eq('edition_id', box.editionId).eq('product_id', box.productBId);

      const response = await placeOrder(guest, box, reservationId);
      expect(response.status(), await response.text()).toBe(201);

      const [order] = await ordersOf(box);
      expect(order.edition_slots).toEqual(reservation!.edition_slots);
      expect(order.edition_slots[0].quantity).toBe(2);
      expect([...order.edition_product_ids].sort()).toEqual([...reservation!.edition_product_ids].sort());
    } finally {
      await cleanUp(box);
    }
  });

  test('a customer who holds a reservation can still order after the edition is switched off', async ({ visitor }) => {
    const box = await createBox();
    try {
      const guest = await visitor();
      const reservationId = await reserve(guest, box, [box.a2, box.b1]);
      await db.from('editions').update({ is_active: false }).eq('id', box.editionId);

      const response = await placeOrder(guest, box, reservationId);
      expect(response.status(), await response.text()).toBe(201);
    } finally {
      await cleanUp(box);
    }
  });

  test('an item switched off while the customer was checking out refuses the order', async ({ visitor }) => {
    const box = await createBox();
    try {
      const guest = await visitor();
      const reservationId = await reserve(guest, box, [box.a2, box.b1]);
      await db.from('inventory_variants').update({ is_active: false }).eq('id', box.b1);

      const response = await placeOrder(guest, box, reservationId);
      expect(response.status()).toBe(409);
      expect((await response.json()).soldOut.map((s: { variantId: string }) => s.variantId)).toEqual([box.b1]);
      expect(await ordersOf(box)).toHaveLength(0);
      expect(await stockOf(variantIds(box))).toEqual({ [box.a1]: 1, [box.a2]: 5, [box.b1]: 5 });
    } finally {
      await cleanUp(box);
    }
  });

  test('cancelling gives the stock back once, and a cancelled order never changes status again', async ({ page, visitor }) => {
    const box = await createBox();
    try {
      const guest = await visitor();
      const placed = await placeOrder(guest, box, await reserve(guest, box, [box.a2, box.b1]));
      expect(placed.status(), await placed.text()).toBe(201);
      const { orderId } = await placed.json();
      expect(await stockOf(variantIds(box))).toEqual({ [box.a1]: 1, [box.a2]: 4, [box.b1]: 4 });

      await login(page, staff.email);
      const cancel = await page.request.patch(`/api/admin/order/${orderId}/status`, { data: { status: 'cancelled' } });
      expect(cancel.status(), await cancel.text()).toBe(200);

      expect(await stockOf(variantIds(box))).toEqual({ [box.a1]: 1, [box.a2]: 5, [box.b1]: 5 });
      const restocks = await movementsOf(variantIds(box), 'cancellation');
      expect(restocks.map((m) => [m.variant_id, m.delta, m.order_id]).sort()).toEqual(
        [[box.a2, 1, orderId], [box.b1, 1, orderId]].sort(),
      );
      const { data: items } = await db.from('order_items').select('restocked_at').eq('order_id', orderId);
      expect(items!.every((i) => i.restocked_at !== null)).toBe(true);

      // The status API answers 409 for a cancelled immediate order
      const reopen = await page.request.patch(`/api/admin/order/${orderId}/status`, { data: { status: 'pending' } });
      expect(reopen.status()).toBe(409);
      expect((await reopen.json()).error).toBe('Отказана поръчка не може да бъде променяна.');
      const bulk = await page.request.patch('/api/admin/order/bulk-status', {
        data: { orderIds: [orderId], status: 'confirmed' },
      });
      expect((await bulk.json()).results[0]).toMatchObject({
        success: false,
        error: 'Отказана поръчка не може да бъде променяна.',
        status: 409,
      });

      // The database refuses it too, for a stale update that skipped the check above
      const direct = await db.from('orders').update({ status: 'pending' }).eq('id', orderId);
      expect(direct.error?.message).toContain('ORDER_CANCELLED');
      const { data: still } = await db.from('orders').select('status').eq('id', orderId).single();
      expect(still!.status).toBe('cancelled');

      // Writing "cancelled" again changes nothing and never restocks a second time
      const same = await db.from('orders').update({ status: 'cancelled' }).eq('id', orderId);
      expect(same.error).toBeNull();
      expect(await movementsOf(variantIds(box), 'cancellation')).toHaveLength(2);
      expect(await stockOf(variantIds(box))).toEqual({ [box.a1]: 1, [box.a2]: 5, [box.b1]: 5 });
    } finally {
      await cleanUp(box);
    }
  });

  test('a refund after delivery does not restock', async ({ visitor }) => {
    const box = await createBox();
    try {
      const guest = await visitor();
      const placed = await placeOrder(guest, box, await reserve(guest, box, [box.a2, box.b1]));
      expect(placed.status(), await placed.text()).toBe(201);
      const { orderId } = await placed.json();

      for (const status of ['confirmed', 'processing', 'shipped', 'delivered', 'refunded']) {
        expect((await db.from('orders').update({ status }).eq('id', orderId)).error, status).toBeNull();
      }

      expect(await movementsOf(variantIds(box), 'cancellation')).toHaveLength(0);
      expect(await stockOf(variantIds(box))).toEqual({ [box.a1]: 1, [box.a2]: 4, [box.b1]: 4 });
    } finally {
      await cleanUp(box);
    }
  });

  test('an order that already shipped cannot be cancelled, so shipped items never return to stock', async ({ visitor }) => {
    const box = await createBox();
    try {
      const guest = await visitor();
      const placed = await placeOrder(guest, box, await reserve(guest, box, [box.a2, box.b1]));
      expect(placed.status(), await placed.text()).toBe(201);
      const { orderId } = await placed.json();
      const afterOrder = { [box.a1]: 1, [box.a2]: 4, [box.b1]: 4 };

      const setStatus = (status: string) => db.from('orders').update({ status }).eq('id', orderId);
      expect((await setStatus('confirmed')).error).toBeNull();
      expect((await setStatus('processing')).error).toBeNull();
      expect((await setStatus('shipped')).error).toBeNull();

      // A stale cancellation that lands after the order shipped is refused by the database
      for (const state of ['shipped', 'delivered', 'refunded']) {
        if (state !== 'shipped') expect((await setStatus(state)).error).toBeNull();
        const late = await setStatus('cancelled');
        expect(late.error?.message, state).toContain('ORDER_NOT_CANCELLABLE');
        const { data: row } = await db.from('orders').select('status').eq('id', orderId).single();
        expect(row!.status).toBe(state);
      }

      expect(await movementsOf(variantIds(box), 'cancellation')).toHaveLength(0);
      expect(await stockOf(variantIds(box))).toEqual(afterOrder);
    } finally {
      await cleanUp(box);
    }
  });

  test('an order can be cancelled from confirmed or processing and then restocks once', async ({ visitor }) => {
    const box = await createBox();
    try {
      const guest = await visitor();
      const placed = await placeOrder(guest, box, await reserve(guest, box, [box.a2, box.b1]));
      expect(placed.status(), await placed.text()).toBe(201);
      const { orderId } = await placed.json();

      expect((await db.from('orders').update({ status: 'confirmed' }).eq('id', orderId)).error).toBeNull();
      expect((await db.from('orders').update({ status: 'processing' }).eq('id', orderId)).error).toBeNull();
      expect((await db.from('orders').update({ status: 'cancelled' }).eq('id', orderId)).error).toBeNull();

      expect(await movementsOf(variantIds(box), 'cancellation')).toHaveLength(2);
      expect(await stockOf(variantIds(box))).toEqual({ [box.a1]: 1, [box.a2]: 5, [box.b1]: 5 });
    } finally {
      await cleanUp(box);
    }
  });

  test('item lines are read-only for the backend; the database functions still write them', async ({ visitor }) => {
    const box = await createBox();
    try {
      const guest = await visitor();
      const placed = await placeOrder(guest, box, await reserve(guest, box, [box.a2, box.b1]));
      expect(placed.status(), await placed.text()).toBe(201);
      const { orderId } = await placed.json();

      const read = await db.from('order_items').select('id').eq('order_id', orderId);
      expect(read.error).toBeNull();
      expect(read.data).toHaveLength(2);

      const update = await db.from('order_items').update({ restocked_at: new Date().toISOString() }).eq('order_id', orderId);
      expect(update.error).not.toBeNull();
      const insert = await db.from('order_items').insert({
        order_id: orderId, category_name: 'x', product_name: 'y', quantity: 1, source: 'staff',
      } as never);
      expect(insert.error).not.toBeNull();
      const remove = await db.from('order_items').delete().eq('order_id', orderId);
      expect(remove.error).not.toBeNull();
      const { data: untouched } = await db.from('order_items').select('restocked_at').eq('order_id', orderId);
      expect(untouched).toHaveLength(2);
      expect(untouched!.every((i) => i.restocked_at === null)).toBe(true);

      // The restock trigger runs as the function owner, so cancelling still marks the lines
      expect((await db.from('orders').update({ status: 'cancelled' }).eq('id', orderId)).error).toBeNull();
      const { data: restocked } = await db.from('order_items').select('restocked_at').eq('order_id', orderId);
      expect(restocked!.every((i) => i.restocked_at !== null)).toBe(true);
    } finally {
      await cleanUp(box);
    }
  });

  test('a refused checkout does not touch the address book; a placed one saves and links the address', async ({ page, playwright, baseURL }) => {
    const box = await createBox();
    const email = `adres.${uniqueSuffix()}@fitflow.test`;
    const { data: created, error: createError } = await db.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
    });
    expect(createError).toBeNull();
    const userId = created.user!.id;
    const street = `ул. Адресна ${uniqueSuffix()}`;
    let customerSession: APIRequestContext | undefined;
    try {
      await login(page, email);
      customerSession = await playwright.request.newContext({
        baseURL,
        storageState: await page.context().storageState(),
        extraHTTPHeaders: { 'x-forwarded-for': '10.77.8.9', origin: new URL(baseURL!).origin },
      });
      const asCustomer = {
        isGuest: false,
        email,
        address: {
          label: '', firstName: 'Гергана', lastName: 'Гостева', phone: '0888123456', city: 'София',
          postalCode: '1000', streetAddress: street, buildingEntrance: '', floor: '', apartment: '',
          deliveryNotes: '', isDefault: true,
        },
      };
      const addressesOf = async () => {
        const { data, error } = await db.from('addresses').select('id, street_address').eq('user_id', userId);
        expect(error).toBeNull();
        return data!;
      };

      const first = await reserve(customerSession, box, [box.a2, box.b1]);
      const second = await reserve(customerSession, box, [box.a1, box.b1]);

      // The first reservation was replaced: the order is refused, and no address is saved
      const stale = await placeOrder(customerSession, box, first, asCustomer);
      expect(stale.status()).toBe(409);
      expect(await addressesOf()).toHaveLength(0);

      const placed = await placeOrder(customerSession, box, second, asCustomer);
      expect(placed.status(), await placed.text()).toBe(201);
      const [saved] = await addressesOf();
      expect(saved.street_address).toBe(street);
      const [order] = await ordersOf(box);
      expect(order).toMatchObject({ user_id: userId, address_id: saved.id });
      expect(order.shipping_address.street_address).toBe(street);
    } finally {
      await customerSession?.dispose();
      await cleanUp(box);
      await db.auth.admin.deleteUser(userId);
    }
  });

  test('an immediate order can only move forward, so a stale update cannot reopen a shipped order for cancellation', async ({ visitor }) => {
    const box = await createBox();
    try {
      const guest = await visitor();
      const placed = await placeOrder(guest, box, await reserve(guest, box, [box.a2, box.b1]));
      expect(placed.status(), await placed.text()).toBe(201);
      const { orderId } = await placed.json();
      const setStatus = (status: string) => db.from('orders').update({ status }).eq('id', orderId);
      const statusNow = async () => (await db.from('orders').select('status').eq('id', orderId).single()).data!.status;

      // Steps that skip ahead are refused, and so is every step back
      expect((await setStatus('shipped')).error?.message).toContain('INVALID_TRANSITION');
      expect((await setStatus('delivered')).error?.message).toContain('INVALID_TRANSITION');
      expect((await setStatus('confirmed')).error).toBeNull();
      expect((await setStatus('confirmed')).error).toBeNull(); // same status: nothing to guard
      expect((await setStatus('pending')).error?.message).toContain('INVALID_TRANSITION');
      expect((await setStatus('processing')).error).toBeNull();
      expect((await setStatus('shipped')).error).toBeNull();

      // A delayed "confirmed -> processing" that resumes after the order shipped is refused...
      expect((await setStatus('processing')).error?.message).toContain('INVALID_TRANSITION');
      expect((await setStatus('confirmed')).error?.message).toContain('INVALID_TRANSITION');
      expect(await statusNow()).toBe('shipped');

      // ...so the order never reaches a state from which cancelling would restock shipped items
      expect((await setStatus('cancelled')).error?.message).toContain('ORDER_NOT_CANCELLABLE');
      expect(await statusNow()).toBe('shipped');
      expect(await movementsOf(variantIds(box), 'cancellation')).toHaveLength(0);
      expect(await stockOf(variantIds(box))).toEqual({ [box.a1]: 1, [box.a2]: 4, [box.b1]: 4 });

      expect((await setStatus('delivered')).error).toBeNull();
      expect((await setStatus('shipped')).error?.message).toContain('INVALID_TRANSITION');
      expect((await setStatus('refunded')).error).toBeNull();
      expect((await setStatus('delivered')).error?.message).toContain('INVALID_TRANSITION');
      expect(await statusNow()).toBe('refunded');
    } finally {
      await cleanUp(box);
    }
  });

  test('two delivery confirmations of the same immediate order both succeed', async ({ page, playwright, baseURL }) => {
    const box = await createBox();
    const email = `dostavka.${uniqueSuffix()}@fitflow.test`;
    const { data: created, error: createError } = await db.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
    });
    expect(createError).toBeNull();
    const userId = created.user!.id;
    let customerSession: APIRequestContext | undefined;
    try {
      await login(page, email);
      customerSession = await playwright.request.newContext({
        baseURL,
        storageState: await page.context().storageState(),
        extraHTTPHeaders: { 'x-forwarded-for': '10.77.8.10', origin: new URL(baseURL!).origin },
      });
      const placed = await placeOrder(customerSession, box, await reserve(customerSession, box, [box.a2, box.b1]), {
        isGuest: false,
        email,
      });
      expect(placed.status(), await placed.text()).toBe(201);
      const { orderId } = await placed.json();
      for (const status of ['confirmed', 'processing', 'shipped']) {
        expect((await db.from('orders').update({ status }).eq('id', orderId)).error, status).toBeNull();
      }

      const [first, second] = await Promise.all([
        customerSession.patch(`/api/order/${orderId}/confirm-delivery`),
        customerSession.patch(`/api/order/${orderId}/confirm-delivery`),
      ]);
      expect([first.status(), second.status()]).toEqual([200, 200]);
      const { data: row } = await db.from('orders').select('status').eq('id', orderId).single();
      expect(row!.status).toBe('delivered');
      const { data: history } = await db.from('order_status_history').select('to_status').eq('order_id', orderId).eq('to_status', 'delivered');
      expect(history).toHaveLength(1);
    } finally {
      await customerSession?.dispose();
      await cleanUp(box);
      await db.auth.admin.deleteUser(userId);
    }
  });

  test('two visitors ordering the last unit at the same moment: exactly one order', async ({ visitor }) => {
    const box = await createBox();
    try {
      const sessionA = await visitor();
      const sessionB = await visitor();
      const reservationA = await reserve(sessionA, box, [box.a1, box.b1]);
      await expire(reservationA);
      const reservationB = await reserve(sessionB, box, [box.a1, box.b1]);
      await expire(reservationB);

      const [a, b] = await Promise.all([
        placeOrder(sessionA, box, reservationA),
        placeOrder(sessionB, box, reservationB),
      ]);
      expect([a.status(), b.status()].sort()).toEqual([201, 409]);
      expect(await ordersOf(box)).toHaveLength(1);
      const stock = await stockOf(variantIds(box));
      expect(stock[box.a1]).toBe(0);
      expect(stock[box.b1]).toBe(4);
    } finally {
      await cleanUp(box);
    }
  });
});

test.describe('immediate order confirmation email', () => {
  const emailBase = {
    firstName: 'Гергана',
    lastName: 'Гостева',
    email: 'gergana@fitflow.test',
    boxType: 'onetime-standard',
    boxTypeDisplay: 'Еднократна - Стандартна',
    wantsPersonalization: false,
    orderId: 'FF-011226-ABCDEF',
    hasPromoCode: false,
    originalPriceEur: 29.9,
    finalPriceEur: 29.9,
    deliveryMethod: 'address' as const,
    deliveryFeeEur: 7,
  };

  test('names the box, the delivery promise and the items, and has no cycle or personalization line', () => {
    const html = generateConfirmationEmail({
      ...emailBase,
      isImmediate: true,
      editionName: 'Коледна кутия',
      deliveryPromise: 'до 3 работни дни',
      deliverByDate: '2026-12-04',
      comment: 'Без <ядки>, моля',
      boxItems: [
        { categoryName: 'Снаксове', productName: 'Протеинов бар', variantLabel: 'Шоколад', size: null, quantity: 2 },
        { categoryName: 'Облекло', productName: 'Горнище', variantLabel: '', size: 'M', quantity: 1 },
      ],
    });

    expect(html).toContain('Коледна кутия – Еднократна - Стандартна');
    expect(html).toContain('<strong>Доставка:</strong> до 3 работни дни (до 4 декември 2026 г.)');
    expect(html).toContain('🎁 Съдържание на кутията');
    expect(html).toContain('Протеинов бар – Шоколад ×2');
    expect(html).toContain('Горнище (M)');
    expect(html).not.toContain('Горнище (M) ×1');
    expect(html).toContain('<strong>Коментар:</strong> Без &lt;ядки&gt;, моля');
    expect(html).not.toContain('Цикъл:');
    expect(html).not.toContain('Персонализация');
    expect(html).not.toContain('Дата на доставка');
  });

  test('a staff-pick order says staff will choose the items', () => {
    const html = generateConfirmationEmail({
      ...emailBase,
      isImmediate: true,
      staffPicks: true,
      editionName: 'Коледна кутия',
      deliveryPromise: 'до 3 работни дни',
      deliverByDate: '2026-12-04',
    });
    expect(html).toContain('Ще подберем продуктите специално за теб.');
  });

  test('shows the customer messages of the box once, escaped, with line breaks kept', () => {
    const base = {
      ...emailBase,
      isImmediate: true,
      editionName: 'Коледна кутия',
      deliveryPromise: 'до 3 работни дни',
      deliverByDate: '2026-12-04',
    };
    const text = 'Възможна замяна на размер до 05.01.2027.';
    const html = generateConfirmationEmail({ ...base, editionMessages: [text, '<b>x</b>\nред 2'] });
    expect(html.split(text)).toHaveLength(2);
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;<br>ред 2');
    expect(html).not.toContain('<b>x</b>');

    expect(generateConfirmationEmail({ ...base, editionMessages: [] })).toBe(generateConfirmationEmail(base));
  });

  test('a normal one-time order email keeps the cycle line without a personalization status', () => {
    const html = generateConfirmationEmail({ ...emailBase, deliveryCycleName: 'Януарски цикъл' });
    expect(html).toContain('<strong>Цикъл:</strong> Януарски цикъл');
    expect(html).not.toContain('Персонализация');
    expect(html).not.toContain('Съдържание на кутията');
    expect(html).not.toContain('Коментар:');
  });
});

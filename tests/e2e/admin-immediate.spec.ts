import type { APIRequestContext, Page } from '@playwright/test';
import { test as base, expect } from './fixtures';
import { confirmOrder, fillOneTimeOrder, login, testDb } from './helpers';
import { PASSWORD, staff } from './test-data';
import { todaySofia } from '../../lib/utils/sofia-time';

/**
 * Staff side of the immediate orders (special boxes): the orders list with its
 * "Специални кутии (без цикъл)" filter, the pick list in the expanded row, and the
 * dispatch queue without a cycle.
 *
 * Every test places its own immediate order through the reservation and order API
 * (a visitor with their own cookie jar and IP) in its own edition, category and
 * products, then looks for that order by number: other tests create immediate
 * orders at the same time, so the lists are never expected to hold only ours.
 * Speedy is blocked in the tests and no waybill is created; the bulk request is
 * intercepted in the browser.
 */

const db = testDb();

const IMMEDIATE_OPTION = 'Специални кутии (без цикъл)';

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
  categoryName: string;
  products: { name: string; variantLabel: string; variantId: string }[];
}

/** An active self-pick edition with one standard tier of 2 items from its own category. */
async function createBox(): Promise<Box> {
  const unique = uniqueSuffix();
  const categoryName = `Тест склад категория ${unique}`;
  const { data: category, error: categoryError } = await db
    .from('inventory_categories')
    .insert({ name: categoryName })
    .select('id')
    .single();
  expect(categoryError).toBeNull();

  const products: Box['products'] = [];
  for (const letter of ['А', 'Б']) {
    const name = `Тест склад продукт ${letter} ${unique}`;
    const { data: product } = await db
      .from('inventory_products')
      .insert({ category_id: category!.id, name })
      .select('id')
      .single();
    const variantLabel = `вариант ${letter}`;
    products.push({ name, variantLabel, variantId: await createVariant(product!.id, variantLabel, 5) });
  }

  const box: Box = {
    slug: `test-admin-${unique}`,
    editionName: `Тест админ кутия ${unique}`,
    editionId: '',
    categoryId: category!.id,
    categoryName,
    products,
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

/** Places an immediate "Избери сам" order for both items of the box, as a guest. */
async function placeImmediateOrder(
  visitor: APIRequestContext,
  box: Box,
  comment?: string,
): Promise<{ orderId: string; orderNumber: string }> {
  const reservation = await visitor.post(`/api/editions/${box.slug}/reservation`, {
    data: {
      tier: 'standard',
      items: box.products.map((p) => ({ variantId: p.variantId, quantity: 1 })),
    },
  });
  expect(reservation.status(), await reservation.text()).toBe(201);
  const { reservationId } = await reservation.json();

  const unique = uniqueSuffix();
  const response = await visitor.post('/api/order', {
    data: {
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
      ...(comment ? { comment } : {}),
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  const body = await response.json();
  return { orderId: body.orderId as string, orderNumber: body.orderNumber as string };
}

function formatYmd(ymd: string): string {
  const [y, m, d] = ymd.split('-');
  return `${d}.${m}.${y}`;
}

function addDays(ymd: string, days: number): string {
  const date = new Date(`${ymd}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function setShipBy(orderId: string, ymd: string) {
  const { error } = await db.from('orders').update({ ship_by_date: ymd }).eq('id', orderId);
  expect(error).toBeNull();
}

/** A made-up cycle order for the dispatch table (it exists only in the browser, answered by a route). */
function fakeCycleOrder() {
  const fakeId = '00000000-0000-4000-8000-000000000abc';
  const fakeNumber = `FF-ЦИКЪЛ-${uniqueSuffix()}`;
  const fakeOrder = {
    id: fakeId,
    order_number: fakeNumber,
    user_id: fakeId,
    customer_first_name: 'Цикъл',
    customer_last_name: 'Поръчка',
    delivery_method: 'address',
    shipping_address: { city: 'София' },
    speedy_waybill_id: null,
    speedy_parcel_ids: null,
    speedy_status: null,
    delivery_fee_eur: 5,
    delivery_fee_actual_eur: null,
    speedy_sender_mode: null,
    speedy_pickup_request_id: null,
    speedy_pickup_requested_at: null,
    speedy_pickup_requests: null,
  };
  return { fakeId, fakeNumber, fakeOrder };
}

async function showOrder(page: Page, query: string, orderNumber: string) {
  await page.goto(`/admin/orders?${query}&search=${encodeURIComponent(orderNumber)}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Поръчки' })).toBeVisible();
}

test.describe('special boxes in the admin panel', () => {
  test('the orders list shows special boxes with their pick list, and keeps its default filter', async ({ page, visitor }) => {
    const box = await createBox();
    try {
      const { orderId, orderNumber } = await placeImmediateOrder(
        await visitor(),
        box,
        'Алергия към ядки, моля внимавайте',
      );
      const { data: order } = await db.from('orders').select('ship_by_date, deliver_by_date').eq('id', orderId).single();

      await login(page, staff.email);

      // The default filter is the current cycle: the special box is not there
      await showOrder(page, 'x=1', orderNumber);
      await expect(page.getByText('Няма намерени поръчки.')).toBeVisible();
      await expect(page.getByText(orderNumber)).toHaveCount(0);

      // "All cycles" and the special boxes filter show it
      await showOrder(page, 'cycleId=all', orderNumber);
      await expect(page.getByText(orderNumber).first()).toBeVisible();

      await showOrder(page, 'cycleId=immediate', orderNumber);
      const filter = page.locator('select[name="cycleId"]');
      await expect(filter).toHaveValue('immediate');
      await expect(filter.locator('option', { hasText: IMMEDIATE_OPTION })).toHaveCount(1);
      const row = page.getByRole('row').filter({ hasText: orderNumber });
      await expect(row).toHaveCount(1);
      await expect(row.getByText('Специална – по избор')).toBeVisible();

      // The pick list in the expanded row
      await row.getByRole('button', { name: /Детайли/ }).click();
      const pickList = page.getByRole('region', { name: 'Съдържание на кутията' });
      await expect(pickList.getByText('Специална кутия:')).toBeVisible();
      await expect(pickList.getByText(box.editionName)).toBeVisible();
      await expect(pickList.getByText('Изпрати до:')).toBeVisible();
      await expect(pickList.getByText(formatYmd(order!.ship_by_date))).toBeVisible();
      await expect(pickList.getByText('Доставка до:')).toBeVisible();
      await expect(pickList.getByText(formatYmd(order!.deliver_by_date))).toBeVisible();
      await expect(pickList.getByText('Коментар на клиента:')).toBeVisible();
      await expect(pickList.getByText('Алергия към ядки, моля внимавайте')).toBeVisible();
      await expect(pickList.getByRole('columnheader')).toHaveText(['Категория', 'Продукт', 'Вариант', 'Размер', 'Брой']);
      const itemRows = pickList.locator('tbody tr');
      await expect(itemRows).toHaveCount(2);
      for (const product of box.products) {
        const itemRow = itemRows.filter({ hasText: product.name });
        await expect(itemRow).toHaveCount(1);
        await expect(itemRow.locator('td')).toHaveText([box.categoryName, product.name, product.variantLabel, '—', '1']);
      }
      await expect(pickList.getByText('Продуктите още не са подбрани.')).toHaveCount(0);

      // "Печат" opens a window with only the pick list
      const popupPromise = page.waitForEvent('popup');
      await pickList.getByRole('button', { name: 'Печат' }).click();
      const popup = await popupPromise;
      await popup.waitForLoadState();
      await expect(popup.locator('body')).toContainText('Съдържание на кутията');
      await expect(popup.locator('body')).toContainText(orderNumber);
      await expect(popup.locator('body')).toContainText(box.editionName);
      await expect(popup.locator('body')).toContainText('Алергия към ядки, моля внимавайте');
      await expect(popup.locator('tbody tr')).toHaveCount(2);
      await expect(popup.locator('body')).not.toContainText('Персонализация');
      await expect(popup.locator('body')).not.toContainText('История на статуса');
      await popup.close();
    } finally {
      await cleanUp(box);
    }
  });

  test('a normal one-time order has no pick list and no special box badge', async ({ page }) => {
    const email = `admin.obichaina.${Date.now()}@fitflow.test`;
    await fillOneTimeOrder(page, { guestEmail: email });
    const orderNumber = await confirmOrder(page);

    await login(page, staff.email);
    await showOrder(page, 'cycleId=all', orderNumber);
    const row = page.getByRole('row').filter({ hasText: orderNumber });
    await expect(row).toHaveCount(1);
    await row.getByRole('button', { name: /Детайли/ }).click();
    await expect(page.getByRole('heading', { name: 'Персонализация' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Съдържание на кутията' })).toHaveCount(0);
    await expect(row.getByText('Специална – по избор')).toHaveCount(0);
    await expect(row.getByText('Специална – от нас')).toHaveCount(0);
  });

  test('the dispatch queue without a cycle lists special boxes, oldest ship-by first, and sends order ids', async ({ page, visitor }) => {
    const box = await createBox();
    try {
      const first = await placeImmediateOrder(await visitor(), box);
      const second = await placeImmediateOrder(await visitor(), box);
      const cancelled = await placeImmediateOrder(await visitor(), box);

      const today = todaySofia();
      await setShipBy(first.orderId, addDays(today, 40));
      await setShipBy(second.orderId, addDays(today, 39));
      await setShipBy(cancelled.orderId, addDays(today, 38));
      const { error } = await db.from('orders').update({ status: 'cancelled' }).eq('id', cancelled.orderId);
      expect(error).toBeNull();

      await login(page, staff.email);
      await page.goto('/admin/dispatch');
      await expect(page.getByRole('heading', { level: 1, name: 'Доставки – Speedy' })).toBeVisible();

      // Opens on a cycle, as before; the special boxes are the first option of the list
      const scope = page.locator('select').first();
      await expect(scope.locator('option').first()).toHaveText(IMMEDIATE_OPTION);
      await expect(scope).not.toHaveValue('immediate');
      await expect(page.getByRole('columnheader', { name: 'Изпрати до' })).toHaveCount(0);
      await expect(page.getByText(first.orderNumber)).toHaveCount(0);

      await scope.selectOption({ label: IMMEDIATE_OPTION });
      await expect(page.getByRole('columnheader', { name: 'Изпрати до' })).toBeVisible();
      const firstRow = page.getByRole('row').filter({ hasText: first.orderNumber });
      const secondRow = page.getByRole('row').filter({ hasText: second.orderNumber });
      await expect(firstRow).toHaveCount(1);
      await expect(secondRow).toHaveCount(1);
      await expect(page.getByText(cancelled.orderNumber)).toHaveCount(0);

      // "Изпрати до" is the 6th cell; a date in the future is not red
      await expect(firstRow.locator('td').nth(5)).toHaveText(formatYmd(addDays(today, 40)));
      await expect(secondRow.locator('td').nth(5)).toHaveText(formatYmd(addDays(today, 39)));
      await expect(firstRow.locator('td').nth(5)).not.toHaveClass(/text-red-600/);

      // Oldest ship-by first: the order with the earlier date comes above the other
      const orderNumbers = await page.locator('tbody tr td:nth-child(2)').allInnerTexts();
      expect(orderNumbers.indexOf(second.orderNumber)).toBeGreaterThanOrEqual(0);
      expect(orderNumbers.indexOf(second.orderNumber)).toBeLessThan(orderNumbers.indexOf(first.orderNumber));

      // Yesterday and no waybill: red
      await setShipBy(first.orderId, addDays(today, -1));
      await page.reload();
      await scope.selectOption({ label: IMMEDIATE_OPTION });
      await expect(firstRow.locator('td').nth(5)).toHaveText(formatYmd(addDays(today, -1)));
      await expect(firstRow.locator('td').nth(5)).toHaveClass(/text-red-600/);
      await expect(secondRow.locator('td').nth(5)).not.toHaveClass(/text-red-600/);

      // The bulk button sends order ids and no cycle (the request is answered here, never sent on)
      const captured: { body: Record<string, unknown> | null } = { body: null };
      await page.route('**/api/admin/speedy/shipment/bulk', async (route) => {
        captured.body = route.request().postDataJSON();
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ total: 0, created: 0, failed: 0, skipped: 0, results: [] }),
        });
      });
      let confirmText = '';
      page.once('dialog', (dialog) => {
        confirmText = dialog.message();
        return dialog.accept();
      });
      await page.getByRole('button', { name: 'Създай товарителници' }).click();
      await expect.poll(() => captured.body).not.toBeNull();
      expect(confirmText).toContain('Създаване на товарителници за всички чакащи специални кутии?');
      expect(captured.body).not.toHaveProperty('cycleId');
      const orderIds = captured.body!.orderIds as string[];
      expect(orderIds).toContain(first.orderId);
      expect(orderIds).toContain(second.orderId);
      expect(orderIds).not.toContain(cancelled.orderId);
    } finally {
      await cleanUp(box);
    }
  });

  test('labels, courier pickup and price calculation also send order ids, never a cycle', async ({ page, visitor }) => {
    const box = await createBox();
    try {
      const withWaybill = await placeImmediateOrder(await visitor(), box);
      const pending = await placeImmediateOrder(await visitor(), box);
      // A made-up waybill number only marks the order as "has a waybill"; nothing is sent to Speedy
      const { error } = await db
        .from('orders')
        .update({
          speedy_waybill_id: `TEST${uniqueSuffix()}`,
          speedy_parcel_ids: [`TEST${uniqueSuffix()}`],
          speedy_status: 'created',
          speedy_sender_mode: 'pickup',
        })
        .eq('id', withWaybill.orderId);
      expect(error).toBeNull();

      const requests: Record<string, Record<string, unknown>> = {};
      const answer = (name: string, status: number, body: unknown) => async (route: import('@playwright/test').Route) => {
        requests[name] = route.request().postDataJSON();
        await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      };
      await page.route('**/api/admin/speedy/calculate/bulk', answer('calculate', 200, { results: {}, visitFeeEur: null }));
      await page.route('**/api/admin/speedy/labels', answer('labels', 502, { error: 'тест' }));
      await page.route('**/api/admin/speedy/pickup/terms', answer('terms', 200, {
        cutoffs: [{ date: addDays(todaySofia(), 1), cutoff: `${addDays(todaySofia(), 1)}T12:00:00` }],
      }));
      await page.route('**/api/admin/speedy/pickup', answer('pickup', 409, { error: 'тест' }));

      await login(page, staff.email);
      await page.goto('/admin/dispatch');
      await page.locator('select').first().selectOption({ label: IMMEDIATE_OPTION });
      await expect(page.getByRole('row').filter({ hasText: pending.orderNumber })).toHaveCount(1);
      page.on('dialog', (dialog) => dialog.dismiss());

      await page.getByRole('button', { name: /Изчисли цени/ }).click();
      await expect.poll(() => requests.calculate).toBeTruthy();
      expect(requests.calculate.orderIds).toContain(pending.orderId);
      expect(requests.calculate.orderIds).not.toContain(withWaybill.orderId);

      await page.getByRole('button', { name: 'Принтирай етикети' }).click();
      await expect.poll(() => requests.labels).toBeTruthy();
      expect(requests.labels).not.toHaveProperty('cycleId');
      expect(requests.labels.orderIds).toContain(withWaybill.orderId);

      await page.getByRole('button', { name: /Заяви куриер \(/ }).click();
      await expect(page.getByRole('heading', { name: 'Заявка за куриер' })).toBeVisible();
      // The dialog is for the orders listed when it was opened: the scope cannot be changed behind it
      await expect(page.locator('select').first()).toBeDisabled();
      await page.getByRole('button', { name: 'Заяви куриер', exact: true }).click();
      await expect.poll(() => requests.pickup).toBeTruthy();
      expect(requests.pickup).not.toHaveProperty('cycleId');
      expect(requests.pickup.orderIds).toContain(withWaybill.orderId);
    } finally {
      await cleanUp(box);
    }
  });

  test('an action started in a cycle cannot fill the special boxes queue with the cycle\'s orders', async ({ page, visitor }) => {
    const box = await createBox();
    try {
      const mine = await placeImmediateOrder(await visitor(), box);

      // A made-up cycle order (only in the browser), so the cycle has something to create a waybill for
      const { fakeId, fakeNumber, fakeOrder } = fakeCycleOrder();
      const dispatchRequests: string[] = [];
      await page.route(
        (url) => url.pathname === '/api/admin/speedy/dispatch',
        async (route) => {
          const url = new URL(route.request().url());
          dispatchRequests.push(url.search);
          if (url.searchParams.has('cycleId')) {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({ orders: [fakeOrder], senderMode: 'pickup', visitFeeEur: null }),
            });
          } else {
            await route.fallback();
          }
        },
      );

      // The first waybill request (the cycle's) is held until released; later ones are answered at once
      const bulkBodies: Record<string, unknown>[] = [];
      let releaseFirst!: () => void;
      const firstHeld = new Promise<void>((resolve) => (releaseFirst = resolve));
      await page.route('**/api/admin/speedy/shipment/bulk', async (route) => {
        bulkBodies.push(route.request().postDataJSON());
        if (bulkBodies.length === 1) await firstHeld;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ total: 0, created: 0, failed: 0, skipped: 0, results: [] }),
        });
      });
      page.on('dialog', (dialog) => dialog.accept());

      await login(page, staff.email);
      await page.goto('/admin/dispatch');
      await expect(page.getByRole('row').filter({ hasText: fakeNumber })).toHaveCount(1);
      await page.getByRole('button', { name: 'Създай товарителници' }).click();
      await expect.poll(() => bulkBodies.length).toBe(1);
      expect(bulkBodies[0]).toHaveProperty('cycleId');

      // Switch to the special boxes while the cycle's request is still running
      await page.locator('select').first().selectOption({ label: IMMEDIATE_OPTION });
      await expect(page.getByRole('row').filter({ hasText: mine.orderNumber })).toHaveCount(1);
      await expect(page.getByText(fakeNumber)).toHaveCount(0);

      // The old request finishes now: the refresh it triggers is for the special boxes
      const requestsBefore = dispatchRequests.length;
      releaseFirst();
      await expect.poll(() => dispatchRequests.length).toBeGreaterThan(requestsBefore);
      expect(dispatchRequests.at(-1)).toContain('scope=immediate');
      await expect(page.getByRole('row').filter({ hasText: mine.orderNumber })).toHaveCount(1);
      await expect(page.getByText(fakeNumber)).toHaveCount(0);

      // The next bulk action sends only special box order ids
      const bulkButton = page.getByRole('button', { name: 'Създай товарителници' });
      await expect(bulkButton).toBeEnabled();
      await bulkButton.click();
      await expect.poll(() => bulkBodies.length).toBe(2);
      expect(bulkBodies[1]).not.toHaveProperty('cycleId');
      const orderIds = bulkBodies[1].orderIds as string[];
      expect(orderIds).toContain(mine.orderId);
      expect(orderIds).not.toContain(fakeId);
    } finally {
      await cleanUp(box);
    }
  });

  test('price results started before leaving a cycle and coming back are not applied to the list that is shown again', async ({ page }) => {
    const { fakeId, fakeNumber, fakeOrder } = fakeCycleOrder();
    // Every load of the cycle answers with the made-up order
    await page.route(
      (url) => url.pathname === '/api/admin/speedy/dispatch' && url.searchParams.has('cycleId'),
      (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ orders: [fakeOrder], senderMode: 'pickup', visitFeeEur: null }),
        }),
    );

    // The special boxes queue is answered empty here, so the test needs no other test's orders
    await page.route(
      (url) => url.pathname === '/api/admin/speedy/dispatch' && url.searchParams.get('scope') === 'immediate',
      (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ orders: [], senderMode: 'pickup', visitFeeEur: null }),
        }),
    );

    // The first price request is held until released
    let calcRequests = 0;
    let releaseCalc!: () => void;
    const calcHeld = new Promise<void>((resolve) => (releaseCalc = resolve));
    await page.route('**/api/admin/speedy/calculate/bulk', async (route) => {
      calcRequests++;
      await calcHeld;
      // Pick up is far better: if these prices were applied, the order would flip to Pick up
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          results: {
            [fakeId]: {
              pickup: { ok: true, costEur: 1, marginEur: 9 },
              dropoff: { ok: true, costEur: 8, marginEur: 1 },
            },
          },
          visitFeeEur: null,
        }),
      });
    });

    await login(page, staff.email);
    await page.goto('/admin/dispatch');
    const scope = page.locator('select').first();
    const cycleValue = await scope.inputValue();
    expect(cycleValue).not.toBe('immediate');
    const row = page.getByRole('row').filter({ hasText: fakeNumber });
    await expect(row).toHaveCount(1);

    await page.getByRole('button', { name: /Изчисли цени/ }).click();
    await expect.poll(() => calcRequests).toBe(1);

    // Leave the cycle and come back to it
    await scope.selectOption({ label: IMMEDIATE_OPTION });
    await expect(page.getByText('Няма специални кутии за изпращане.')).toBeVisible();
    await scope.selectOption(cycleValue);
    await expect(row).toHaveCount(1);

    // Staff choose Drop off for the order in the list they are looking at now
    await row.getByRole('radio', { name: 'Drop off' }).click();
    await expect(row.getByRole('radio', { name: 'Drop off' })).toHaveAttribute('aria-checked', 'true');

    // The old price answer arrives: nothing of it is applied
    releaseCalc();
    await expect(page.getByRole('button', { name: /Изчисли цени/ })).toBeEnabled();
    await expect(row.getByRole('radio', { name: 'Drop off' })).toHaveAttribute('aria-checked', 'true');
    await expect(row.getByRole('radio', { name: 'Pick up' })).toHaveAttribute('aria-checked', 'false');
    await expect(row).not.toContainText('≈');
    expect(calcRequests).toBe(1);
  });

  test('the special boxes queue warns when only the first 100 orders are shown', async ({ page }) => {
    await login(page, staff.email);
    // Answered here: 101 real orders would be needed to see the real limit
    await page.route('**/api/admin/speedy/dispatch?scope=immediate', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ orders: [], truncated: true, senderMode: 'pickup', visitFeeEur: null }),
      }),
    );
    await page.goto('/admin/dispatch');
    await expect(page.getByText(/Показани са първите 100 поръчки/)).toHaveCount(0);
    await page.locator('select').first().selectOption({ label: IMMEDIATE_OPTION });
    await expect(
      page.getByText(
        'Показани са първите 100 поръчки (най-ранна дата за изпращане). Останалите ще се появят, когато по-ранните бъдат доставени или отказани.',
      ),
    ).toBeVisible();
  });

  test('the special boxes queue says so when there is nothing to send', async ({ page }) => {
    await login(page, staff.email);
    // The list is answered empty here, because other tests place special boxes at the same time
    await page.route('**/api/admin/speedy/dispatch?scope=immediate', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ orders: [], senderMode: 'pickup', visitFeeEur: null }),
      }),
    );
    await page.goto('/admin/dispatch');
    await page.locator('select').first().selectOption({ label: IMMEDIATE_OPTION });
    await expect(page.getByText('Няма специални кутии за изпращане.')).toBeVisible();
    await expect(page.getByText('Няма поръчки за този цикъл.')).toHaveCount(0);
  });

  test('a warehouse account sees the pick list on the orders page', async ({ page, visitor }) => {
    const box = await createBox();
    const email = `sklad.${uniqueSuffix()}@fitflow.test`;
    let userId: string | undefined;
    try {
      const { orderNumber } = await placeImmediateOrder(await visitor(), box);

      const { data: created, error } = await db.auth.admin.createUser({
        email,
        password: PASSWORD,
        email_confirm: true,
        user_metadata: { full_name: 'Складов Тестов' },
      });
      expect(error).toBeNull();
      userId = created.user!.id;
      const { error: profileError } = await db
        .from('user_profiles')
        .update({ user_type: 'staff', staff_role: 'warehouse' })
        .eq('id', userId);
      expect(profileError).toBeNull();

      await login(page, email);
      await showOrder(page, 'cycleId=immediate', orderNumber);
      await page.getByRole('row').filter({ hasText: orderNumber }).getByRole('button', { name: /Детайли/ }).click();
      await expect(page.getByRole('heading', { name: 'Съдържание на кутията' })).toBeVisible();
      await expect(page.getByText(box.products[0].name)).toBeVisible();
    } finally {
      if (userId) await db.auth.admin.deleteUser(userId);
      await cleanUp(box);
    }
  });
});

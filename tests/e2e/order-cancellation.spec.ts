import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { emailsAboutOrder, login, testDb } from './helpers';
import { staff } from './test-data';
import { changesOf, createCustomer, manageView, seedEditableOrder, unlockGuestOrder } from './order-edit-helpers';

/** A promo code of its own, so parallel tests cannot change its counter. */
async function seedPromo(currentUses: number) {
  const code = `CANCEL${randomUUID().slice(0, 6).toUpperCase()}`;
  const { data, error } = await testDb().from('promo_codes')
    .insert({ code, discount_percent: 10, is_enabled: true, current_uses: currentUses })
    .select('id').single();
  expect(error).toBeNull();
  return { id: data!.id as string, code };
}

async function promoUses(promoId: string) {
  const { data } = await testDb().from('promo_codes').select('current_uses').eq('id', promoId).single();
  return data!.current_uses as number;
}

async function statusHistory(orderId: string) {
  const { data } = await testDb().from('order_status_history')
    .select('from_status, to_status, changed_by, notes').eq('order_id', orderId).order('created_at');
  return data ?? [];
}

test.describe('order cancellation', () => {
  test('a customer cancels a pending order from the account page', async ({ page }) => {
    const owner = await createCustomer('cancel.customer');
    const order = await seedEditableOrder({ user_id: owner.id, customer_email: owner.email });

    await login(page, owner.email);
    await page.goto(`/account/orders/${order.orderNumber}`);
    await page.getByRole('button', { name: 'Откажи поръчката' }).click();
    const dialog = page.getByRole('dialog', { name: 'Отказ на поръчката' });
    await dialog.getByRole('button', { name: 'Да, откажи поръчката' }).click();
    await expect(page.getByRole('status')).toContainText('Поръчката е отказана.');
    await expect(page.getByText('вече не може да се променя')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Откажи поръчката' })).toHaveCount(0);

    const { data } = await testDb().from('orders').select('status').eq('id', order.id).single();
    expect(data!.status).toBe('cancelled');
    expect((await statusHistory(order.id)).at(-1)).toEqual({
      from_status: 'pending', to_status: 'cancelled', changed_by: owner.id, notes: 'Отказана от клиента',
    });
    const changes = await changesOf(order.id);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ change_type: 'cancellation', author_type: 'customer', author_user_id: owner.id, reviewed_at: null });

    const customerEmails = await emailsAboutOrder(order.id, 'order-cancelled', 1);
    expect(customerEmails.map((e) => e.recipient_email)).toEqual([owner.email]);
    const staffEmails = await emailsAboutOrder(order.id, 'order-cancelled-staff', 1);
    expect(staffEmails.map((e) => e.recipient_email)).toEqual([staff.email]);
  });

  test('a guest cancels on the tracking page; the timeline note names no one', async ({ page }) => {
    const order = await seedEditableOrder({ status: 'confirmed' });
    await unlockGuestOrder(page, order);

    await page.goto(`/order/track?order=${order.orderNumber}`);
    await page.locator('#email').fill(order.email);
    await page.getByRole('button', { name: 'Проследи' }).click();
    await page.getByRole('button', { name: 'Откажи поръчката' }).click();
    await page.getByRole('dialog', { name: 'Отказ на поръчката' }).getByRole('button', { name: 'Да, откажи поръчката' }).click();
    await expect(page.getByRole('status')).toContainText('Поръчката е отказана.');
    await expect(page.getByText('Отказана', { exact: true }).first()).toBeVisible();

    const history = (await statusHistory(order.id)).at(-1)!;
    expect(history).toEqual({ from_status: 'confirmed', to_status: 'cancelled', changed_by: null, notes: 'Отказана от клиента (гост)' });
    const [change] = await changesOf(order.id);
    expect(change).toMatchObject({
      change_type: 'cancellation', author_type: 'guest', author_user_id: null,
      author_name: 'Гергана Гостева', author_email: order.email,
    });
    expect(await emailsAboutOrder(order.id, 'order-cancelled', 1)).toHaveLength(1);
    expect(await emailsAboutOrder(order.id, 'order-cancelled-staff', 1)).toHaveLength(1);
  });

  test('two cancellations at once release the promo code use only once', async ({ page }) => {
    const owner = await createCustomer('cancel.promo');
    const promo = await seedPromo(3);
    const order = await seedEditableOrder({ user_id: owner.id, customer_email: owner.email, promo_code: promo.code, discount_percent: 10 });
    await testDb().from('promo_code_usages').insert({ promo_code_id: promo.id, user_id: owner.id, order_id: order.id });

    await login(page, owner.email);
    const responses = await Promise.all([1, 2].map(() => page.request.post(`/api/order/manage/${order.orderNumber}/cancel`)));
    expect(responses.map((r) => r.status()).sort()).toEqual([200, 409]);

    expect(await promoUses(promo.id)).toBe(2);
    const { count } = await testDb().from('promo_code_usages').select('id', { count: 'exact', head: true }).eq('order_id', order.id);
    expect(count).toBe(0);
    expect((await statusHistory(order.id)).filter((h) => h.to_status === 'cancelled')).toHaveLength(1);
    expect(await changesOf(order.id)).toHaveLength(1);
    expect(await emailsAboutOrder(order.id, 'order-cancelled', 1)).toHaveLength(1);
  });

  test('a staff cancellation emails the customer, releases the promo code and needs no review', async ({ page }) => {
    const promo = await seedPromo(5);
    const order = await seedEditableOrder({ status: 'confirmed', promo_code: promo.code, discount_percent: 10 });

    await login(page, staff.email);
    const response = await page.request.patch(`/api/admin/order/${order.id}/status`, {
      data: { status: 'cancelled', notes: 'По телефона' },
    });
    expect(response.status()).toBe(200);

    expect(await promoUses(promo.id)).toBe(4);
    const history = (await statusHistory(order.id)).at(-1)!;
    expect(history).toMatchObject({ to_status: 'cancelled', notes: 'По телефона' });
    expect(history.changed_by).not.toBeNull();
    const [change] = await changesOf(order.id);
    expect(change).toMatchObject({ change_type: 'cancellation', author_type: 'staff', author_email: staff.email });
    expect(change.reviewed_at).not.toBeNull();

    expect(await emailsAboutOrder(order.id, 'order-cancelled', 1)).toHaveLength(1);
    expect(await emailsAboutOrder(order.id, 'order-cancelled-staff', 0)).toHaveLength(0);
  });

  test('cancellation is refused once a waybill exists or is being created', async ({ page, secondPage }) => {
    const owner = await createCustomer('cancel.waybill');
    const withWaybill = await seedEditableOrder({ user_id: owner.id, customer_email: owner.email, status: 'confirmed', speedy_waybill_id: '6100000002' });
    const reserved = await seedEditableOrder({ user_id: owner.id, customer_email: owner.email, speedy_shipment_started_at: new Date().toISOString() });

    await login(page, owner.email);
    expect(await manageView(page, withWaybill.orderNumber)).toMatchObject({ canCancel: false });
    for (const order of [withWaybill, reserved]) {
      const response = await page.request.post(`/api/order/manage/${order.orderNumber}/cancel`);
      expect(response.status()).toBe(409);
      const { data } = await testDb().from('orders').select('status').eq('id', order.id).single();
      expect(data!.status).not.toBe('cancelled');
    }

    await login(secondPage, staff.email);
    const staffAttempt = await secondPage.request.patch(`/api/admin/order/${withWaybill.id}/status`, { data: { status: 'cancelled' } });
    expect(staffAttempt.status()).toBe(409);
  });

  test('customers cannot cancel a processed order; staff still can', async ({ page, secondPage }) => {
    const owner = await createCustomer('cancel.processing');
    const order = await seedEditableOrder({ user_id: owner.id, customer_email: owner.email, status: 'processing' });

    await login(page, owner.email);
    expect((await page.request.post(`/api/order/manage/${order.orderNumber}/cancel`)).status()).toBe(409);

    await login(secondPage, staff.email);
    expect((await secondPage.request.patch(`/api/admin/order/${order.id}/status`, { data: { status: 'cancelled' } })).status()).toBe(200);
  });

  test('cancelling a subscription order keeps the subscription and its promo count', async ({ page }) => {
    const owner = await createCustomer('cancel.sub');
    const promo = await seedPromo(7);
    const { data: sub } = await testDb().from('subscriptions').insert({
      user_id: owner.id, box_type: 'monthly-standard', frequency: 'monthly', status: 'active',
      wants_personalization: false, dietary: ['none'], base_price_eur: 24.9, current_price_eur: 22.41,
      promo_code: promo.code, discount_percent: 10,
    }).select('id').single();
    const order = await seedEditableOrder({
      user_id: owner.id, customer_email: owner.email, box_type: 'monthly-standard', order_type: 'subscription',
      subscription_id: sub!.id, promo_code: promo.code, discount_percent: 10,
    });

    await login(page, owner.email);
    expect((await page.request.post(`/api/order/manage/${order.orderNumber}/cancel`)).status()).toBe(200);

    const { data: after } = await testDb().from('subscriptions').select('status').eq('id', sub!.id).single();
    expect(after!.status).toBe('active');
    expect(await promoUses(promo.id)).toBe(7);
  });
});

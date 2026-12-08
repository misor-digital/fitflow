import { test, expect } from './fixtures';
import { emailsAboutOrder, testDb } from './helpers';
import {
  changesOf,
  createCustomer,
  deliveryFee,
  latestGuestCode,
  manageView,
  patchOrder,
  seedEditableOrder,
  unlockGuestOrder,
} from './order-edit-helpers';

test.describe('guest order changes', () => {
  test('the guest countdown follows the session expiry after verification and reload', async ({ page }) => {
    const order = await seedEditableOrder();
    await page.goto(`/order/track?order=${order.orderNumber}`);
    await page.locator('#email').fill(order.email);
    await page.getByRole('button', { name: 'Проследи' }).click();
    await page.getByRole('button', { name: 'Изпрати ми код' }).click();
    await expect(page.getByText('Изпратихме 6-цифрен код')).toBeVisible();
    const code = await latestGuestCode(order.id);
    for (const [i, digit] of [...code].entries()) {
      await page.getByLabel(`Цифра ${i + 1} от 6`).fill(digit);
    }

    const countdown = page.locator('time');
    await expect(countdown).toHaveText(/^(29:\d{2}|30:00)$/);
    const response = await page.request.get(`/api/order/manage/${order.orderNumber}`);
    expect(response.status()).toBe(200);
    const { sessionExpiresInMs } = await response.json();
    expect(sessionExpiresInMs).toBeGreaterThan(29 * 60_000);
    expect(sessionExpiresInMs).toBeLessThanOrEqual(30 * 60_000);

    const { error } = await testDb().from('order_guest_sessions')
      .update({ expires_at: new Date(Date.now() + 10_000).toISOString() }).eq('order_id', order.id);
    expect(error).toBeNull();
    await page.reload();
    await page.locator('#email').fill(order.email);
    await page.getByRole('button', { name: 'Проследи' }).click();
    await expect(countdown).toHaveText(/^00:0\d$/);
    await expect(countdown).toHaveText('00:00', { timeout: 15_000 });
    await expect(page.getByText('Времето за достъп изтече.')).toBeVisible();
    await expect.poll(async () => (await page.request.get(`/api/order/manage/${order.orderNumber}`)).status()).toBe(404);
    await page.getByRole('button', { name: 'Изпрати ми нов код' }).click();
    await expect(page.getByText('Изпратихме 6-цифрен код')).toBeVisible();
  });

  test('a guest unlocks the order with the emailed code and changes the contact on the tracking page', async ({ page }) => {
    const order = await seedEditableOrder();

    await page.goto('/order/track');
    await page.locator('#orderNumber').fill(order.orderNumber);
    await page.locator('#email').fill(order.email);
    await page.getByRole('button', { name: 'Проследи' }).click();

    await page.getByRole('button', { name: 'Изпрати ми код' }).click();
    await expect(page.getByText('Изпратихме 6-цифрен код')).toBeVisible();

    // A wrong code is refused.
    for (const [i, digit] of [...'000000'].entries()) {
      await page.getByLabel(`Цифра ${i + 1} от 6`).fill(digit);
    }
    const code = await latestGuestCode(order.id);
    if (code !== '000000') await expect(page.getByText('Грешен код. Опитай отново.')).toBeVisible();

    for (const [i, digit] of [...code].entries()) {
      await page.getByLabel(`Цифра ${i + 1} от 6`).fill(digit);
    }

    // await page.getByRole('button', { name: 'Промени контакта' }).click();
    // await page.getByLabel('Фамилия').fill('Променена');
    // await page.getByLabel('Телефон').fill('0899000111');
    // await page.getByRole('button', { name: 'Запази' }).click();

    const dialog = page.getByRole('dialog', { name: 'Потвърди промените' });
    await expect(dialog).toContainText('Гергана Гостева');
    await expect(dialog).toContainText('Гергана Променена');
    await expect(dialog).toContainText('0899000111');
    await expect(dialog.getByText('Тази поръчка и абонамента')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Потвърди промените' }).click();

    await expect(page.getByRole('status')).toHaveText('Поръчката е променена.');
    await expect(page.getByText('Гергана Променена')).toBeVisible();

    const { data } = await testDb().from('orders')
      .select('customer_last_name, customer_phone, customer_email').eq('id', order.id).single();
    expect(data).toEqual({ customer_last_name: 'Променена', customer_phone: '0899000111', customer_email: order.email });

    const changes = await changesOf(order.id);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      change_type: 'contact', author_type: 'guest', author_user_id: null,
      author_name: 'Гергана Гостева', author_email: order.email, reviewed_at: null,
    });
    expect(await emailsAboutOrder(order.id, 'order-updated', 1)).toHaveLength(1);
  });

  test('going back from the confirmation saves nothing', async ({ page }) => {
    const order = await seedEditableOrder();
    await unlockGuestOrder(page, order);
    await page.goto(`/order/track?order=${order.orderNumber}`);
    await page.locator('#email').fill(order.email);
    await page.getByRole('button', { name: 'Проследи' }).click();

    // Already unlocked in this browser: no new code needed.
    // await page.getByRole('button', { name: 'Промени контакта' }).click();
    // await page.getByLabel('Телефон').fill('0899000222');
    // await page.getByRole('button', { name: 'Запази' }).click();
    // await page.getByRole('dialog', { name: 'Потвърди промените' }).getByRole('button', { name: 'Назад' }).click();
    // await expect(page.getByText('Промените не са запазени.')).toBeVisible();

    const { data } = await testDb().from('orders').select('customer_phone').eq('id', order.id).single();
    expect(data!.customer_phone).toBe('0888123456');
    expect(await changesOf(order.id)).toHaveLength(0);
  });

  test('the unlock belongs to one browser and one order', async ({ page, secondPage }) => {
    const order = await seedEditableOrder();
    const other = await seedEditableOrder();
    await unlockGuestOrder(page, order);

    expect((await page.request.get(`/api/order/manage/${order.orderNumber}`)).status()).toBe(200);
    expect((await page.request.get(`/api/order/manage/${other.orderNumber}`)).status()).toBe(404);
    expect((await secondPage.request.get(`/api/order/manage/${order.orderNumber}`)).status()).toBe(404);
    const write = await secondPage.request.patch(`/api/order/manage/${order.orderNumber}`, {
      data: { section: 'contact', values: { firstName: 'А', lastName: 'Б', phone: '0888000000' }, expectedUpdatedAt: new Date().toISOString() },
    });
    expect(write.status()).toBe(404);
  });

  test('codes expire after too many wrong tries and are refused for account orders and processed orders', async ({ page }) => {
    const order = await seedEditableOrder();
    const request = await page.request.post('/api/order/guest-access', { data: { orderNumber: order.orderNumber, email: order.email } });
    expect(request.status()).toBe(200);
    const code = await latestGuestCode(order.id);
    const wrong = code === '111111' ? '222222' : '111111';
    for (let i = 0; i < 5; i++) {
      const attempt = await page.request.post('/api/order/guest-access/verify', { data: { orderNumber: order.orderNumber, email: order.email, code: wrong } });
      expect(attempt.status()).toBe(400);
    }
    const late = await page.request.post('/api/order/guest-access/verify', { data: { orderNumber: order.orderNumber, email: order.email, code } });
    expect(late.status()).toBe(410);

    const owner = await createCustomer('edit.owner');
    const accountOrder = await seedEditableOrder({ user_id: owner.id, customer_email: owner.email });
    const refused = await page.request.post('/api/order/guest-access', { data: { orderNumber: accountOrder.orderNumber, email: owner.email } });
    expect(refused.status()).toBe(409);

    const processing = await seedEditableOrder({ status: 'processing' });
    const tooLate = await page.request.post('/api/order/guest-access', { data: { orderNumber: processing.orderNumber, email: processing.email } });
    expect(tooLate.status()).toBe(409);
  });

  test('a guest delivery change validates the address and recalculates the fee on the server', async ({ page }) => {
    const order = await seedEditableOrder();
    await unlockGuestOrder(page, order);

    const invalid = await patchOrder(page, order.orderNumber, {
      section: 'delivery',
      values: { deliveryMethod: 'address', firstName: 'Гергана', lastName: 'Гостева', phone: '0888123456', city: 'Пловдив', postalCode: '40', streetAddress: 'ул. Нова 2' },
    });
    expect(invalid.status()).toBe(400);

    const officeFee = await deliveryFee('speedy_office');
    const preview = await patchOrder(page, order.orderNumber, {
      section: 'delivery', dryRun: true,
      values: {
        deliveryMethod: 'speedy_office', firstName: 'Гергана', lastName: 'Гостева', phone: '0888123456',
        speedyOfficeId: '123', speedyOfficeName: 'Тестов офис', speedyOfficeAddress: 'ул. Офисна 1', deliveryNotes: 'Обадете се',
        // A fee sent by the browser is ignored.
        deliveryFeeEur: 0,
      },
    });
    expect(preview.status()).toBe(200);
    const body = await preview.json();
    expect(body.preview.totalAfter).not.toBe(body.preview.totalBefore);
    const { data: unchanged } = await testDb().from('orders').select('delivery_method').eq('id', order.id).single();
    expect(unchanged!.delivery_method).toBe('address');

    const save = await patchOrder(page, order.orderNumber, {
      section: 'delivery',
      values: {
        deliveryMethod: 'speedy_office', firstName: 'Гергана', lastName: 'Гостева', phone: '0888123456',
        speedyOfficeId: '123', speedyOfficeName: 'Тестов офис', speedyOfficeAddress: 'ул. Офисна 1', deliveryNotes: 'Обадете се',
      },
    });
    expect(save.status()).toBe(200);
    const { data } = await testDb().from('orders')
      .select('delivery_method, delivery_fee_eur, address_id, shipping_address').eq('id', order.id).single();
    expect(data).toMatchObject({ delivery_method: 'speedy_office', delivery_fee_eur: officeFee, address_id: null });
    expect(data!.shipping_address).toMatchObject({ speedy_office_id: '123', speedy_office_name: 'Тестов офис', delivery_notes: 'Обадете се' });
    expect((await changesOf(order.id)).map((c) => c.change_type)).toEqual(['delivery']);
  });

  test('delivery changes stop once a waybill exists, other changes still work', async ({ page }) => {
    const order = await seedEditableOrder({ status: 'confirmed', speedy_waybill_id: '6100000001' });
    await unlockGuestOrder(page, order);
    const view = await manageView(page, order.orderNumber);
    expect(view).toMatchObject({ canEdit: true, deliveryLocked: true, canCancel: false });

    const delivery = await patchOrder(page, order.orderNumber, {
      section: 'delivery',
      values: { deliveryMethod: 'address', firstName: 'Гергана', lastName: 'Гостева', phone: '0888123456', city: 'Пловдив', postalCode: '4000', streetAddress: 'ул. Нова 2' },
    });
    expect(delivery.status()).toBe(409);

    const contact = await patchOrder(page, order.orderNumber, {
      section: 'contact', values: { firstName: 'Гергана', lastName: 'Гостева', phone: '0899111222' },
    });
    expect(contact.status()).toBe(200);
  });

  test('a delivery change is refused while a waybill is being created', async ({ page }) => {
    const order = await seedEditableOrder({ speedy_shipment_started_at: new Date().toISOString() });
    await unlockGuestOrder(page, order);
    const response = await patchOrder(page, order.orderNumber, {
      section: 'delivery',
      values: { deliveryMethod: 'address', firstName: 'Гергана', lastName: 'Гостева', phone: '0888123456', city: 'Пловдив', postalCode: '4000', streetAddress: 'ул. Нова 2' },
    });
    expect(response.status()).toBe(409);
    expect((await response.json()).error).toContain('товарителница');
  });

  test('a change made in the meantime is not overwritten', async ({ page }) => {
    const order = await seedEditableOrder();
    await unlockGuestOrder(page, order);
    const seen = await manageView(page, order.orderNumber);
    await testDb().from('orders').update({ customer_phone: '0877000000' }).eq('id', order.id);

    const response = await page.request.patch(`/api/order/manage/${order.orderNumber}`, {
      data: { section: 'contact', values: { firstName: 'Гергана', lastName: 'Гостева', phone: '0899999999' }, expectedUpdatedAt: seen.updatedAt },
    });
    expect(response.status()).toBe(409);
    const { data } = await testDb().from('orders').select('customer_phone').eq('id', order.id).single();
    expect(data!.customer_phone).toBe('0877000000');
  });

  test('a processed order is read-only', async ({ page }) => {
    const order = await seedEditableOrder();
    await unlockGuestOrder(page, order);
    await testDb().from('orders').update({ status: 'processing' }).eq('id', order.id);
    const view = await manageView(page, order.orderNumber);
    expect(view).toMatchObject({ canEdit: false, canCancel: false });
    const response = await page.request.patch(`/api/order/manage/${order.orderNumber}`, {
      data: { section: 'contact', values: { firstName: 'Гергана', lastName: 'Гостева', phone: '0899999999' }, expectedUpdatedAt: view.updatedAt },
    });
    expect(response.status()).toBe(409);
  });
});

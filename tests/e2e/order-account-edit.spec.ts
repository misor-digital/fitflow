import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { emailsAboutOrder, login, testDb } from './helpers';
import { changesOf, createCustomer, manageView, patchOrder, seedEditableOrder } from './order-edit-helpers';

async function seedCustomerOrder(overrides: Record<string, unknown> = {}) {
  const owner = await createCustomer('edit.customer');
  const order = await seedEditableOrder({ user_id: owner.id, customer_email: owner.email, ...overrides });
  return { owner, order };
}

async function seedSubscriptionOrder(subscriptionStatus: 'active' | 'paused' | 'cancelled') {
  const owner = await createCustomer('edit.sub');
  const db = testDb();
  const { data: address } = await db.from('addresses').insert({
    user_id: owner.id, first_name: 'Тестова', last_name: 'Абонатка', phone: '0888111222',
    city: 'София', postal_code: '1000', street_address: 'ул. Абонаментна 1',
  }).select('id').single();
  const { data: sub, error } = await db.from('subscriptions').insert({
    user_id: owner.id, box_type: 'monthly-standard', frequency: 'monthly', status: subscriptionStatus,
    wants_personalization: false, default_address_id: address!.id, dietary: ['none'],
    base_price_eur: 24.9, current_price_eur: 24.9, additional_notes: 'Бележка на абонамента',
  }).select('id, subscription_number').single();
  expect(error).toBeNull();
  const order = await seedEditableOrder({
    user_id: owner.id, customer_email: owner.email, box_type: 'monthly-standard',
    order_type: 'subscription', subscription_id: sub!.id, address_id: address!.id,
  });
  return { owner, order, subscription: sub!, addressId: address!.id };
}

test.describe('customer order changes', () => {
  test('a customer changes preferences and notes on the account order page', async ({ page }) => {
    const { owner, order } = await seedCustomerOrder();
    await login(page, owner.email);
    await page.goto(`/account/orders/${order.orderNumber}`);

    await page.getByRole('button', { name: 'Промени предпочитанията' }).click();
    await page.getByRole('button', { name: 'Хранителен режим' }).click();
    await page.getByRole('button', { name: 'Веган', exact: true }).click();
    await page.getByRole('button', { name: 'Допълнителни бележки' }).click();
    const notes = page.getByPlaceholder('Споделете допълнителни предпочитания...');
    await expect(notes).toHaveAttribute('maxlength', '500');
    await notes.fill('Без захар, моля');
    await page.getByRole('button', { name: 'Запази', exact: true }).click();

    const dialog = page.getByRole('dialog', { name: 'Потвърди промените' });
    await expect(dialog).toContainText('Хранителни ограничения');
    await expect(dialog).toContainText('Веган');
    await expect(dialog).toContainText('Без захар, моля');
    await dialog.getByRole('button', { name: 'Потвърди промените' }).click();
    await expect(page.getByRole('status')).toHaveText('Поръчката е променена.');

    // The page itself shows the new values after the save.
    await expect(page.locator('main').getByRole('definition').filter({ hasText: 'Без захар, моля' })).toBeVisible();

    const { data } = await testDb().from('orders').select('dietary, additional_notes').eq('id', order.id).single();
    expect(data).toEqual({ dietary: ['vegan'], additional_notes: 'Без захар, моля' });
    const changes = await changesOf(order.id);
    expect(changes.map((c) => c.change_type).sort()).toEqual(['dietary_sizes', 'notes']);
    for (const change of changes) {
      expect(change).toMatchObject({ author_type: 'customer', author_user_id: owner.id, author_email: owner.email });
    }
    expect(await emailsAboutOrder(order.id, 'order-updated', 1)).toHaveLength(1);
  });

  test('notes longer than 500 characters and incomplete preferences are refused', async ({ page }) => {
    const { owner, order } = await seedCustomerOrder();
    await login(page, owner.email);
    const tooLong = await patchOrder(page, order.orderNumber, {
      section: 'preferences', values: { dietary: ['none'], additional_notes: 'а'.repeat(501) },
    });
    expect(tooLong.status()).toBe(400);
    const missingOther = await patchOrder(page, order.orderNumber, {
      section: 'preferences', values: { dietary: ['other'] },
    });
    expect(missingOther.status()).toBe(400);
    const noChange = await patchOrder(page, order.orderNumber, { section: 'preferences', values: { dietary: ['none'] } });
    expect(noChange.status()).toBe(400);
    expect(await changesOf(order.id)).toHaveLength(0);
  });

  test('a customer switches the order to a new saved address without changing the old one', async ({ page }) => {
    const { owner, order } = await seedCustomerOrder();
    const { data: oldAddress } = await testDb().from('addresses').insert({
      user_id: owner.id, first_name: 'Стара', last_name: 'Адресна', phone: '0888111222',
      city: 'София', postal_code: '1000', street_address: 'ул. Стара 1', delivery_notes: 'Стара бележка',
    }).select('*').single();
    await testDb().from('orders').update({ address_id: oldAddress!.id }).eq('id', order.id);

    await login(page, owner.email);
    const created = await page.request.post('/api/address', {
      data: {
        deliveryMethod: 'address', firstName: 'Нова', lastName: 'Получателка', phone: '0877123456',
        city: 'Варна', postalCode: '9000', streetAddress: 'ул. Морска 5',
      },
    });
    expect(created.status()).toBeLessThan(300);
    const newAddress = (await created.json()).address;

    const response = await patchOrder(page, order.orderNumber, {
      section: 'delivery', values: { addressId: newAddress.id, deliveryNotes: 'Звънете на портиера' },
    });
    expect(response.status()).toBe(200);

    const { data } = await testDb().from('orders').select('address_id, shipping_address').eq('id', order.id).single();
    expect(data!.address_id).toBe(newAddress.id);
    expect(data!.shipping_address).toMatchObject({
      first_name: 'Нова', last_name: 'Получателка', city: 'Варна', street_address: 'ул. Морска 5',
      delivery_notes: 'Звънете на портиера',
    });
    const { data: oldAfter } = await testDb().from('addresses').select('*').eq('id', oldAddress!.id).single();
    expect(oldAfter).toEqual(oldAddress);
    const { data: newAfter } = await testDb().from('addresses').select('delivery_notes').eq('id', newAddress.id).single();
    expect(newAfter!.delivery_notes).toBeNull();
  });

  test("a customer cannot use another customer's address or order", async ({ page }) => {
    const { owner, order } = await seedCustomerOrder();
    const stranger = await createCustomer('edit.stranger');
    const { data: strangerAddress } = await testDb().from('addresses').insert({
      user_id: stranger.id, first_name: 'Чужда', last_name: 'Адресна', phone: '0888111222',
      city: 'Русе', postal_code: '7000', street_address: 'ул. Чужда 9',
    }).select('id').single();

    await login(page, owner.email);
    const response = await patchOrder(page, order.orderNumber, { section: 'delivery', values: { addressId: strangerAddress!.id } });
    expect(response.status()).toBe(400);

    const strangerOrder = await seedEditableOrder({ user_id: stranger.id, customer_email: stranger.email });
    expect((await page.request.get(`/api/order/manage/${strangerOrder.orderNumber}`)).status()).toBe(404);
    const write = await page.request.patch(`/api/order/manage/${strangerOrder.orderNumber}`, {
      data: { section: 'contact', values: { firstName: 'А', lastName: 'Б', phone: '0888000000' }, expectedUpdatedAt: new Date().toISOString() },
    });
    expect(write.status()).toBe(404);
  });

  test('a subscription order offers to carry preferences over and sends one email', async ({ page }) => {
    const { owner, order, subscription } = await seedSubscriptionOrder('active');
    await login(page, owner.email);

    const contactPreview = await patchOrder(page, order.orderNumber, {
      section: 'contact', dryRun: true, values: { firstName: 'Тестова', lastName: 'Абонатка', phone: '0899123123' },
    });
    expect((await contactPreview.json()).preview.subscriptionOffered).toBe(false);

    const preview = await patchOrder(page, order.orderNumber, {
      section: 'preferences', dryRun: true, values: { dietary: ['vegan'] },
    });
    expect((await preview.json()).preview).toMatchObject({ subscriptionOffered: true, subscriptionNumber: subscription.subscription_number });

    const save = await patchOrder(page, order.orderNumber, {
      section: 'preferences', applyToSubscription: true, values: { dietary: ['vegan'], additional_notes: 'Само за тази поръчка' },
    });
    expect(save.status()).toBe(200);
    expect((await save.json()).subscriptionUpdated).toBe(true);

    const { data: sub } = await testDb().from('subscriptions').select('dietary, additional_notes').eq('id', subscription.id).single();
    // Notes stay with the order; the subscription keeps its own.
    expect(sub).toEqual({ dietary: ['vegan'], additional_notes: 'Бележка на абонамента' });
    const changes = await changesOf(order.id);
    const byType = Object.fromEntries(changes.map((c) => [c.change_type, c.applied_to_subscription_id]));
    expect(byType).toEqual({ dietary_sizes: subscription.id, notes: null });

    expect(await emailsAboutOrder(order.id, 'order-updated', 1)).toHaveLength(1);
    const { count } = await testDb().from('email_send_log').select('id', { count: 'exact', head: true })
      .eq('related_entity_id', subscription.id);
    expect(count).toBe(0);
  });

  test('"only this order" leaves the subscription unchanged', async ({ page }) => {
    const { owner, order, subscription } = await seedSubscriptionOrder('paused');
    await login(page, owner.email);
    const preview = await patchOrder(page, order.orderNumber, { section: 'preferences', dryRun: true, values: { dietary: ['vegan'] } });
    expect((await preview.json()).preview.subscriptionOffered).toBe(true);
    const save = await patchOrder(page, order.orderNumber, { section: 'preferences', values: { dietary: ['vegan'] } });
    expect(save.status()).toBe(200);
    const { data: sub } = await testDb().from('subscriptions').select('dietary').eq('id', subscription.id).single();
    expect(sub!.dietary).toEqual(['none']);
  });

  test('a cancelled subscription is not offered, and the address carries over for an active one', async ({ page, secondPage }) => {
    const cancelled = await seedSubscriptionOrder('cancelled');
    await login(page, cancelled.owner.email);
    const preview = await patchOrder(page, cancelled.order.orderNumber, { section: 'preferences', dryRun: true, values: { dietary: ['vegan'] } });
    expect((await preview.json()).preview.subscriptionOffered).toBe(false);

    const active = await seedSubscriptionOrder('active');
    await login(secondPage, active.owner.email);
    const { data: address } = await testDb().from('addresses').insert({
      user_id: active.owner.id, first_name: 'Тестова', last_name: 'Абонатка', phone: '0888111222',
      city: 'Бургас', postal_code: '8000', street_address: `ул. Нова ${randomUUID().slice(0, 4)}`,
    }).select('id').single();
    const save = await patchOrder(secondPage, active.order.orderNumber, {
      section: 'delivery', applyToSubscription: true, values: { addressId: address!.id },
    });
    expect(save.status()).toBe(200);
    const { data: sub } = await testDb().from('subscriptions').select('default_address_id').eq('id', active.subscription.id).single();
    expect(sub!.default_address_id).toBe(address!.id);
    const view = await manageView(secondPage, active.order.orderNumber);
    expect(view).toMatchObject({ subscription: { number: active.subscription.subscription_number } });
  });
});

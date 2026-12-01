import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { login, testDb } from './helpers';
import { PASSWORD, staff } from './test-data';

test('late-cycle subscriptions generate an immediate order with the configured delivery fee', async ({ page, secondPage }) => {
  test.setTimeout(180_000);
  const db = testDb();
  const { data: upcoming, error: upcomingError } = await db.from('delivery_cycles')
    .select('id,order_cutoff_at').eq('status', 'upcoming');
  expect(upcomingError).toBeNull();
  const { data: cycle, error: cycleError } = await db.from('delivery_cycles').upsert({
    delivery_date: '2103-01-01', order_cutoff_at: '2102-12-20T12:00:00Z',
    status: 'delivered', title: 'Тестова приключила доставка',
  }, { onConflict: 'delivery_date' }).select('id').single();
  expect(cycleError).toBeNull();
  await login(secondPage, staff.email);
  const refreshCycles = async () => {
    const response = await secondPage.request.patch(`/api/admin/delivery/${cycle!.id}`, {
      data: { title: 'Тестова приключила доставка' },
    });
    expect(response.status()).toBe(200);
  };
  try {
    const { error } = await db.from('delivery_cycles')
      .update({ order_cutoff_at: '2000-01-01T00:00:00Z' }).eq('status', 'upcoming');
    expect(error).toBeNull();
    await refreshCycles();
    for (const [delivery, fee] of [['address', 7], ['speedy_office', 5], ['speedy_automat', 4]] as const) {
      const email = `late.${randomUUID()}@fitflow.test`;
      const { data: user, error: userError } = await db.auth.admin.createUser({
        email, password: PASSWORD, email_confirm: true, user_metadata: { full_name: 'Тестова Клиентка' },
      });
      expect(userError).toBeNull();
      const { data: address, error: addressError } = await db.from('addresses').insert({
        user_id: user.user!.id, first_name: 'Тестова', last_name: 'Клиентка', phone: '0888111222',
        city: delivery === 'address' ? 'София' : '', postal_code: delivery === 'address' ? '1000' : '',
        street_address: delivery === 'address' ? 'ул. Тестова 99' : '', delivery_method: delivery,
        speedy_office_id: delivery === 'address' ? null : '999999',
        speedy_office_name: delivery === 'address' ? null : 'Тестов пункт',
        speedy_office_address: delivery === 'address' ? null : 'София, ул. Тестова 99',
      }).select('id').single();
      expect(addressError).toBeNull();
      await page.context().clearCookies();
      await login(page, email);
      const response = await page.request.post('/api/subscription', {
        data: { boxType: 'monthly-standard', frequency: 'monthly', addressId: address!.id, preferences: { dietary: ['none'] } },
      });
      expect(response.status()).toBe(201);
      const { subscription } = await response.json();
      const { data: order, error: orderError } = await db.from('orders')
        .select('delivery_fee_eur,delivery_method').eq('subscription_id', subscription.id)
        .eq('delivery_cycle_id', cycle!.id).single();
      expect(orderError).toBeNull();
      expect(order!.delivery_method).toBe(delivery);
      expect(Number(order!.delivery_fee_eur)).toBe(fee);
    }
  } finally {
    for (const original of upcoming ?? []) {
      const { error } = await db.from('delivery_cycles').update({ order_cutoff_at: original.order_cutoff_at }).eq('id', original.id);
      expect(error).toBeNull();
    }
    const { error } = await db.from('delivery_cycles').update({ status: 'archived' }).eq('id', cycle!.id);
    expect(error).toBeNull();
    await refreshCycles();
  }
});

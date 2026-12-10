import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { login, testDb } from './helpers';
import { PASSWORD, staff } from './test-data';

test('subscription preference edits change future order snapshots but not earlier orders', async ({ page, secondPage }) => {
  test.setTimeout(180_000);
  const db = testDb();
  const email = `snapshot.${randomUUID()}@fitflow.test`;
  const { data: user, error: userError } = await db.auth.admin.createUser({
    email, password: PASSWORD, email_confirm: true, user_metadata: { full_name: 'Тестова Клиентка' },
  });
  expect(userError).toBeNull();
  const { data: address, error: addressError } = await db.from('addresses').insert({
    user_id: user.user!.id, first_name: 'Тестова', last_name: 'Клиентка', phone: '0888111222',
    city: 'София', postal_code: '1000', street_address: 'ул. Тестова 99',
  }).select('id').single();
  expect(addressError).toBeNull();
  const { data: cycles, error: cycleError } = await db.from('delivery_cycles').upsert([
    { delivery_date: '2102-01-01', order_cutoff_at: '2101-12-20T12:00:00Z', title: 'Първа тестова доставка' },
    { delivery_date: '2102-02-01', order_cutoff_at: '2102-01-20T12:00:00Z', title: 'Втора тестова доставка' },
  ], { onConflict: 'delivery_date' }).select('id,delivery_date').order('delivery_date');
  expect(cycleError).toBeNull();
  await login(secondPage, staff.email);
  const refresh = await secondPage.request.patch(`/api/admin/delivery/${cycles![0].id}`, {
    data: { title: 'Първа тестова доставка' },
  });
  expect(refresh.status()).toBe(200);
  const { data: sub, error: subError } = await db.from('subscriptions').insert({
    user_id: user.user!.id, box_type: 'monthly-standard', frequency: 'monthly',
    wants_personalization: false, dietary: ['none'], default_address_id: address!.id,
    first_cycle_id: cycles![0].id, base_price_eur: 24.9, current_price_eur: 24.9,
  }).select('id').single();
  expect(subError).toBeNull();
  const generate = async (id: string) => {
    const response = await page.request.post('/api/admin/delivery/generate', {
      headers: { authorization: 'Bearer e2e-cron-secret' }, data: { cycleId: id },
    });
    expect(response.status()).toBe(200);
  };
  await generate(cycles![0].id);
  const { data: original, error: orderError } = await db.from('orders').select('*')
    .eq('subscription_id', sub!.id).eq('delivery_cycle_id', cycles![0].id).single();
  expect(orderError).toBeNull();
  expect(original).toMatchObject({ wants_personalization: false, dietary: ['none'] });
  await login(page, email);
  const updated = await page.request.patch(`/api/subscription/${sub!.id}`, {
    data: { action: 'update_preferences', preferences: { dietary: ['vegan'], sports: ['yoga'], additional_notes: 'Нови предпочитания' } },
  });
  expect(updated.status()).toBe(200);
  await generate(cycles![1].id);
  const { data: next, error: nextError } = await db.from('orders').select('*')
    .eq('subscription_id', sub!.id).eq('delivery_cycle_id', cycles![1].id).single();
  expect(nextError).toBeNull();
  expect(next).toMatchObject({
    wants_personalization: true, dietary: ['vegan'], sports: ['yoga'], additional_notes: 'Нови предпочитания',
  });
  const { data: unchanged } = await db.from('orders').select('*').eq('id', original!.id).single();
  expect(unchanged).toEqual(original);
  await generate(cycles![1].id);
  const { count } = await db.from('orders').select('id', { head: true, count: 'exact' })
    .eq('subscription_id', sub!.id).eq('delivery_cycle_id', cycles![1].id);
  expect(count).toBe(1);
});

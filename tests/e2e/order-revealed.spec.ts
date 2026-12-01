import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { confirmOrder, field, login, testDb } from './helpers';
import { staff } from './test-data';

for (const premium of [false, true]) {
  test(`revealed ${premium ? 'premium' : 'standard'} box has fixed contents and no personalization token`, async ({ page, secondPage }) => {
    const { data: cycle, error } = await testDb().from('delivery_cycles').upsert({
      delivery_date: premium ? '2101-05-02' : '2101-05-01', order_cutoff_at: '2101-04-20T12:00:00Z',
      status: 'delivered', is_revealed: true, title: 'Разкрита тестова кутия',
    }, { onConflict: 'delivery_date' }).select('id').single();
    expect(error).toBeNull();
    await login(secondPage, staff.email);
    const refresh = await secondPage.request.patch(`/api/admin/delivery/${cycle!.id}`, {
      data: { title: 'Разкрита тестова кутия' },
    });
    expect(refresh.status()).toBe(200);
    await page.goto(`/order?boxType=onetime-${premium ? 'premium' : 'standard'}&orderType=onetime-revealed&cycleId=${cycle!.id}`);
    await expect(page.getByRole('heading', { name: 'Данни за доставка' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Имаш ли хранителни ограничения?' })).toBeHidden();
    await page.getByRole('button', { name: 'Продължи като гост' }).click();
    await field(page, 'Име').fill('Тестова');
    await field(page, 'Фамилия').fill('Клиентка');
    await field(page, 'Имейл').fill(`revealed.${randomUUID()}@fitflow.test`);
    await field(page, 'Телефон', 0).fill('0888111222');
    await page.getByRole('button', { name: /До адрес/ }).click();
    await field(page, 'Име на получател').fill('Тестова');
    await field(page, 'Фамилия на получател').fill('Клиентка');
    await field(page, 'Телефон', 1).fill('0888111222');
    await field(page, 'Град').fill('София');
    await field(page, 'Пощенски код').fill('1000');
    await field(page, 'Адрес (улица, номер)').fill('ул. Тестова 99');
    await page.getByRole('button', { name: 'Напред', exact: true }).click();
    const number = await confirmOrder(page);
    const { data, error: orderError } = await testDb().from('orders')
      .select('order_type,delivery_cycle_id,wants_personalization,personalization_token')
      .eq('order_number', number).single();
    expect(orderError).toBeNull();
    expect(data).toMatchObject({
      order_type: 'onetime-revealed', delivery_cycle_id: cycle!.id,
      wants_personalization: false, personalization_token: null,
    });
    await expect(page.getByRole('button', { name: /персонализирай/ })).toBeHidden();
  });
}

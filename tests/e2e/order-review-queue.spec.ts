import { test, expect } from './fixtures';
import { login, testDb } from './helpers';
import { staff } from './test-data';
import { createCustomer, seedEditableOrder } from './order-edit-helpers';

async function staffId() {
  const { data } = await testDb().auth.admin.listUsers({ perPage: 1000 });
  return data.users.find((u) => u.email === staff.email)!.id;
}

async function seedChange(orderId: string, overrides: Record<string, unknown>) {
  const { data, error } = await testDb().from('order_changes').insert({
    order_id: orderId,
    change_type: 'contact',
    lines: [{ label: 'Телефон', old: '0888123456', new: '0899000111' }],
    author_type: 'guest',
    author_name: 'Гергана Гостева',
    author_email: 'gergana.gosteva@fitflow.test',
    ...overrides,
  }).select('id').single();
  expect(error).toBeNull();
  return data!.id as string;
}

test.describe('staff review of customer changes', () => {
  test('a guest cancellation is listed first, marked "Гост", filtered by type and reviewed', async ({ page }) => {
    const order = await seedEditableOrder({ status: 'cancelled' });
    const cancellationId = await seedChange(order.id, {
      change_type: 'cancellation', lines: [{ label: 'Статус', old: 'Изчакваща', new: 'Отказана' }],
      author_email: order.email,
    });
    const contactId = await seedChange(order.id, { author_email: order.email });
    await seedChange(order.id, { author_type: 'staff', author_name: 'Служител Тестов', author_user_id: await staffId(), change_type: 'notes' });

    await login(page, staff.email);
    await page.goto('/admin/orders/changes');

    const items = page.locator('li[data-change-type]');
    const types = await items.evaluateAll((els) => els.map((el) => el.getAttribute('data-change-type')));
    const firstOther = types.findIndex((t) => t !== 'cancellation');
    if (firstOther >= 0) expect(types.slice(firstOther)).not.toContain('cancellation');

    const mine = items.filter({ hasText: order.orderNumber });
    await expect(mine).toHaveCount(2);
    const cancellation = mine.filter({ hasText: `Отказана от гост: Гергана Гостева, ${order.email}` });
    await expect(cancellation).toHaveCount(1);
    await expect(cancellation.getByText('Гост', { exact: true })).toBeVisible();
    // Staff changes never wait for review.
    await expect(mine.filter({ hasText: 'Служител Тестов' })).toHaveCount(0);

    await page.getByRole('navigation', { name: 'Вид промяна' }).getByRole('link', { name: 'Контакт' }).click();
    await expect(page).toHaveURL(/type=contact/);
    await expect(page.locator('li[data-change-type]').filter({ hasText: order.orderNumber })).toHaveCount(1);
    await expect(page.locator('li[data-change-type="cancellation"]')).toHaveCount(0);

    await page.getByRole('navigation', { name: 'Вид промяна' }).getByRole('link', { name: 'Всички' }).click();
    await cancellation.getByRole('button', { name: 'Прегледано' }).click();
    await expect(page.locator('li[data-change-type]').filter({ hasText: `Отказана от гост: Гергана Гостева, ${order.email}` })).toHaveCount(0);

    const { data } = await testDb().from('order_changes').select('id, reviewed_at, reviewed_by').in('id', [cancellationId, contactId]);
    const byId = Object.fromEntries(data!.map((r) => [r.id, r]));
    expect(byId[cancellationId].reviewed_by).toBe(await staffId());
    expect(byId[cancellationId].reviewed_at).not.toBeNull();
    expect(byId[contactId].reviewed_at).toBeNull();

    await page.getByRole('link', { name: 'Прегледани', exact: true }).click();
    await expect(page.locator('li[data-change-type="cancellation"]').filter({ hasText: order.orderNumber }))
      .toContainText(`от ${staff.fullName}`);
  });

  test('orders with unreviewed changes carry a badge and the sidebar counts them', async ({ page }) => {
    const cancelled = await seedEditableOrder({ status: 'cancelled' });
    await seedChange(cancelled.id, { change_type: 'cancellation', lines: [] });
    const changed = await seedEditableOrder();
    await seedChange(changed.id, {});

    await login(page, staff.email);
    await page.goto('/admin/orders?cycleId=all');
    await expect(page.getByTestId('sidebar-cancellations')).toBeVisible();
    await expect(page.getByTestId('sidebar-changes')).toBeVisible();

    for (const [order, badge] of [[cancelled, 'Отказана от клиента'], [changed, 'Промени от клиента: 1']] as const) {
      await page.getByPlaceholder('Търси по номер, имейл, име...').fill(order.orderNumber);
      const searchResults = page.waitForURL((url) =>
        url.pathname === '/admin/orders' && url.searchParams.get('search') === order.orderNumber);
      await Promise.all([
        searchResults,
        page.getByRole('button', { name: 'Търси' }).click(),
      ]);
      const row = page.locator('tbody tr').filter({ hasText: order.orderNumber });
      await expect(row).toHaveCount(1);
      await expect(row.getByText(badge)).toBeVisible();
    }
  });

  test('only staff who may see orders can mark changes reviewed, and only once', async ({ page, secondPage }) => {
    const order = await seedEditableOrder();
    const id = await seedChange(order.id, {});

    const customer = await createCustomer('review.customer');
    await login(page, customer.email);
    expect([401, 403]).toContain((await page.request.post('/api/admin/order-changes/review', { data: { ids: [id] } })).status());

    const content = await createCustomer('review.content');
    await testDb().from('user_profiles').update({ user_type: 'staff', staff_role: 'content' }).eq('id', content.id);
    await login(secondPage, content.email);
    expect((await secondPage.request.post('/api/admin/order-changes/review', { data: { ids: [id] } })).status()).toBe(403);

    const { data: still } = await testDb().from('order_changes').select('reviewed_at').eq('id', id).single();
    expect(still!.reviewed_at).toBeNull();
  });

  test('a second review keeps the first reviewer', async ({ page }) => {
    const order = await seedEditableOrder();
    const id = await seedChange(order.id, {});
    await login(page, staff.email);

    expect((await page.request.post('/api/admin/order-changes/review', { data: { ids: ['not-a-uuid'] } })).status()).toBe(400);
    const first = await page.request.post('/api/admin/order-changes/review', { data: { ids: [id] } });
    expect(await first.json()).toMatchObject({ reviewed: 1 });
    const { data: before } = await testDb().from('order_changes').select('reviewed_at').eq('id', id).single();
    const second = await page.request.post('/api/admin/order-changes/review', { data: { ids: [id] } });
    expect(await second.json()).toMatchObject({ reviewed: 0 });
    const { data: after } = await testDb().from('order_changes').select('reviewed_at').eq('id', id).single();
    expect(after!.reviewed_at).toBe(before!.reviewed_at);
  });
});

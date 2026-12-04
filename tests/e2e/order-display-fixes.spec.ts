import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { login, testDb } from './helpers';
import { staff } from './test-data';
import { generateConfirmationEmail } from '../../lib/email/templates';

async function seedOrderWithoutPersonalization(dietaryOther: string, dietary: string[] = ['other']) {
  const { data, error } = await testDb().from('orders').insert({
    customer_first_name: 'Тестова',
    customer_last_name: 'Клиентка',
    customer_email: `display.${randomUUID()}@fitflow.test`,
    customer_phone: '0888111222',
    box_type: 'onetime-premium',
    status: 'pending',
    shipping_address: {
      first_name: 'Тестова', last_name: 'Клиентка', phone: '0888111222',
      city: 'София', postal_code: '1000', street_address: 'ул. Тестова 99',
    },
    wants_personalization: false,
    dietary,
    dietary_other: dietaryOther,
    size_upper: 'M',
    size_lower: 'L',
    sports: ['yoga'],
  }).select('id, order_number').single();
  expect(error).toBeNull();
  return { id: data!.id as string, orderNumber: data!.order_number as string };
}

test.describe('order display fixes', () => {
  test('the confirmation email escapes unknown dietary and size values when personalization is off', () => {
    const html = generateConfirmationEmail(
      {
        firstName: 'Тест',
        lastName: 'Клиент',
        email: 'escape@fitflow.test',
        boxType: 'onetime-premium',
        boxTypeDisplay: 'Премиум',
        wantsPersonalization: false,
        orderId: 'FF-000000-TEST',
        dietary: ['<b>x</b>', 'other'],
        dietaryOther: '<i>y</i>',
        sizeUpper: '<u>m</u>',
        sizeLower: '"><script>alert(1)</script>',
        hasPromoCode: false,
      },
      'order',
      { dietary: { other: 'Други' }, sizes: {} },
    );

    expect(html).toContain('Диетични предпочитания');
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).toContain('&lt;i&gt;y&lt;/i&gt;');
    expect(html).toContain('&lt;u&gt;m&lt;/u&gt;');
    expect(html).not.toContain('<b>x</b>');
    expect(html).not.toContain('<i>y</i>');
    expect(html).not.toContain('<u>m</u>');
    expect(html).not.toContain('<script>');
  });

  test('the simple confirmation email preview shows dietary and sizes without personalization', async ({ page }) => {
    await login(page, staff.email);
    const response = await page.request.get('/api/admin/email-preview?template=order-confirmation-simple');
    expect(response.status()).toBe(200);
    const html = await response.text();

    expect(html).toContain('Диетични предпочитания');
    expect(html).toContain('Без ядки');
    expect(html).toContain('Размер (горна част)');
    expect(html).toContain('Размер (долна част)');
    expect(html).toContain('Персонализация:</strong> Не');
    expect(html).not.toContain('Спортове:');
  });

  test('the order confirmation email preview with personalization still shows sports', async ({ page }) => {
    await login(page, staff.email);
    const response = await page.request.get('/api/admin/email-preview?template=order-confirmation');
    expect(response.status()).toBe(200);
    const html = await response.text();

    expect(html).toContain('Спортове:');
    expect(html).toContain('Вкусове:');
    expect(html).toContain('Диетични предпочитания');
    expect(html).toContain('Размер (горна част)');
    expect(html).toContain('Допълнителни бележки');
  });

  test('the admin order row shows dietary and sizes but hides sports when personalization is off', async ({ page }) => {
    const dietaryOther = `Без ядки ${randomUUID().slice(0, 8)}`;
    const order = await seedOrderWithoutPersonalization(dietaryOther);

    await login(page, staff.email);
    // The list defaults to the current delivery cycle; the seeded order has none.
    await page.goto('/admin/orders?cycleId=all');
    await page.getByPlaceholder('Търси по номер, имейл, име...').fill(order.orderNumber);
    await page.getByRole('button', { name: 'Търси' }).click();

    const row = page.locator('tbody tr').filter({ hasText: order.orderNumber });
    await expect(row).toHaveCount(1);
    await page.waitForLoadState('networkidle');
    await row.getByRole('button', { name: /Детайли/ }).click();
    await expect(row.getByRole('button', { name: /Скрий/ })).toBeVisible();

    const detail = page.locator('tbody tr').filter({ hasText: 'Без персонализация' });
    await expect(detail.getByText(dietaryOther)).toBeVisible();
    await expect(detail.getByText('Размер горна част')).toBeVisible();
    await expect(detail.getByText('Размер долна част')).toBeVisible();
    await expect(detail.getByText('Без персонализация')).toBeVisible();
    await expect(detail.getByText('Спортове', { exact: true })).toHaveCount(0);
  });

  test('the admin order row hides dietary other text when "other" is no longer selected', async ({ page }) => {
    const withdrawn = `Оттеглено ${randomUUID().slice(0, 8)}`;
    const order = await seedOrderWithoutPersonalization(withdrawn, ['vegan']);

    await login(page, staff.email);
    await page.goto('/admin/orders?cycleId=all');
    await page.getByPlaceholder('Търси по номер, имейл, име...').fill(order.orderNumber);
    await page.getByRole('button', { name: 'Търси' }).click();

    const row = page.locator('tbody tr').filter({ hasText: order.orderNumber });
    await expect(row).toHaveCount(1);
    await page.waitForLoadState('networkidle');
    await row.getByRole('button', { name: /Детайли/ }).click();
    await expect(row.getByRole('button', { name: /Скрий/ })).toBeVisible();

    const detail = page.locator('tbody tr').filter({ hasText: 'Без персонализация' });
    await expect(detail.getByText('Размер горна част')).toBeVisible();
    await expect(detail.getByText(withdrawn)).toHaveCount(0);
  });
});

import { test, expect } from './fixtures';
import { confirmOrder, fillOneTimeOrder, priceSummary, testDb } from './helpers';
import { promo } from './test-data';

/**
 * A visitor without an account orders a one-time box. The prices asserted here
 * come from the migrations: one-time standard box 29.90 €, delivery to an
 * address 7.00 €.
 */

test.describe('guest order', () => {
  test('a guest places a one-time order and is charged the listed price', async ({ page }) => {
    const email = 'gergana.gosteva@fitflow.test';

    await fillOneTimeOrder(page, { guestEmail: email });
    await expect(priceSummary(page)).toContainText(/Кутия:\s*29\.90 €/);
    await expect(priceSummary(page)).toContainText(/Доставка до адрес:\s*7\.00 €/);
    await expect(priceSummary(page)).toContainText(/Общо:\s*36\.90 €/);

    const orderNumber = await confirmOrder(page);

    const { data: order, error } = await testDb()
      .from('orders')
      .select('customer_email, box_type, user_id, promo_code, discount_percent, original_price_eur, final_price_eur, delivery_method, delivery_fee_eur')
      .eq('order_number', orderNumber)
      .single();
    expect(error).toBeNull();
    expect(order).toMatchObject({
      customer_email: email,
      box_type: 'onetime-standard',
      user_id: null,
      promo_code: null,
      delivery_method: 'address',
    });
    expect(Number(order!.original_price_eur)).toBe(29.9);
    expect(Number(order!.final_price_eur)).toBe(29.9);
    expect(Number(order!.delivery_fee_eur)).toBe(7);
  });

  test('a promo code from the link lowers the price shown and the price saved', async ({ page }) => {
    const email = 'petya.promova@fitflow.test';

    await page.goto(`/?promocode=${promo.code}`);
    await expect
      .poll(() => page.evaluate(() => sessionStorage.getItem('fitflow-order-storage') ?? ''))
      .toContain(promo.code);

    await fillOneTimeOrder(page, { guestEmail: email });
    await expect(priceSummary(page)).toContainText(/Отстъпка \(10%\):\s*-2\.99 €/);
    await expect(priceSummary(page)).toContainText(/Кутия:\s*26\.91 €/);
    await expect(priceSummary(page)).toContainText(/Общо:\s*33\.91 €/);

    const orderNumber = await confirmOrder(page);

    const { data: order, error } = await testDb()
      .from('orders')
      .select('promo_code, discount_percent, original_price_eur, final_price_eur, delivery_fee_eur')
      .eq('order_number', orderNumber)
      .single();
    expect(error).toBeNull();
    expect(order!.promo_code).toBe(promo.code);
    expect(Number(order!.discount_percent)).toBe(promo.discountPercent);
    expect(Number(order!.original_price_eur)).toBe(29.9);
    expect(Number(order!.final_price_eur)).toBe(26.91);
    expect(Number(order!.delivery_fee_eur)).toBe(7);
  });

  test('a guest can finish personalizing a one-time order from the thank-you page', async ({ page }) => {
    const email = `guest.personalized.${Date.now()}@fitflow.test`;

    await fillOneTimeOrder(page, { guestEmail: email });
    const orderNumber = await confirmOrder(page);
    const { data: order, error } = await testDb()
      .from('orders')
      .select('id, personalization_token')
      .eq('order_number', orderNumber)
      .single();

    expect(error).toBeNull();
    expect(order?.personalization_token).toBeTruthy();

    await page.getByRole('button', { name: /персонализирай/ }).click();
    await expect(page.getByRole('heading', { name: 'Промяна на предпочитания' })).toBeVisible();
    await page.getByRole('button', { name: 'Хранителен режим' }).click();
    await page.getByRole('button', { name: 'Веган', exact: true }).click();
    await page.getByRole('button', { name: 'Запази', exact: true }).click();
    await expect(page.getByText('Запазено!')).toBeVisible();

    const { data: updatedOrder, error: updateError } = await testDb()
      .from('orders')
      .select('dietary, personalization_token')
      .eq('id', order!.id)
      .single();
    expect(updateError).toBeNull();
    expect(updatedOrder).toMatchObject({ dietary: ['vegan'], personalization_token: null });
  });
});

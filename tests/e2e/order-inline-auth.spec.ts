import { createHash, randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { field, testDb } from './helpers';

for (const intent of ['register', 'login'] as const) {
  test(`inline ${intent} establishes a local session and completes subscription checkout`, async ({ page }) => {
    const email = `otp.${randomUUID()}@fitflow.test`;
    if (intent === 'login') {
      const { data: user, error } = await testDb().auth.admin.createUser({
        email, email_confirm: true, user_metadata: { full_name: 'Тестова Клиентка' },
      });
      expect(error).toBeNull();
      const { error: addressError } = await testDb().from('addresses').insert({
        user_id: user.user!.id, first_name: 'Тестова', last_name: 'Клиентка', phone: '0888111222',
        city: 'София', postal_code: '1000', street_address: 'ул. Тестова 99', is_default: true,
      });
      expect(addressError).toBeNull();
    }
    const otp = '123456';
    await page.route('**/api/auth/send-otp', async (route) => {
      const { error } = await testDb().from('email_otp_verifications').upsert({
        email, otp_hash: createHash('sha256').update(otp).digest('hex'),
        attempts: 0, expires_at: new Date(Date.now() + 600_000).toISOString(),
      });
      expect(error).toBeNull();
      await route.fulfill({ json: { success: true, expiresInSeconds: 600 } });
    });
    await page.goto('/order?boxType=monthly-standard');
    await page.getByText('Не', { exact: true }).click();
    if (intent === 'login') {
      await page.getByRole('button', { name: 'Вече имам акаунт', exact: true }).click();
    } else {
      await page.locator('#inline-auth-first').fill('Нова');
      await page.locator('#inline-auth-last').fill('Клиентка');
    }
    await page.locator('#inline-auth-email').fill(email);
    await page.getByRole('button', { name: 'Изпрати код за потвърждение' }).click();
    for (let i = 0; i < 6; i++) {
      await page.getByRole('textbox', { name: `Цифра ${i + 1} от 6`, exact: true }).fill('9');
    }
    await expect(page.getByText('Невалиден код.', { exact: true })).toBeVisible();
    for (let i = 0; i < 6; i++) {
      await page.getByRole('textbox', { name: `Цифра ${i + 1} от 6`, exact: true }).clear();
    }
    for (let i = 0; i < 6; i++) {
      await page.getByRole('textbox', { name: `Цифра ${i + 1} от 6`, exact: true }).fill(otp[i]);
    }
    await expect(page.getByText('Здравейте,', { exact: false })).toBeVisible();
    if (intent === 'register') {
      await page.getByRole('button', { name: /До адрес/ }).click();
      await field(page, 'Име на получател').fill('Тестова');
      await field(page, 'Фамилия на получател').fill('Клиентка');
      await field(page, 'Телефон').fill('0888111222');
      await field(page, 'Град').fill('София');
      await field(page, 'Пощенски код').fill('1000');
      await field(page, 'Адрес (улица, номер)').fill('ул. Тестова 99');
    }
    await page.getByRole('button', { name: 'Напред', exact: true }).click();
    const submitted = page.waitForResponse((response) =>
      new URL(response.url()).pathname === '/api/subscription' && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Потвърждавам поръчката' }).click();
    expect((await submitted).status()).toBe(201);
    await expect(page.getByRole('heading', { name: 'Абонаментът е активиран!' })).toBeVisible();
    const { data: usedOtp } = await testDb().from('email_otp_verifications').select('email')
      .eq('email', email).maybeSingle();
    expect(usedOtp).toBeNull();
  });
}

test('inline checkout reports blocked email transport', async ({ page }) => {
  await page.goto('/order?boxType=monthly-standard');
  await page.getByText('Не', { exact: true }).click();
  await page.locator('#inline-auth-first').fill('Тестова');
  await page.locator('#inline-auth-last').fill('Клиентка');
  await page.locator('#inline-auth-email').fill(`transport.${randomUUID()}@fitflow.test`);
  await page.getByRole('button', { name: 'Изпрати код за потвърждение' }).click();
  await expect(page.getByText('Неуспешно изпращане на имейл. Моля, опитайте по-късно.')).toBeVisible();
});

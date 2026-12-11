import type { Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { expect } from './fixtures';
import { localSupabase } from './env';
import { PASSWORD } from './test-data';

/** Service-role client for the local test database, for setting up and checking data. */
export function testDb() {
  const supabase = localSupabase();
  return createClient(supabase.url, supabase.secretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * The order form's inputs have no ids or names; each sits right after its
 * label. `nth` picks between labels with the same text, such as "Телефон".
 */
export function field(page: Page, label: string, nth = 0) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return page
    .locator('label')
    .filter({ hasText: new RegExp(`^${escaped}\\s*\\*?$`) })
    .nth(nth)
    .locator('xpath=following-sibling::*[self::input or self::textarea]');
}

export async function login(page: Page, email: string, password = PASSWORD) {
  await page.goto('/login');
  await page.getByRole('button', { name: 'Вход с парола' }).click();
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname === '/');
}

export interface Recipient {
  firstName: string;
  lastName: string;
  phone: string;
  city: string;
  postalCode: string;
  street: string;
}

export const defaultRecipient: Recipient = {
  firstName: 'Гергана',
  lastName: 'Гостева',
  phone: '0888123456',
  city: 'София',
  postalCode: '1000',
  street: 'ул. Тестова 1',
};

/** Types into an order form field and checks the value was kept. */
async function fillField(page: Page, label: string, value: string, nth = 0) {
  const input = field(page, label, nth);
  await input.fill(value);
  await expect(input).toHaveValue(value);
}

/**
 * The details step of the order flow: opens it with `open` (the click that leads
 * there), fills the contact and delivery address and goes on to the confirmation
 * step. Without `open`, navigates through a standard one-time order first.
 * Pass `guestEmail` when no one is logged in, and `notes` to type order notes.
 */
export async function fillDetailsStep(
  page: Page,
  options: {
    guestEmail?: string;
    recipient?: Recipient;
    open?: () => Promise<void>;
    /** The step is already open and a logged-in customer's saved addresses have already loaded */
    addressesAlreadyLoaded?: boolean;
    notes?: string;
  },
) {
  const recipient = options.recipient ?? defaultRecipient;
  const isGuest = Boolean(options.guestEmail);

  let savedAddressesLoaded: Promise<unknown> | null = null;
  if (options.open) {
    savedAddressesLoaded =
      isGuest || options.addressesAlreadyLoaded
        ? null
        : page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === '/api/address' && response.request().method() === 'GET',
        );
    await options.open();
  } else {
    await page.goto('/order');
    await page.getByRole('heading', { level: 3, name: 'Еднократна' }).waitFor();
    await page.getByRole('heading', { level: 4, name: 'Стандартна' }).nth(1).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Имаш ли хранителни ограничения?' })).toBeVisible();
    savedAddressesLoaded =
      isGuest || options.addressesAlreadyLoaded
        ? null
        : page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === '/api/address' && response.request().method() === 'GET',
        );
    await page.getByText('Не', { exact: true }).click();
  }
  await expect(page.getByRole('heading', { level: 2, name: 'Данни за доставка' })).toBeVisible();
  await savedAddressesLoaded;

  if (isGuest) {
    await page.getByRole('button', { name: 'Продължи като гост' }).click();
    await fillField(page, 'Име', recipient.firstName);
    await fillField(page, 'Фамилия', recipient.lastName);
    await fillField(page, 'Имейл', options.guestEmail!);
    await fillField(page, 'Телефон', recipient.phone, 0);
  }

  const usingSavedAddress = !isGuest
    && await page.getByRole('button', { name: 'промени', exact: true }).isVisible();
  if (!usingSavedAddress) {
    // A customer who has ordered before is offered their saved addresses instead of the empty form.
    const addNewAddress = page.getByRole('button', { name: '+ Добави нов адрес' });
    if (await addNewAddress.isVisible()) {
      await addNewAddress.click();
    }
    const addressDelivery = page.getByRole('button', { name: /До адрес/ });
    if (await addressDelivery.isVisible()) {
      await addressDelivery.click();
    }
    await expect(field(page, 'Град')).toBeVisible();

    // A guest's recipient is the contact, so only logged-in customers fill the recipient fields.
    if (!isGuest) {
      await fillField(page, 'Име на получател', recipient.firstName);
      await fillField(page, 'Фамилия на получател', recipient.lastName);
      await fillField(page, 'Телефон', recipient.phone, 0);
    }
    await fillField(page, 'Град', recipient.city);
    await fillField(page, 'Пощенски код', recipient.postalCode);
    await fillField(page, 'Адрес (улица, номер)', recipient.street);
  }
  if (options.notes !== undefined) await fillField(page, 'Бележки към поръчката', options.notes);
  await page.getByRole('button', { name: 'Напред' }).click();

  await expect(page.getByRole('heading', { level: 2, name: 'Преглед на поръчката' })).toBeVisible();
}

/**
 * Goes through the order steps for a one-time standard box delivered to an
 * address, and stops on the confirmation step. Pass `guestEmail` when no one
 * is logged in.
 */
export async function fillOneTimeOrder(
  page: Page,
  options: { guestEmail?: string; recipient?: Recipient } = {},
) {
  await fillDetailsStep(page, options);
}

/** The "Цена" card on the confirmation step. Labels and amounts are separate elements, so match with `\s*` between them. */
export function priceSummary(page: Page) {
  return page
    .locator('div')
    .filter({ has: page.getByRole('heading', { level: 3, name: 'Цена', exact: true }) })
    .last();
}

/** Confirms the order on the last step and returns the order number shown on the thank-you page. */
export async function confirmOrder(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Потвърждавам поръчката' }).click();
  // Creating the order and opening the thank-you page for the first time can be slow in dev mode.
  await expect(page.getByRole('heading', { level: 1, name: 'Благодарим за поръчката!' })).toBeVisible({
    timeout: 45_000,
  });

  const orderNumber = (await page.locator('p.font-mono').innerText()).trim();
  expect(orderNumber).not.toBe('');
  return orderNumber;
}

/**
 * Emails the app tried to send about an order. Outgoing email is blocked in
 * the tests, so each attempt is logged as failed; what counts is how many
 * were attempted, and to whom. Logging happens after the response, so wait
 * until `expected` rows are there and then a little longer for extra ones.
 */
export async function emailsAboutOrder(orderId: string, category: string, expected: number) {
  const read = async () => {
    const { data, error } = await testDb()
      .from('email_send_log')
      .select('recipient_email, subject')
      .eq('related_entity_id', orderId)
      .eq('email_category', category);
    expect(error).toBeNull();
    return data ?? [];
  };
  await expect.poll(async () => (await read()).length, { timeout: 10_000 }).toBeGreaterThanOrEqual(expected);
  await new Promise((resolve) => setTimeout(resolve, 500));
  return read();
}

/** Reads the confirmation link from the email the local auth service sent to `email`. */
export async function confirmationLinkFor(email: string): Promise<string> {
  const mailpit = localSupabase().mailpitUrl;
  const deadline = Date.now() + 15_000;

  while (Date.now() < deadline) {
    const search = await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
    const { messages } = (await search.json()) as { messages: { ID: string }[] };
    if (messages.length > 0) {
      const message = await fetch(`${mailpit}/api/v1/message/${messages[0].ID}`);
      const { HTML, Text } = (await message.json()) as { HTML: string; Text: string };
      const link = `${HTML} ${Text}`.match(/https?:\/\/[^\s"'<>)]+\/auth\/v1\/verify[^\s"'<>)]*/);
      if (link) return link[0].replace(/&amp;/g, '&');
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`No confirmation email for ${email} arrived in Mailpit.`);
}

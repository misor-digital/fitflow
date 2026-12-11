import { test, expect } from './fixtures';
import { login, testDb } from './helpers';
import { PASSWORD, staff } from './test-data';
import type { Page } from '@playwright/test';

const db = testDb();

function uniqueSuffix() {
  return `${Date.now()}${Math.floor(Math.random() * 1000)}`;
}

/** Creates an active category through the database, so the test does not depend on the seed. */
async function createCategory(name: string): Promise<string> {
  const { data, error } = await db.from('inventory_categories').insert({ name }).select('id').single();
  expect(error).toBeNull();
  return data!.id;
}

/** Removes what a test created: editions first (they hold the categories), then products and categories. */
async function cleanUp(slugs: string[], categoryIds: string[]) {
  for (const slug of slugs) await db.from('editions').delete().eq('slug', slug);
  for (const categoryId of categoryIds) {
    await db.from('inventory_products').delete().eq('category_id', categoryId);
    await db.from('inventory_categories').delete().eq('id', categoryId);
  }
}

/** Fills the name and slug of the new-edition form. */
async function fillBasics(page: Page, name: string, slug: string) {
  await page.getByLabel('Име', { exact: true }).fill(name);
  await page.getByLabel('Адрес (slug)').fill(slug);
}

test.describe('editions admin', () => {
  test('the list shows the seeded Christmas edition and the form shows the current box prices', async ({ page }) => {
    await login(page, staff.email);
    await page.goto('/admin');
    await expect(page.getByRole('link', { name: 'Специални кутии' })).toBeVisible();

    await page.goto('/admin/editions');
    const row = page.getByRole('row').filter({ hasText: 'Коледна кутия' });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('/box/special/koleda');
    await expect(row).toContainText('Избери сам, Остави избора на нас');
    await expect(row).toContainText('Стандартна, Премиум');
    await expect(row).toContainText('до 3 работни дни');
    await expect(row).toContainText('Коледен');
    await expect(row.getByText('Активна', { exact: true })).toBeVisible();

    const { data: prices } = await db
      .from('box_types')
      .select('id, price_eur')
      .in('id', ['onetime-standard', 'onetime-premium']);
    const price = (id: string) => `${Number(prices!.find((p) => p.id === id)!.price_eur).toFixed(2)} €`;

    await row.getByRole('link', { name: 'Коледна кутия' }).click();
    await expect(
      page.getByText(
        `Цената е като на еднократната кутия: Стандартна ${price('onetime-standard')}, Премиум ${price('onetime-premium')}.`,
      ),
    ).toBeVisible();
    await expect(page.getByRole('group', { name: 'Съдържание – Стандартна' }).getByTestId('slot-row')).toHaveCount(3);
    await expect(page.getByRole('group', { name: 'Съдържание – Премиум' }).getByTestId('slot-row')).toHaveCount(4);
  });

  test('archiving hides an edition, releases its reservations, and restores it inactive', async ({ page }) => {
    const unique = uniqueSuffix();
    const slug = `test-archive-${unique}`;
    const name = `Тест архив ${unique}`;
    const categoryId = await createCategory(`Тест категория архив ${unique}`);

    try {
      await login(page, staff.email);
      const created = await page.request.post('/api/admin/editions', {
        data: {
          slug,
          name,
          is_active: true,
          modes: ['self_pick'],
          tiers: ['standard'],
          slots: [{ tier: 'standard', category_id: categoryId, quantity: 1 }],
        },
      });
      expect(created.status()).toBe(201);
      const edition = (await created.json()).edition;

      const { data: product, error: productError } = await db
        .from('inventory_products')
        .insert({ category_id: categoryId, name: `Тест продукт архив ${unique}` })
        .select('id')
        .single();
      expect(productError).toBeNull();
      const { data: variant, error: variantError } = await db
        .from('inventory_variants')
        .insert({ product_id: product!.id, label: '' })
        .select('id')
        .single();
      expect(variantError).toBeNull();
      const { error: stockError } = await db.rpc('record_inventory_movement', {
        p_variant_id: variant!.id,
        p_delta: 1,
        p_reason: 'restock',
        p_note: 'тест',
        p_order_id: null,
        p_actor: null,
      });
      expect(stockError).toBeNull();
      const { data: editionRevision, error: revisionError } = await db
        .from('editions')
        .select('updated_at')
        .eq('id', edition.id)
        .single();
      expect(revisionError).toBeNull();
      const { error: reservationError } = await db.rpc('reserve_inventory', {
        p_token: `archive-test-${unique}`,
        p_edition_id: edition.id,
        p_tier: 'standard',
        p_size_upper: null,
        p_size_lower: null,
        p_edition_slots: [{ category_id: categoryId, category_name: 'Тест категория', quantity: 1, is_sized: false }],
        p_edition_product_ids: null,
        p_items: [{ variant_id: variant!.id, quantity: 1 }],
        p_expected_edition_updated_at: editionRevision!.updated_at,
        p_ttl_minutes: 15,
      });
      expect(reservationError).toBeNull();

      page.on('dialog', (dialog) => dialog.accept());
      await page.goto('/admin/editions');
      const row = page.getByRole('row').filter({ hasText: name });
      await row.getByRole('button', { name: 'Архивирай' }).click();
      await expect(row).toHaveCount(0);

      const { data: archived } = await db
        .from('editions')
        .select('is_active, archived_at')
        .eq('id', edition.id)
        .single();
      expect(archived?.is_active).toBe(false);
      expect(archived?.archived_at).not.toBeNull();

      const { data: reservation } = await db
        .from('inventory_reservations')
        .select('status')
        .eq('edition_id', edition.id)
        .single();
      expect(reservation?.status).toBe('released');
      expect((await page.request.get(`/api/editions/${slug}`)).status()).toBe(404);

      await page.getByRole('link', { name: 'Към архива' }).click();
      const archivedRow = page.getByRole('row').filter({ hasText: name });
      await expect(archivedRow.getByText('Архивирана')).toBeVisible();
      await archivedRow.getByRole('button', { name: 'Възстанови' }).click();
      await expect(archivedRow).toHaveCount(0);

      await page.getByRole('link', { name: 'Към списъка' }).click();
      const restoredRow = page.getByRole('row').filter({ hasText: name });
      await expect(restoredRow.getByText('Неактивна')).toBeVisible();
      const { data: restored } = await db
        .from('editions')
        .select('is_active, archived_at')
        .eq('id', edition.id)
        .single();
      expect(restored).toEqual({ is_active: false, archived_at: null });
    } finally {
      await cleanUp([slug], []);
      await db.from('inventory_categories').update({ is_active: false }).eq('id', categoryId);
    }
  });

  test('a warehouse account does not see the editions pages and is refused by the API', async ({ page }) => {
    const email = `editions.warehouse.${uniqueSuffix()}@fitflow.test`;
    const { data: created, error } = await db.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
    });
    if (error || !created.user) throw error ?? new Error('Could not create the warehouse account.');
    const userId = created.user.id;

    try {
      const { error: profileError } = await db
        .from('user_profiles')
        .update({ user_type: 'staff', staff_role: 'warehouse' })
        .eq('id', userId);
      expect(profileError).toBeNull();

      await login(page, email);
      await page.goto('/admin');
      await expect(page.getByRole('link', { name: 'Склад' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Специални кутии' })).toHaveCount(0);

      for (const path of ['/admin/editions', '/admin/editions/new']) {
        const response = await page.goto(path);
        expect(response?.status(), path).toBe(403);
      }

      expect((await page.request.get('/api/admin/editions')).status()).toBe(403);
      const created403 = await page.request.post('/api/admin/editions', {
        data: { slug: `test-${uniqueSuffix()}`, name: 'Нещо', modes: ['self_pick'], tiers: [], slots: [] },
      });
      expect(created403.status()).toBe(403);
      const messages403 = await page.request.put('/api/admin/editions/00000000-0000-4000-8000-000000000000/messages', {
        data: { messages: [] },
      });
      expect(messages403.status()).toBe(403);
    } finally {
      await db.auth.admin.deleteUser(userId);
    }
  });

  test('staff create an edition, see it inactive in the list and switch it on', async ({ page }) => {
    const unique = uniqueSuffix();
    const slug = `test-${unique}`;
    const name = `Тест кутия ${unique}`;
    const categoryName = `Тест категория ${unique}`;
    const categoryId = await createCategory(categoryName);

    try {
      await login(page, staff.email);
      await page.goto('/admin/editions');
      await expect(page.getByRole('heading', { level: 1, name: 'Специални кутии' })).toBeVisible();

      await page.getByRole('link', { name: '+ Нова специална кутия' }).click();
      await fillBasics(page, name, slug);
      await expect(page.getByText(`/box/special/${slug}`)).toBeVisible();

      await page.getByLabel('Стандартна', { exact: true }).check();
      const block = page.getByRole('group', { name: 'Съдържание – Стандартна' });
      await block.getByRole('button', { name: '+ Добави категория' }).click();
      await block.getByLabel('Категория').selectOption({ label: categoryName });
      await block.getByLabel('Брой').fill('2');
      await page.getByRole('button', { name: 'Запази', exact: true }).click();

      await page.waitForURL((url) => url.pathname === '/admin/editions');
      const row = page.getByRole('row').filter({ hasText: name });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(`/box/special/${slug}`);
      await expect(row).toContainText('Избери сам, Остави избора на нас');
      await expect(row).toContainText('до 3 работни дни');
      await expect(row.getByText('Неактивна', { exact: true })).toBeVisible();

      await row.getByRole('switch').click();
      await expect(row.getByText('Активна', { exact: true })).toBeVisible();
      const { data: active } = await db.from('editions').select('is_active').eq('slug', slug).single();
      expect(active!.is_active).toBe(true);

      await row.getByRole('switch').click();
      await expect(row.getByText('Неактивна', { exact: true })).toBeVisible();
      const { data: inactive } = await db.from('editions').select('is_active').eq('slug', slug).single();
      expect(inactive!.is_active).toBe(false);
    } finally {
      await cleanUp([slug], [categoryId]);
    }
  });

  test('saving without a box type, with a bad or a taken address, or with a tier without categories shows the reason', async ({
    page,
  }) => {
    const unique = uniqueSuffix();

    await login(page, staff.email);
    await page.goto('/admin/editions/new');
    await fillBasics(page, `Тест кутия ${unique}`, `test-${unique}`);
    await page.getByRole('button', { name: 'Запази', exact: true }).click();
    await expect(page.locator('form').getByRole('alert')).toHaveText('Изберете поне един вид кутия.');

    await page.getByLabel('Адрес (slug)').fill('Koleda 2');
    await page.getByRole('button', { name: 'Запази', exact: true }).click();
    await expect(page.locator('form').getByRole('alert')).toHaveText(
      'Адресът може да съдържа само малки латински букви, цифри и тирета.',
    );

    // `koleda` comes from the local seed data
    await page.getByLabel('Адрес (slug)').fill('koleda');
    await page.getByRole('button', { name: 'Запази', exact: true }).click();
    await expect(page.locator('form').getByRole('alert')).toHaveText('Вече има специална кутия с този адрес.');

    await page.getByLabel('Адрес (slug)').fill('mystery');
    await page.getByRole('button', { name: 'Запази', exact: true }).click();
    await expect(page.locator('form').getByRole('alert')).toHaveText('Вече има специална кутия с този адрес.');

    // Slugs kept for other pages and for the public edition API
    for (const reserved of ['active', 'special', 'current']) {
      await page.getByLabel('Адрес (slug)').fill(reserved);
      const response = page.waitForResponse(
        (r) => new URL(r.url()).pathname === '/api/admin/editions' && r.request().method() === 'POST',
      );
      await page.getByRole('button', { name: 'Запази', exact: true }).click();
      const result = await response;
      expect(result.status(), reserved).toBe(400);
      expect((await result.json()).error, reserved).toBe('Вече има специална кутия с този адрес.');
    }

    await page.getByLabel('Адрес (slug)').fill(`test-${unique}`);
    await page.getByLabel('Премиум', { exact: true }).check();
    await page.getByRole('button', { name: 'Запази', exact: true }).click();
    await expect(page.locator('form').getByRole('alert')).toHaveText('Добавете поне една категория за „Премиум“.');

    const { data } = await db.from('editions').select('id').eq('slug', `test-${unique}`);
    expect(data).toHaveLength(0);
  });

  test('editing replaces the slots, and a product outside the slot categories is refused', async ({ page }) => {
    const unique = uniqueSuffix();
    const slug = `test-${unique}`;
    const firstName = `Тест първа ${unique}`;
    const secondName = `Тест втора ${unique}`;
    const otherName = `Тест друга ${unique}`;
    const firstId = await createCategory(firstName);
    const secondId = await createCategory(secondName);
    const otherId = await createCategory(otherName);
    const { data: product } = await db
      .from('inventory_products')
      .insert({ category_id: otherId, name: `Тест продукт ${unique}` })
      .select('id, name')
      .single();

    try {
      await login(page, staff.email);
      await page.goto('/admin/editions/new');
      await fillBasics(page, `Тест кутия ${unique}`, slug);
      await page.getByLabel('Стандартна', { exact: true }).check();
      const block = page.getByRole('group', { name: 'Съдържание – Стандартна' });
      await block.getByRole('button', { name: '+ Добави категория' }).click();
      await block.getByLabel('Категория').selectOption({ label: firstName });
      await page.getByRole('button', { name: 'Запази', exact: true }).click();
      await page.waitForURL((url) => url.pathname === '/admin/editions');

      const { data: edition } = await db.from('editions').select('id').eq('slug', slug).single();
      const editionId = edition!.id;
      const { data: before } = await db.from('edition_slots').select('id, category_id').eq('edition_id', editionId);
      expect(before!.map((s) => s.category_id)).toEqual([firstId]);

      // Replace the only slot with another category
      await page.goto(`/admin/editions/${editionId}`);
      const editBlock = page.getByRole('group', { name: 'Съдържание – Стандартна' });
      await editBlock.getByRole('button', { name: 'Премахни' }).click();
      await editBlock.getByRole('button', { name: '+ Добави категория' }).click();
      await editBlock.getByLabel('Категория').selectOption({ label: secondName });
      await editBlock.getByLabel('Брой').fill('3');
      const saveResponse = page.waitForResponse(
        (r) => r.url().endsWith(`/api/admin/editions/${editionId}`) && r.request().method() === 'PATCH',
      );
      await page.getByRole('button', { name: 'Запази', exact: true }).click();
      expect((await saveResponse).status()).toBe(200);

      const { data: after } = await db
        .from('edition_slots')
        .select('id, category_id, quantity')
        .eq('edition_id', editionId);
      expect(after).toHaveLength(1);
      expect(after![0].category_id).toBe(secondId);
      expect(after![0].quantity).toBe(3);
      expect(after![0].id).not.toBe(before![0].id);

      // The limit list offers only products of the slot categories
      await expect(page.getByText(product!.name)).toHaveCount(0);

      // A direct request with a product from a category that is not in the slots
      const response = await page.request.patch(`/api/admin/editions/${editionId}`, {
        data: { product_ids: [product!.id] },
      });
      expect(response.status()).toBe(400);
      expect((await response.json()).error).toBe(`Продуктът „${product!.name}“ не е в категория от кутията.`);
      const { data: limited } = await db.from('edition_products').select('product_id').eq('edition_id', editionId);
      expect(limited).toHaveLength(0);
    } finally {
      await cleanUp([slug], [firstId, secondId, otherId]);
    }
  });

  test('customer messages are saved apart from the edition and checked', async ({ page }) => {
    const unique = uniqueSuffix();
    const slug = `test-msg-${unique}`;
    const categoryId = await createCategory(`Тест категория ${unique}`);
    const text = 'Възможна замяна на размер до 05.01.2027.';

    try {
      await login(page, staff.email);
      const created = await page.request.post('/api/admin/editions', {
        data: {
          slug,
          name: `Тест съобщения ${unique}`,
          modes: ['self_pick', 'staff_pick'],
          tiers: ['standard', 'premium'],
          slots: [
            { tier: 'standard', category_id: categoryId, quantity: 1 },
            { tier: 'premium', category_id: categoryId, quantity: 1 },
          ],
        },
      });
      expect(created.status()).toBe(201);
      const edition = (await created.json()).edition;
      const editionId: string = edition.id;
      const revision: string = edition.updated_at;

      await page.goto(`/admin/editions/${editionId}`);
      const messages = page.getByRole('region', { name: 'Съобщения към клиента' });
      await expect(messages.getByText('Няма съобщения.')).toBeVisible();

      // Every rule has its own reason
      await messages.getByRole('button', { name: '+ Добави съобщение' }).click();
      const first = messages.getByRole('group', { name: 'Съобщение 1' });
      await messages.getByRole('button', { name: 'Запази съобщенията' }).click();
      await expect(messages.getByRole('alert')).toHaveText('Въведете текст на съобщението.');
      await first.getByLabel('Текст').fill(text);
      await first.getByLabel('Стандартна').uncheck();
      await first.getByLabel('Премиум').uncheck();
      await messages.getByRole('button', { name: 'Запази съобщенията' }).click();
      await expect(messages.getByRole('alert')).toHaveText('Изберете поне един вид кутия за съобщението.');
      await first.getByLabel('Премиум').check();
      await first.getByLabel('Избери сам').uncheck();
      await first.getByLabel('Остави избора на нас').uncheck();
      await messages.getByRole('button', { name: 'Запази съобщенията' }).click();
      await expect(messages.getByRole('alert')).toHaveText('Изберете поне един начин на поръчка за съобщението.');
      await first.getByLabel('Избери сам').check();
      await first.getByLabel('Остави избора на нас').check();
      for (const place of ['На страницата на кутията', 'При поръчката', 'В имейла за потвърждение']) {
        await first.getByLabel(place).uncheck();
      }
      await messages.getByRole('button', { name: 'Запази съобщенията' }).click();
      await expect(messages.getByRole('alert')).toHaveText('Изберете къде да се показва съобщението.');
      const { data: none } = await db.from('edition_messages').select('id').eq('edition_id', editionId);
      expect(none).toHaveLength(0);

      for (const place of ['На страницата на кутията', 'При поръчката', 'В имейла за потвърждение']) {
        await first.getByLabel(place).check();
      }
      await messages.getByRole('button', { name: 'Запази съобщенията' }).click();
      await expect(messages.getByText('Съобщенията са запазени.')).toBeVisible();

      await page.reload();
      const reloaded = page.getByRole('region', { name: 'Съобщения към клиента' }).getByRole('group', { name: 'Съобщение 1' });
      await expect(reloaded.getByLabel('Текст')).toHaveValue(text);
      await expect(reloaded.getByLabel('Стандартна')).not.toBeChecked();
      await expect(reloaded.getByLabel('Премиум')).toBeChecked();
      await expect(reloaded.getByLabel('В имейла за потвърждение')).toBeChecked();

      // The edition itself did not change: customers mid-checkout are not refused
      const { data: after } = await db.from('editions').select('updated_at').eq('id', editionId).single();
      expect(Date.parse(after!.updated_at)).toBe(Date.parse(revision));

      // Limits the form does not let through
      const message = {
        body: text,
        tiers: ['premium'],
        modes: ['self_pick'],
        show_on_page: true,
        show_in_checkout: false,
        show_in_email: false,
      };
      const tooLong = await page.request.put(`/api/admin/editions/${editionId}/messages`, {
        data: { messages: [{ ...message, body: 'а'.repeat(1001) }] },
      });
      expect(tooLong.status()).toBe(400);
      expect((await tooLong.json()).error).toBe('Съобщението може да е до 1000 знака.');
      const tooMany = await page.request.put(`/api/admin/editions/${editionId}/messages`, {
        data: { messages: Array.from({ length: 11 }, () => message) },
      });
      expect(tooMany.status()).toBe(400);
      expect((await tooMany.json()).error).toBe('Може да има най-много 10 съобщения.');
      const { data: kept } = await db.from('edition_messages').select('body').eq('edition_id', editionId);
      expect(kept).toEqual([{ body: text }]);

      // Removing and saving deletes it
      await reloaded.getByRole('button', { name: 'Премахни' }).click();
      await page.getByRole('button', { name: 'Запази съобщенията' }).click();
      await expect(page.getByText('Съобщенията са запазени.')).toBeVisible();
      const { data: gone } = await db.from('edition_messages').select('id').eq('edition_id', editionId);
      expect(gone).toHaveLength(0);
    } finally {
      await cleanUp([slug], [categoryId]);
    }
  });

  test('a save or a switch based on an outdated copy is refused, and the database keeps the structure rules', async ({
    page,
  }) => {
    const unique = uniqueSuffix();
    const slug = `test-${unique}`;
    const bareSlug = `test-bare-${unique}`;
    const name = `Тест кутия ${unique}`;
    const categoryId = await createCategory(`Тест категория ${unique}`);

    try {
      await login(page, staff.email);
      const created = await page.request.post('/api/admin/editions', {
        data: {
          slug,
          name,
          modes: ['self_pick'],
          tiers: ['standard'],
          slots: [{ tier: 'standard', category_id: categoryId, quantity: 1 }],
        },
      });
      expect(created.status()).toBe(201);
      const edition = (await created.json()).edition;
      const editionId: string = edition.id;
      const firstVersion: string = edition.updated_at;

      // The form is open on the first version ...
      await page.goto(`/admin/editions/${editionId}`);
      await expect(page.getByLabel('Име', { exact: true })).toHaveValue(name);

      // ... and someone else switches the edition on
      const switchedOn = await page.request.patch(`/api/admin/editions/${editionId}/active`, {
        data: { active: true },
      });
      expect(switchedOn.status()).toBe(200);
      const secondVersion: string = (await switchedOn.json()).edition.updated_at;
      expect(secondVersion).not.toBe(firstVersion);

      // Saving an unrelated change from the old form is refused and does not switch it off again
      await page.getByLabel('Име', { exact: true }).fill(`${name} нова`);
      const saveResponse = page.waitForResponse(
        (r) => r.url().endsWith(`/api/admin/editions/${editionId}`) && r.request().method() === 'PATCH',
      );
      await page.getByRole('button', { name: 'Запази', exact: true }).click();
      expect((await saveResponse).status()).toBe(409);
      await expect(page.locator('form').getByRole('alert')).toHaveText(
        'Специалната кутия е променена от друг служител. Презаредете страницата.',
      );
      const { data: afterForm } = await db.from('editions').select('name, is_active').eq('slug', slug).single();
      expect(afterForm).toEqual({ name, is_active: true });

      // The same through the API: an outdated version is refused for edits and for the switch
      const staleEdit = await page.request.patch(`/api/admin/editions/${editionId}`, {
        data: { name: 'Друго име', expectedUpdatedAt: firstVersion },
      });
      expect(staleEdit.status()).toBe(409);
      const staleSwitch = await page.request.patch(`/api/admin/editions/${editionId}/active`, {
        data: { active: false, expectedUpdatedAt: firstVersion },
      });
      expect(staleSwitch.status()).toBe(409);
      const badVersion = await page.request.patch(`/api/admin/editions/${editionId}`, {
        data: { name: 'Друго име', expectedUpdatedAt: 'вчера' },
      });
      expect(badVersion.status()).toBe(400);
      const { data: untouched } = await db.from('editions').select('name, is_active').eq('slug', slug).single();
      expect(untouched).toEqual({ name, is_active: true });

      // The current version is accepted, and a field that was not sent keeps its value
      const accepted = await page.request.patch(`/api/admin/editions/${editionId}`, {
        data: { sort_order: 5, expectedUpdatedAt: secondVersion },
      });
      expect(accepted.status()).toBe(200);
      // The response is the committed state and version of this very write
      const acceptedEdition = (await accepted.json()).edition;
      const { data: committed } = await db
        .from('editions')
        .select('is_active, sort_order, updated_at')
        .eq('slug', slug)
        .single();
      expect(acceptedEdition.is_active).toBe(committed!.is_active);
      expect(acceptedEdition.sort_order).toBe(5);
      expect(Date.parse(acceptedEdition.updated_at)).toBe(Date.parse(committed!.updated_at));
      expect(acceptedEdition.slots).toHaveLength(1);

      // Timestamps that cannot exist are a 400, not a server error
      for (const impossible of [
        '2026-13-01T10:00:00.000000+00:00',
        '2026-02-30T10:00:00.000000+00:00',
        '2026-12-01T25:00:00.000000+00:00',
        '2026-12-01T10:61:00.000000+00:00',
        '2026-12-01T10:00:00.000000+99:00',
      ]) {
        const bad = await page.request.patch(`/api/admin/editions/${editionId}`, {
          data: { sort_order: 7, expectedUpdatedAt: impossible },
        });
        expect(bad.status(), impossible).toBe(400);
        const badSwitch = await page.request.patch(`/api/admin/editions/${editionId}/active`, {
          data: { active: false, expectedUpdatedAt: impossible },
        });
        expect(badSwitch.status(), impossible).toBe(400);
      }
      const { data: merged } = await db
        .from('editions')
        .select('name, is_active, sort_order')
        .eq('slug', slug)
        .single();
      expect(merged).toEqual({ name, is_active: true, sort_order: 5 });
      const { data: slots } = await db.from('edition_slots').select('id').eq('edition_id', editionId);
      expect(slots).toHaveLength(1);

      // The version has moved on, so the same request cannot be repeated
      const repeated = await page.request.patch(`/api/admin/editions/${editionId}`, {
        data: { sort_order: 6, expectedUpdatedAt: secondVersion },
      });
      expect(repeated.status()).toBe(409);

      // The database refuses a tier without slots and slots of a tier that is not offered
      const noSlots = await db.rpc('save_edition', {
        p_id: editionId,
        p_fields: { tiers: ['standard', 'premium'] },
        p_slots: null,
        p_product_ids: null,
        p_expected_updated_at: null,
      });
      expect(noSlots.error?.message).toContain('TIER_WITHOUT_SLOTS:premium');
      const wrongTier = await db.rpc('save_edition', {
        p_id: editionId,
        p_fields: {},
        p_slots: [{ tier: 'premium', category_id: categoryId, quantity: 1 }],
        p_product_ids: null,
        p_expected_updated_at: null,
      });
      expect(wrongTier.error?.message).toContain('SLOT_TIER_NOT_ENABLED');
      const { data: stillSame } = await db.from('editions').select('tiers').eq('slug', slug).single();
      expect(stillSame!.tiers).toEqual(['standard']);

      // ... and it will not switch on an edition whose tier has no slots
      const { data: bare } = await db
        .from('editions')
        .insert({ slug: bareSlug, name: `${name} без съдържание`, modes: ['self_pick'], tiers: ['standard'] })
        .select('id')
        .single();
      const bareSwitch = await db.rpc('set_edition_active', {
        p_id: bare!.id,
        p_active: true,
        p_expected_updated_at: null,
      });
      expect(bareSwitch.error?.message).toContain('TIER_WITHOUT_SLOTS:standard');
      const bareViaApi = await page.request.patch(`/api/admin/editions/${bare!.id}/active`, {
        data: { active: true },
      });
      expect(bareViaApi.status()).toBe(400);
      expect((await bareViaApi.json()).error).toBe('Добавете поне една категория за „Стандартна“.');
    } finally {
      await cleanUp([slug, bareSlug], [categoryId]);
    }
  });

  test('an edition is read with its slots, category flags and product limit as one saved state', async ({ page }) => {
    const unique = uniqueSuffix();
    const slug = `test-${unique}`;
    const categoryName = `Тест категория ${unique}`;
    const categoryId = await createCategory(categoryName);
    const { data: product } = await db
      .from('inventory_products')
      .insert({ category_id: categoryId, name: `Тест продукт ${unique}` })
      .select('id')
      .single();

    try {
      await login(page, staff.email);
      const created = await page.request.post('/api/admin/editions', {
        data: {
          slug,
          name: `Тест кутия ${unique}`,
          modes: ['self_pick', 'staff_pick'],
          tiers: ['standard'],
          slots: [{ tier: 'standard', category_id: categoryId, quantity: 2 }],
          product_ids: [product!.id],
        },
      });
      expect(created.status()).toBe(201);

      const { data, error } = await db.rpc('get_editions_full', { p_slug: slug });
      expect(error).toBeNull();
      expect(data).toHaveLength(1);
      expect(data[0].product_ids).toEqual([product!.id]);
      expect(data[0].slots).toHaveLength(1);
      expect(data[0].slots[0]).toMatchObject({
        tier: 'standard',
        category_id: categoryId,
        quantity: 2,
        category_name: categoryName,
        is_sized: false,
        category_is_active: true,
      });

      // A category switched off later shows in the read; it does not change the edition
      await db.from('inventory_categories').update({ is_active: false }).eq('id', categoryId);
      const { data: afterOff } = await db.rpc('get_editions_full', { p_slug: slug });
      expect(afterOff[0].slots[0].category_is_active).toBe(false);
    } finally {
      await cleanUp([slug], [categoryId]);
    }
  });
});

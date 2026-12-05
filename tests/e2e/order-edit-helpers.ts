import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect } from './fixtures';
import { testDb } from './helpers';
import { PASSWORD } from './test-data';

/**
 * Shared set-up for the tests of changes after checkout: invented customers
 * and orders inserted straight into the local database, and the guest code
 * read back from it (outgoing email is blocked in the tests).
 */

export async function createCustomer(prefix: string, fullName = 'Тестова Клиентка') {
  const email = `${prefix}.${randomUUID()}@fitflow.test`;
  const { data, error } = await testDb().auth.admin.createUser({
    email, password: PASSWORD, email_confirm: true, user_metadata: { full_name: fullName },
  });
  expect(error).toBeNull();
  return { id: data.user!.id, email };
}

export interface SeededOrder {
  id: string;
  orderNumber: string;
  email: string;
}

export async function seedEditableOrder(overrides: Record<string, unknown> = {}): Promise<SeededOrder> {
  const email = (overrides.customer_email as string | undefined) ?? `edit.${randomUUID()}@fitflow.test`;
  const { data, error } = await testDb().from('orders').insert({
    customer_first_name: 'Гергана',
    customer_last_name: 'Гостева',
    customer_email: email,
    customer_phone: '0888123456',
    box_type: 'onetime-standard',
    status: 'pending',
    order_type: 'onetime-mystery',
    shipping_address: {
      first_name: 'Гергана', last_name: 'Гостева', phone: '0888123456',
      city: 'София', postal_code: '1000', street_address: 'ул. Тестова 1',
      delivery_method: 'address',
    },
    delivery_method: 'address',
    delivery_fee_eur: 7,
    wants_personalization: false,
    dietary: ['none'],
    final_price_eur: 29.9,
    original_price_eur: 29.9,
    ...overrides,
  }).select('id, order_number').single();
  expect(error).toBeNull();
  return { id: data!.id, orderNumber: data!.order_number, email };
}

export async function deliveryFee(method: string): Promise<number> {
  const { data } = await testDb().from('delivery_pricing').select('price_eur').eq('delivery_method', method).single();
  return Number(data!.price_eur);
}

/** The newest code emailed for an order. */
export async function latestGuestCode(orderId: string): Promise<string> {
  const { data, error } = await testDb().from('order_guest_codes')
    .select('code').eq('order_id', orderId).order('created_at', { ascending: false }).limit(1).single();
  expect(error).toBeNull();
  return data!.code;
}

/** Unlock a guest order in this browser through the API (code read from the database). */
export async function unlockGuestOrder(page: Page, order: SeededOrder) {
  const request = await page.request.post('/api/order/guest-access', {
    data: { orderNumber: order.orderNumber, email: order.email },
  });
  expect(request.status()).toBe(200);
  const verify = await page.request.post('/api/order/guest-access/verify', {
    data: { orderNumber: order.orderNumber, email: order.email, code: await latestGuestCode(order.id) },
  });
  expect(verify.status()).toBe(200);
}

export async function manageView(page: Page, orderNumber: string) {
  const response = await page.request.get(`/api/order/manage/${orderNumber}`);
  expect(response.status()).toBe(200);
  return (await response.json()).order as { updatedAt: string; [key: string]: unknown };
}

/** PATCH one section of the order, sending the version the customer saw. */
export async function patchOrder(
  page: Page,
  orderNumber: string,
  body: { section: string; values: Record<string, unknown>; dryRun?: boolean; applyToSubscription?: boolean },
) {
  const view = await manageView(page, orderNumber);
  return page.request.patch(`/api/order/manage/${orderNumber}`, {
    data: { ...body, expectedUpdatedAt: view.updatedAt },
  });
}

export async function changesOf(orderId: string) {
  const { data, error } = await testDb().from('order_changes')
    .select('*').eq('order_id', orderId).order('created_at');
  expect(error).toBeNull();
  return data ?? [];
}

/**
 * Emails sent when an order changes after checkout.
 * Each helper logs and swallows its own errors: a failed email never undoes
 * or blocks a saved change.
 */

import 'server-only';

import { sendTransactionalEmail } from '@/lib/email/brevo';
import { generateOtpVerificationEmail } from '@/lib/email/templates';
import { initializeEmailSystem } from '@/lib/data/email-init';
import {
  generateOrderUpdatedEmail,
  generateOrderCancelledEmail,
  generateOrderCancelledStaffEmail,
  ORDER_UPDATED_SUBJECT,
  ORDER_CANCELLED_SUBJECT,
  ORDER_CANCELLED_STAFF_SUBJECT,
  ORDER_EDIT_CODE_SUBJECT,
} from '@/lib/email/order-change-templates';
import { formatPriceEur } from '@/lib/catalog/format';
import type { OrderChangeLine, OrderRow } from '@/lib/supabase/types';

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://fitflow.bg';
const ADMIN_NOTIFICATION_EMAIL = process.env.ADMIN_EMAIL || 'admin@fitflow.bg';

/** Where the customer can see the order: their account, or tracking for guests. */
export function orderManageUrl(order: Pick<OrderRow, 'user_id' | 'order_number'>): string {
  return order.user_id
    ? `${SITE_URL}/account/orders/${encodeURIComponent(order.order_number)}`
    : `${SITE_URL}/order/track?order=${encodeURIComponent(order.order_number)}`;
}

/** Box price plus delivery fee, as paid on delivery. */
export function orderTotalLabel(order: Pick<OrderRow, 'final_price_eur' | 'delivery_fee_eur'>): string {
  return formatPriceEur(Number(order.final_price_eur ?? 0) + Number(order.delivery_fee_eur ?? 0));
}

function recipient(order: OrderRow) {
  return { email: order.customer_email, name: `${order.customer_first_name} ${order.customer_last_name}` };
}

export async function sendOrderUpdatedEmail(params: {
  order: OrderRow;
  lines: OrderChangeLine[];
  totalBefore: string;
  totalAfter: string;
  subscriptionNumber: string | null;
}): Promise<void> {
  try {
    initializeEmailSystem();
    const { order } = params;
    await sendTransactionalEmail({
      to: recipient(order),
      subject: ORDER_UPDATED_SUBJECT(order.order_number),
      htmlContent: generateOrderUpdatedEmail({
        customerName: order.customer_first_name,
        orderNumber: order.order_number,
        lines: params.lines,
        totalBefore: params.totalBefore,
        totalAfter: params.totalAfter,
        subscriptionNumber: params.subscriptionNumber,
        manageUrl: orderManageUrl(order),
      }),
      tags: ['order', 'order-updated'],
      category: 'order-updated',
      relatedEntityType: 'order',
      relatedEntityId: order.id,
    });
  } catch (err) {
    console.error('[EMAIL] order-updated failed:', err);
  }
}

export async function sendOrderCancelledEmails(params: {
  order: OrderRow;
  cancelledBy: 'customer' | 'staff';
  cancelledByLabel: string;
  boxTypeName: string;
}): Promise<void> {
  initializeEmailSystem();
  const { order } = params;

  const customer = sendTransactionalEmail({
    to: recipient(order),
    subject: ORDER_CANCELLED_SUBJECT(order.order_number),
    htmlContent: generateOrderCancelledEmail({
      customerName: order.customer_first_name,
      orderNumber: order.order_number,
      cancelledBy: params.cancelledBy,
      shopUrl: `${SITE_URL}/order`,
    }),
    tags: ['order', 'order-cancelled'],
    category: 'order-cancelled',
    relatedEntityType: 'order',
    relatedEntityId: order.id,
  });

  // Staff are alerted when a customer cancels; a staff cancellation is their own action.
  const staff = params.cancelledBy === 'customer'
    ? sendTransactionalEmail({
        to: { email: ADMIN_NOTIFICATION_EMAIL },
        subject: ORDER_CANCELLED_STAFF_SUBJECT(order.order_number),
        htmlContent: generateOrderCancelledStaffEmail({
          orderNumber: order.order_number,
          customerName: `${order.customer_first_name} ${order.customer_last_name}`,
          customerEmail: order.customer_email,
          cancelledByLabel: params.cancelledByLabel,
          boxTypeName: params.boxTypeName,
          totalLabel: orderTotalLabel(order),
          promoCode: order.promo_code,
          queueUrl: `${SITE_URL}/admin/orders/changes`,
        }),
        tags: ['order', 'order-cancelled-staff'],
        category: 'order-cancelled-staff',
        relatedEntityType: 'order',
        relatedEntityId: order.id,
      })
    : Promise.resolve();

  const results = await Promise.allSettled([customer, staff]);
  for (const result of results) {
    if (result.status === 'rejected') console.error('[EMAIL] order-cancelled failed:', result.reason);
  }
}

/** Email the one-time code a guest needs before changing or cancelling the order. */
export async function sendOrderEditCodeEmail(order: OrderRow, code: string): Promise<boolean> {
  try {
    initializeEmailSystem();
    const result = await sendTransactionalEmail({
      to: recipient(order),
      subject: ORDER_EDIT_CODE_SUBJECT(order.order_number),
      htmlContent: generateOtpVerificationEmail(code, order.customer_first_name),
      tags: ['order', 'order-edit-code'],
      category: 'order-edit-code',
      relatedEntityType: 'order',
      relatedEntityId: order.id,
    });
    return result.success;
  } catch (err) {
    console.error('[EMAIL] order-edit-code failed:', err);
    return false;
  }
}

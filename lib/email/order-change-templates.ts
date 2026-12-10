/**
 * Email templates for changes to an order after checkout:
 * - "order updated" to the customer (one per save, old and new values)
 * - cancellation confirmation to the customer
 * - cancellation alert to staff
 */

import { escapeHtml } from '@/lib/utils/sanitize';
import type { OrderChangeLine } from '@/lib/supabase/types';
import { EMAIL } from './constants';
import { wrapInEmailLayout, emailCtaButton, emailContactLine } from './layout';

export const ORDER_UPDATED_SUBJECT = (orderNumber: string) => `FitFlow - Поръчка ${orderNumber} е променена`;
export const ORDER_CANCELLED_SUBJECT = (orderNumber: string) => `FitFlow - Поръчка ${orderNumber} е отказана`;
export const ORDER_CANCELLED_STAFF_SUBJECT = (orderNumber: string) => `Отказана поръчка ${orderNumber}`;
export const ORDER_EDIT_CODE_SUBJECT = (orderNumber: string) => `FitFlow - Код за промяна на поръчка ${orderNumber}`;

export interface OrderUpdatedEmailParams {
  customerName: string;
  orderNumber: string;
  lines: OrderChangeLine[];
  /** Shown when the total changed (box + delivery). */
  totalBefore?: string | null;
  totalAfter?: string | null;
  /** Set when the same changes were also saved to the subscription. */
  subscriptionNumber?: string | null;
  manageUrl: string;
}

export interface OrderCancelledEmailParams {
  customerName: string;
  orderNumber: string;
  cancelledBy: 'customer' | 'staff';
  shopUrl: string;
}

export interface OrderCancelledStaffEmailParams {
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  /** e.g. "клиента (гост)" or "клиента" or the staff member's name */
  cancelledByLabel: string;
  boxTypeName: string;
  totalLabel: string;
  promoCode: string | null;
  queueUrl: string;
}

function changesTable(lines: OrderChangeLine[]): string {
  const rows = lines
    .map(
      (line) => `<tr>
        <td style="padding: 8px 12px; border-bottom: 1px solid #eee; font-weight: 600; color: ${EMAIL.colors.textHeading};">${escapeHtml(line.label)}</td>
        <td style="padding: 8px 12px; border-bottom: 1px solid #eee; color: ${EMAIL.colors.textMuted}; text-decoration: line-through;">${escapeHtml(line.old)}</td>
        <td style="padding: 8px 12px; border-bottom: 1px solid #eee; color: ${EMAIL.colors.textPrimary}; font-weight: 600;">${escapeHtml(line.new)}</td>
      </tr>`,
    )
    .join('\n');

  return `<table style="width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 14px;">
    <thead>
      <tr style="background-color: ${EMAIL.sections.delivery};">
        <th style="padding: 8px 12px; text-align: left; color: ${EMAIL.colors.textHeading};">Поле</th>
        <th style="padding: 8px 12px; text-align: left; color: ${EMAIL.colors.textHeading};">Преди</th>
        <th style="padding: 8px 12px; text-align: left; color: ${EMAIL.colors.textHeading};">Сега</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
    </tbody>
  </table>`;
}

export function generateOrderUpdatedEmail(params: OrderUpdatedEmailParams): string {
  const name = escapeHtml(params.customerName);
  const orderNumber = escapeHtml(params.orderNumber);

  const totalBlock =
    params.totalBefore && params.totalAfter && params.totalBefore !== params.totalAfter
      ? `<p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
    Новата сума за плащане при доставка е <strong>${escapeHtml(params.totalAfter)}</strong> (досега ${escapeHtml(params.totalBefore)}).
  </p>`
      : '';

  const subscriptionBlock = params.subscriptionNumber
    ? `<p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
    Същите промени са запазени и за абонамент <strong>${escapeHtml(params.subscriptionNumber)}</strong> и ще важат за следващите доставки.
  </p>`
    : '';

  const body = `
  <h2 style="color: ${EMAIL.colors.textHeading}; margin-top: 0; font-size: 24px;">
    Поръчката ти е променена ✏️
  </h2>
  <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
    Здравей, ${name}! Запазихме промените по поръчка <strong>${orderNumber}</strong>:
  </p>
  ${changesTable(params.lines)}
  ${totalBlock}
  ${subscriptionBlock}
  <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
    Ако не си правил/а тези промени, моля свържи се с нас незабавно.
  </p>
  ${emailCtaButton(params.manageUrl, 'Виж поръчката')}
  ${emailContactLine()}
`;
  return wrapInEmailLayout(body);
}

export function generateOrderCancelledEmail(params: OrderCancelledEmailParams): string {
  const name = escapeHtml(params.customerName);
  const orderNumber = escapeHtml(params.orderNumber);
  const reason =
    params.cancelledBy === 'customer'
      ? 'Отказахме поръчката по твое желание.'
      : 'Екипът на FitFlow отказа поръчката. Ако имаш въпроси, пиши ни.';

  const body = `
  <h2 style="color: ${EMAIL.colors.textHeading}; margin-top: 0; font-size: 24px;">
    Поръчката ти е отказана
  </h2>
  <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
    Здравей, ${name}! Поръчка <strong>${orderNumber}</strong> е отказана и няма да бъде изпратена.
  </p>
  <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
    ${reason} Не дължиш нищо по нея.
  </p>
  ${emailCtaButton(params.shopUrl, 'Направи нова поръчка')}
  ${emailContactLine()}
`;
  return wrapInEmailLayout(body);
}

export function generateOrderCancelledStaffEmail(params: OrderCancelledStaffEmailParams): string {
  const rows: [string, string][] = [
    ['Поръчка', params.orderNumber],
    ['Клиент', `${params.customerName}, ${params.customerEmail}`],
    ['Отказана от', params.cancelledByLabel],
    ['Кутия', params.boxTypeName],
    ['Сума', params.totalLabel],
    ['Промо код', params.promoCode ?? '—'],
  ];

  const body = `
  <h2 style="color: ${EMAIL.colors.textHeading}; margin-top: 0; font-size: 24px;">
    Отказана поръчка ${escapeHtml(params.orderNumber)}
  </h2>
  <table style="width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 14px;">
    ${rows
      .map(
        ([label, value]) => `<tr>
      <td style="padding: 8px 12px; border-bottom: 1px solid #eee; font-weight: 600; color: ${EMAIL.colors.textHeading};">${escapeHtml(label)}</td>
      <td style="padding: 8px 12px; border-bottom: 1px solid #eee; color: ${EMAIL.colors.textPrimary};">${escapeHtml(value)}</td>
    </tr>`,
      )
      .join('\n')}
  </table>
  ${emailCtaButton(params.queueUrl, 'Към промените по поръчки')}
`;
  return wrapInEmailLayout(body);
}

/**
 * Email templates for FitFlow transactional emails
 * These are inline HTML templates. For production, consider using Brevo's template editor.
 * 
 * NOTE: Labels must be fetched from the database via lib/data/catalog.ts
 * and passed to email generation functions. No hardcoded fallbacks.
 */

import type { ConfirmationEmailData } from './types';
import {
  formatPriceEur,
  formatSavings,
} from '@/lib/catalog';
import { escapeHtml } from '@/lib/utils/sanitize';
import { getLabelOrKey } from '@/lib/utils/labels';
import { formatDateShort, formatDateLong } from '@/lib/utils/date';
import { EMAIL } from './constants';
import { wrapInEmailLayout, emailCtaButton, emailContactLine } from './layout';

// ============================================================================
// Safe Price Formatting (email-specific)
// ============================================================================

/** Format EUR price for emails; shows placeholder when unavailable */
function safePriceEur(eur: number | null | undefined): string {
  if (eur == null) return '—';
  return formatPriceEur(eur);
}

/** Format savings for emails; empty when unavailable */
function safeSavings(eur: number | null | undefined): string {
  if (eur == null || eur <= 0) return '';
  return formatSavings(eur);
}

// ============================================================================
// Label Map Type
// ============================================================================

/**
 * A map of IDs to display labels
 */
export type LabelMap = Record<string, string>;

/**
 * All label maps needed for email generation
 */
export interface EmailLabelMaps {
  boxTypes: LabelMap;
  sports: LabelMap;
  flavors: LabelMap;
  dietary: LabelMap;
  colors: LabelMap;
  contents: LabelMap;
  sizes: LabelMap;
}

// ============================================================================
// Utility: Format options with "other" value
// ============================================================================

/**
 * Format a list of options with "other" value appended if present
 * @param options - Array of option IDs
 * @param otherValue - The custom "other" value
 * @param labelMap - Map of option IDs to labels
 * @returns Formatted string with labels and optional "other" value
 */
export function formatOptionsWithOther(
  options: string[],
  otherValue: string | undefined,
  labelMap: LabelMap
): string {
  const labels = options.map(opt => getLabelOrKey(labelMap, opt));
  const result = labels.join(', ');
  
  if (options.includes('other') && otherValue?.trim()) {
    return `${result} (${escapeHtml(otherValue)})`;
  }
  
  return result;
}

// ============================================================================
// Label Lookup Functions
// These require label maps to be passed in - no hardcoded fallbacks
// ============================================================================

/**
 * Map an array of IDs to display names using a label map
 */
function mapToDisplayNames(items: string[], labelMap: LabelMap): string[] {
  return items.map(item => getLabelOrKey(labelMap, item));
}

function printOtherOption(array: string[] | undefined, otherValue: string | undefined): string {
  if (array?.includes('other') && otherValue) {
    return ` (${escapeHtml(otherValue)})`;
  }

  return '';
}

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/**
 * Generate color swatches HTML for email
 */
function generateColorSwatchesHtml(colors: string[], colorLabels: LabelMap): string {
  if (!colors || colors.length === 0) return '';
  
  // Catalog colours are stored as #RRGGBB. The submitted value is not restricted, so
  // anything else is skipped rather than written into the inline style.
  const swatches = colors.filter(color => HEX_COLOR_PATTERN.test(color)).map(color => {
    const colorName = escapeHtml(getLabelOrKey(colorLabels, color));
    const borderStyle = color.toUpperCase() === '#FFFFFF' ? 'border: 1px solid #e0e0e0;' : '';
    return `<span title="${colorName}" style="display: inline-block; width: 24px; height: 24px; background-color: ${color}; border-radius: 4px; margin-right: 6px; ${borderStyle}"></span>`;
  }).join('');

  if (!swatches) return '';
  
  return `<p style="margin: 5px 0;"><strong>Любими цветове:</strong></p><p style="margin: 5px 0;">${swatches}</p>`;
}

/**
 * Generate delivery info section HTML for email
 */
function generateDeliverySection(data: ConfirmationEmailData): string {
  if (!data.deliveryMethod) return '';

  let addressHtml = '';

  if (data.deliveryMethod === 'speedy_office' || data.deliveryMethod === 'speedy_automat') {
    const methodLabel = data.deliveryMethod === 'speedy_automat' ? 'До автомат на Speedy' : 'До офис на Speedy';
    const locationLabel = data.deliveryMethod === 'speedy_automat' ? 'Автомат' : 'Офис';
    addressHtml = `
      <p style="margin: 5px 0;"><strong>Метод на доставка:</strong> ${methodLabel}</p>
      ${data.speedyOfficeName ? `<p style="margin: 5px 0;"><strong>${locationLabel}:</strong> ${escapeHtml(data.speedyOfficeName)}</p>` : ''}
      ${data.speedyOfficeAddress ? `<p style="margin: 5px 0; color: ${EMAIL.colors.textMutedAlt}; font-size: 14px;">${escapeHtml(data.speedyOfficeAddress)}</p>` : ''}
    `;
  } else {
    const addr = data.shippingAddress;
    if (addr) {
      const parts: string[] = [];
      if (addr.streetAddress) parts.push(escapeHtml(addr.streetAddress));
      if (addr.buildingEntrance) parts.push(`Вход ${escapeHtml(addr.buildingEntrance)}`);
      if (addr.floor) parts.push(`ет. ${escapeHtml(addr.floor)}`);
      if (addr.apartment) parts.push(`ап. ${escapeHtml(addr.apartment)}`);
      const line1 = parts.join(', ');
      const line2 = `${addr.postalCode ? escapeHtml(addr.postalCode) : ''} ${addr.city ? escapeHtml(addr.city) : ''}`.trim();

      addressHtml = `
        <p style="margin: 5px 0;"><strong>Метод на доставка:</strong> Доставка до адрес</p>
        ${line1 ? `<p style="margin: 5px 0;">${line1}</p>` : ''}
        ${line2 ? `<p style="margin: 5px 0;">${line2}</p>` : ''}
      `;
    }
  }

  const recipient = data.shippingAddress;
  const recipientHtml = recipient ? `
    ${recipient.firstName ? `<p style="margin: 5px 0;"><strong>Получател:</strong> ${escapeHtml(`${recipient.firstName} ${recipient.lastName}`.trim())}</p>` : ''}
    ${recipient.phone ? `<p style="margin: 5px 0;"><strong>Телефон:</strong> ${escapeHtml(recipient.phone)}</p>` : ''}
  ` : '';

  const notesHtml = recipient?.deliveryNotes
    ? `<p style="margin: 5px 0; color: ${EMAIL.colors.textMutedAlt}; font-size: 14px;"><strong>Бележки:</strong> ${escapeHtml(recipient.deliveryNotes)}</p>`
    : '';

  return `
    <div style="background-color: ${EMAIL.sections.delivery}; padding: 20px; border-radius: 8px; margin: 20px 0;">
      <h3 style="color: ${EMAIL.colors.textHeading}; margin-top: 0;">🚚 Данни за доставка</h3>
      ${recipientHtml}
      ${data.deliveryDate && !data.isImmediate ? `<p style="margin: 5px 0;"><strong>Дата на доставка:</strong> ${formatDateLong(data.deliveryDate)}</p>` : ''}
      <p style="margin: 5px 0;"><strong>Цена:</strong> ${data.deliveryFeeEur != null && data.deliveryFeeEur > 0 ? safePriceEur(data.deliveryFeeEur) : 'Безплатна'}</p>
      ${addressHtml}
      ${notesHtml}
    </div>
  `;
}

/**
 * Generate promo code section HTML for email
 */
function generatePromoCodeSection(data: ConfirmationEmailData): string {
  if (!data.hasPromoCode) return '';

  return `
    <div style="background-color: ${EMAIL.sections.promoBg}; border: 1px solid ${EMAIL.sections.promoBorder}; padding: 15px; border-radius: 8px; margin: 15px 0;">
      <p style="margin: 0 0 10px 0; color: ${EMAIL.sections.promoText}; font-weight: bold;">
        ✅ Промо код ${data.promoCode} е приложен – ${data.discountPercent}% отстъпка
      </p>
      <p style="margin: 5px 0; color: ${EMAIL.sections.promoText};">
        <span style="text-decoration: line-through; color: ${EMAIL.colors.textMutedAlt};">${safePriceEur(data.originalPriceEur)}</span>
        &nbsp;→&nbsp;
        <strong>${safePriceEur(data.finalPriceEur)}</strong>
      </p>
      <p style="margin: 5px 0 0 0; color: ${EMAIL.sections.promoText}; font-size: 14px;">
        ${safeSavings(data.discountAmountEur)}
      </p>
    </div>
  `;
}

/**
 * One item of an immediate box: "{product} – {variant} ({size}) ×{quantity}".
 * Empty parts are left out, and so is "×1".
 */
function formatBoxItemLine(item: NonNullable<ConfirmationEmailData['boxItems']>[number]): string {
  let line = escapeHtml(item.productName);
  if (item.variantLabel) line += ` – ${escapeHtml(item.variantLabel)}`;
  if (item.size) line += ` (${escapeHtml(item.size)})`;
  if (item.quantity > 1) line += ` ×${item.quantity}`;
  return line;
}

/**
 * "🎁 Съдържание на кутията" section of an immediate order: the chosen items, or
 * a note that staff choose them. Empty when there is nothing to show.
 */
function generateBoxContentsSection(data: ConfirmationEmailData, sizeLabels: Record<string, string> = {}): string {
  if (!data.isImmediate) return '';

  let contents = '';
  if (data.staffPicks) {
    // The customer's sizes help to see the box is made for them; staff only pick garments in these sizes
    const sizeLines = [
      data.sizeUpper
        ? `<p style="margin: 5px 0;"><strong>Размер (горна част):</strong> ${escapeHtml(sizeLabels[data.sizeUpper] ?? data.sizeUpper)}</p>`
        : '',
      data.sizeLower
        ? `<p style="margin: 5px 0;"><strong>Размер (долна част):</strong> ${escapeHtml(sizeLabels[data.sizeLower] ?? data.sizeLower)}</p>`
        : '',
    ].join('');
    contents = `<p style="margin: 5px 0;">Ще подберем продуктите специално за теб.</p>${sizeLines}`;
  } else if (data.boxItems?.length) {
    contents = data.boxItems
      .map((item) => `<p style="margin: 5px 0;">${formatBoxItemLine(item)}</p>`)
      .join('');
  }
  if (!contents) return '';

  return `
    <div style="background-color: ${EMAIL.sections.personalization}; padding: 20px; border-radius: 8px; margin: 20px 0;">
      <h3 style="color: ${EMAIL.colors.textHeading}; margin-top: 0;">🎁 Съдържание на кутията</h3>
      ${contents}
    </div>
  `;
}

/**
 * Generate confirmation email HTML
 * Unified template for both legacy conversion and standard order confirmation emails.
 * 
 * @param data - Confirmation email data
 * @param emailType - 'legacy' includes free delivery banner; 'order' is standard
 * @param labels - Label maps fetched from database (optional for backward compatibility)
 */
export function generateConfirmationEmail(
  data: ConfirmationEmailData,
  emailType: 'legacy' | 'order' = 'order',
  labels?: Partial<EmailLabelMaps>
): string {
  // Use provided labels or empty maps (will fall back to raw IDs)
  const sportLabels = labels?.sports ?? {};
  const flavorLabels = labels?.flavors ?? {};
  const dietaryLabels = labels?.dietary ?? {};
  const colorLabels = labels?.colors ?? {};

  // Convert raw values to display names. Labels fall back to the raw value when the
  // catalog has no match, and the raw value can be browser-supplied, so every display
  // name is HTML-escaped here.
  // Saved rows can hold non-string entries (the database allows null array elements), so
  // only string entries and non-empty string fields are used.
  const stringsOnly = (items: unknown): string[] =>
    Array.isArray(items) ? items.filter((item): item is string => typeof item === 'string') : [];
  const textOrEmpty = (value: unknown): string =>
    typeof value === 'string' ? value : '';
  const sports = stringsOnly(data.sports);
  const flavors = stringsOnly(data.flavors);
  const colors = stringsOnly(data.colors);
  const dietary = stringsOnly(data.dietary);
  const sportOther = textOrEmpty(data.sportOther);
  const flavorOther = textOrEmpty(data.flavorOther);
  const dietaryOther = textOrEmpty(data.dietaryOther);
  const sizeUpper = textOrEmpty(data.sizeUpper);
  const sizeLower = textOrEmpty(data.sizeLower);
  const additionalNotes = textOrEmpty(data.additionalNotes);

  const toSafeDisplay = (items: string[], labelMap: LabelMap): string[] =>
    mapToDisplayNames(items, labelMap).map(escapeHtml);
  const sportsDisplay = toSafeDisplay(sports, sportLabels);
  const flavorsDisplay = toSafeDisplay(flavors, flavorLabels);
  const dietaryDisplay = toSafeDisplay(dietary, dietaryLabels);
  const sizeUpperDisplay = sizeUpper ? escapeHtml(getLabelOrKey(labels?.sizes ?? {}, sizeUpper)) : '';
  const sizeLowerDisplay = sizeLower ? escapeHtml(getLabelOrKey(labels?.sizes ?? {}, sizeLower)) : '';

  // Sports, colours and flavours are shown only when the customer asked for personalization.
  // Dietary, sizes and notes are order data and are always shown when present.
  const preferenceLines = [
    data.wantsPersonalization && sportsDisplay.length
      ? `<p><strong>Спортове:</strong> ${sportsDisplay.join(', ')}  ${printOtherOption(sports, sportOther)}</p>`
      : '',
    data.wantsPersonalization && colors.length ? generateColorSwatchesHtml(colors, colorLabels) : '',
    data.wantsPersonalization && flavorsDisplay.length
      ? `<p><strong>Вкусове:</strong> ${flavorsDisplay.join(', ')}  ${printOtherOption(flavors, flavorOther)}</p>`
      : '',
    sizeUpper ? `<p><strong>Размер (горна част):</strong> ${sizeUpperDisplay}</p>` : '',
    sizeLower ? `<p><strong>Размер (долна част):</strong> ${sizeLowerDisplay}</p>` : '',
    dietaryDisplay.length
      ? `<p><strong>Диетични предпочитания:</strong> ${dietaryDisplay.join(', ')}  ${printOtherOption(dietary, dietaryOther)}</p>`
      : '',
    additionalNotes ? `<p><strong>Допълнителни бележки:</strong> ${escapeHtml(additionalNotes)}</p>` : '',
  ].filter(Boolean);

  const personalizationSection = !data.isImmediate && preferenceLines.length > 0
    ? `
      <div style="background-color: ${EMAIL.sections.personalization}; padding: 20px; border-radius: 8px; margin: 20px 0;">
        <h3 style="color: ${EMAIL.colors.textHeading}; margin-top: 0;">🎯 Твоите предпочитания</h3>
        ${preferenceLines.join('\n        ')}
      </div>
    `
    : '';

  // Generate promo code section if applicable
  const promoCodeSection = generatePromoCodeSection(data);

  // Copy differences between legacy and order emails
  const confirmationText = 'Твоята поръчка беше успешно регистрирана! Благодарим ти, че избра FitFlow.';

  const freeDeliveryBanner = emailType === 'legacy'
    ? `
            <!-- Free Delivery Banner -->
            <div style="background-color: ${EMAIL.sections.freeDeliveryBg}; border: 2px solid ${EMAIL.sections.freeDeliveryBorder}; padding: 15px 20px; border-radius: 8px; margin: 20px 0; text-align: center;">
              <p style="margin: 0; color: ${EMAIL.sections.freeDeliveryText}; font-size: 18px; font-weight: bold;">
                🚚 Безплатна доставка за твоята първа кутия!
              </p>
            </div>
    `
    : '';

  // Immediate orders (special boxes) ship on their own: the box line names the
  // special box, "Доставка" replaces the cycle line, and there is no personalization
  const boxLabel = data.isImmediate && data.editionName
    ? `${escapeHtml(data.editionName)} – ${data.boxTypeDisplay}`
    : data.boxTypeDisplay;

  const deliveryPromiseText = [
    data.deliveryPromise ? escapeHtml(data.deliveryPromise) : '',
    data.deliverByDate ? `(до ${formatDateLong(data.deliverByDate)})` : '',
  ].filter(Boolean).join(' ');

  const editionMessageLines = data.isImmediate
    ? (data.editionMessages ?? [])
        .map((body) => `<p style="margin: 10px 0 5px; font-weight: bold;">${escapeHtml(body).replace(/\r?\n/g, '<br>')}</p>`)
        .join('')
    : '';

  const cycleAndPersonalizationLines = data.isImmediate
    ? `${deliveryPromiseText ? `<p style="margin: 5px 0;"><strong>Доставка:</strong> ${deliveryPromiseText}</p>` : ''}
              ${data.comment ? `<p style="margin: 5px 0;"><strong>Коментар:</strong> ${escapeHtml(data.comment)}</p>` : ''}${editionMessageLines}`
    : `<p style="margin: 5px 0;"><strong>Цикъл:</strong> ${data.deliveryCycleName ? escapeHtml(data.deliveryCycleName) : 'следващия цикъл на доставка'}</p>
              <p style="margin: 5px 0;"><strong>Персонализация:</strong> ${data.wantsPersonalization ? 'Да' : 'Не'}</p>`;

  const bodyHtml = `
            <h2 style="color: ${EMAIL.colors.textHeading}; margin-top: 0; font-size: 24px;">
              Благодарим ти, ${escapeHtml(data.firstName)}!
            </h2>
            
            <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
              ${confirmationText}
            </p>
            
            ${freeDeliveryBanner}
            
            <!-- Order Details -->
            <div style="background-color: ${EMAIL.sections.personalization}; padding: 20px; border-radius: 8px; margin: 20px 0;">
              <h3 style="color: ${EMAIL.colors.textHeading}; margin-top: 0;">📦 Детайли на поръчката</h3>
              <p style="margin: 5px 0;"><strong>Поръчка:</strong> ${data.orderId}</p>
              <p style="margin: 5px 0;"><strong>Кутия:</strong> ${boxLabel}${!data.hasPromoCode ? ` (${safePriceEur(data.originalPriceEur)})` : ''}</p>
              ${cycleAndPersonalizationLines}
            </div>
            
            ${generateBoxContentsSection(data, labels?.sizes ?? {})}
            
            ${generateDeliverySection(data)}
            
            ${promoCodeSection}
            
            ${personalizationSection}
            
            ${emailContactLine()}
  `;

  return wrapInEmailLayout(bodyHtml);
}

/**
 * @deprecated Use `generateConfirmationEmail(data, 'order', labels)` instead
 */
export function generateOrderConfirmationEmail(
  data: ConfirmationEmailData,
  labels?: Partial<EmailLabelMaps>
): string {
  return generateConfirmationEmail(data, 'order', labels);
}

// ============================================================================
// Invite Email Templates
// ============================================================================

/**
 * Generate a customer invite email HTML.
 * Sent when an admin creates a customer account on their behalf.
 *
 * @param name - Customer's display name
 * @param setupUrl - URL to set up their password
 * @returns HTML string for the email
 */
export function generateCustomerInviteEmail(name: string, setupUrl: string): string {
  const bodyHtml = `
            <h2 style="color: ${EMAIL.colors.textHeading}; margin-top: 0; font-size: 24px;">
              Здравей, ${escapeHtml(name)}!
            </h2>

            <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
              Създадохме акаунт за теб във FitFlow, за да можеш да управляваш поръчките и абонамента си.
            </p>

            <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
              Кликни бутона по-долу, за да активираш акаунта си. След това можеш по желание да зададеш парола или да продължиш да влизаш с магически линк.
            </p>

            ${emailCtaButton(setupUrl, 'Активирай акаунта си')}

            <p style="color: ${EMAIL.colors.textMuted}; font-size: 14px; line-height: 1.6;">
              Можеш да зададеш парола по всяко време от настройките на акаунта си.
            </p>

            <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
              Ако не си поискала създаване на акаунт, моля игнорирай този имейл.
            </p>

            ${emailContactLine()}
  `;

  return wrapInEmailLayout(bodyHtml);
}

/**
 * Generate a staff invite email HTML.
 * Sent when a staff member is invited to the admin panel.
 *
 * @param name - Staff member's display name
 * @param role - The role they are being invited as (e.g. "Администратор")
 * @param setupUrl - URL to set up their password
 * @returns HTML string for the email
 */
export function generateStaffInviteEmail(name: string, role: string, setupUrl: string): string {
  const bodyHtml = `
            <h2 style="color: ${EMAIL.colors.textHeading}; margin-top: 0; font-size: 24px;">
              Добре дошли в екипа на FitFlow, ${escapeHtml(name)}!
            </h2>

            <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
              Поканени сте като <strong>${escapeHtml(role)}</strong> в административния панел на FitFlow.
            </p>

            <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
              Моля, задайте парола за вашия акаунт, като кликнете на бутона по-долу.
            </p>

            ${emailCtaButton(setupUrl, 'Задайте парола')}

            <p style="color: ${EMAIL.colors.textMuted}; font-size: 14px; line-height: 1.6;">
              След задаване на парола ще бъдете пренасочени към админ панела.
            </p>

            ${emailContactLine()}
  `;

  return wrapInEmailLayout(bodyHtml);
}

// ============================================================================
// Magic Link Email Templates
// ============================================================================

/**
 * Generate a magic-link registration email HTML.
 * Sent to new users who register via magic-link mode.
 * The link activates their account and takes them to /setup-password
 * where they can optionally set a password.
 *
 * @param name - The new user's display name
 * @param setupUrl - URL to activate account and optionally set a password
 * @returns HTML string for the email
 */
export function generateMagicRegistrationEmail(name: string, setupUrl: string): string {
  const bodyHtml = `
            <h2 style="color: ${EMAIL.colors.textHeading}; margin-top: 0; font-size: 24px;">
              Здравей, ${escapeHtml(name)}!
            </h2>

            <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
              Благодарим ти за регистрацията във FitFlow!
            </p>

            <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
              Кликни бутона по-долу, за да активираш акаунта си. След това можеш по желание да зададеш парола или да продължиш да влизаш с магически линк.
            </p>

            ${emailCtaButton(setupUrl, 'Активирай акаунта си')}

            <p style="color: ${EMAIL.colors.textMuted}; font-size: 14px; line-height: 1.6;">
              Ако не си заявила тази регистрация, моля игнорирай този имейл.
            </p>

            ${emailContactLine()}
  `;

  return wrapInEmailLayout(bodyHtml);
}

/**
 * Generate a magic-link login email HTML.
 * Sent to existing users who request a magic-link login.
 * The link logs them directly into their account.
 *
 * @param loginUrl - URL that logs the user into their account
 * @returns HTML string for the email
 */
export function generateMagicLinkLoginEmail(loginUrl: string): string {
  const bodyHtml = `
            <h2 style="color: ${EMAIL.colors.textHeading}; margin-top: 0; font-size: 24px;">
              Здравей,
            </h2>

            <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
              Получихме заявка за вход в твоя FitFlow акаунт.
            </p>

            <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
              Кликни бутона по-долу, за да влезеш.
            </p>

            ${emailCtaButton(loginUrl, 'Влез в акаунта')}

            <p style="color: ${EMAIL.colors.textMuted}; font-size: 14px; line-height: 1.6;">
              Линкът е валиден за ограничено време. Ако не си заявила този линк, можеш спокойно да игнорираш този имейл.
            </p>

            ${emailContactLine()}
  `;

  return wrapInEmailLayout(bodyHtml);
}

// ============================================================================
// Auth Email Templates
// ============================================================================

/**
 * Generate a branded email-confirmation email HTML.
 * Sent to new users to verify their email address.
 *
 * @param name - User's display name
 * @param confirmUrl - URL that confirms the user's email
 * @returns HTML string for the email
 */
export function generateEmailConfirmationEmail(name: string, confirmUrl: string): string {
  const bodyHtml = `
  <h2 style="color: ${EMAIL.colors.textHeading}; margin-top: 0; font-size: 24px;">
    Потвърди имейла си, ${escapeHtml(name)}!
  </h2>
  <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
    Благодарим ти за регистрацията във FitFlow! Кликни бутона по-долу, за да потвърдиш имейл адреса си.
  </p>
  ${emailCtaButton(confirmUrl, 'Потвърди имейла')}
  <p style="color: ${EMAIL.colors.textMuted}; font-size: 14px; line-height: 1.6;">
    Линкът е валиден за ограничено време. Ако не си заявила тази регистрация, моля игнорирай този имейл.
  </p>
  ${emailContactLine()}
`;
  return wrapInEmailLayout(bodyHtml);
}

/**
 * Generate a branded password-reset email HTML.
 * Sent to users who request a password reset.
 *
 * @param name - User's display name
 * @param resetUrl - URL that takes the user to set a new password
 * @returns HTML string for the email
 */
export function generatePasswordResetEmail(name: string, resetUrl: string): string {
  const bodyHtml = `
  <h2 style="color: ${EMAIL.colors.textHeading}; margin-top: 0; font-size: 24px;">
    Нулиране на парола
  </h2>
  <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
    Здравей, ${escapeHtml(name)}! Получихме заявка за нулиране на паролата на твоя FitFlow акаунт.
  </p>
  <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
    Кликни бутона по-долу, за да зададеш нова парола.
  </p>
  ${emailCtaButton(resetUrl, 'Задай нова парола')}
  <p style="color: ${EMAIL.colors.textMuted}; font-size: 14px; line-height: 1.6;">
    Линкът е валиден за ограничено време. Ако не си заявила тази промяна, можеш спокойно да игнорираш този имейл.
  </p>
  ${emailContactLine()}
`;
  return wrapInEmailLayout(bodyHtml);
}

// ============================================================================
// OTP Verification Email Template
// ============================================================================

/**
 * Generate a branded OTP verification email HTML.
 * Sent during inline registration/login in the order flow.
 *
 * @param otp - The 6-digit OTP code
 * @param name - User's display name (optional, omitted for login)
 * @returns HTML string for the email
 */
export function generateOtpVerificationEmail(otp: string, name?: string): string {
  const greeting = name
    ? `Здравей, ${escapeHtml(name)}!`
    : 'Здравей,';

  const digitCells = otp
    .split('')
    .map(
      (d) =>
        `<td style="width: 44px; height: 52px; text-align: center; font-size: 28px; font-weight: 700; color: ${EMAIL.colors.textHeading}; background-color: #f9fafb; border: 2px solid #e5e7eb; border-radius: 8px; font-family: 'Courier New', Courier, monospace;">${d}</td>`,
    )
    .join('\n              ');

  const bodyHtml = `
  <h2 style="color: ${EMAIL.colors.textHeading}; margin-top: 0; font-size: 24px;">
    ${greeting}
  </h2>
  <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
    Твоят код за потвърждение е:
  </p>
  <table role="presentation" style="margin: 24px auto; border-collapse: separate; border-spacing: 8px;">
    <tr>
      ${digitCells}
    </tr>
  </table>
  <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
    Въведи този код в полето за потвърждение. Кодът е валиден 10 минути.
  </p>
  <p style="color: ${EMAIL.colors.textMuted}; font-size: 14px; line-height: 1.6;">
    Ако не си заявил/а това, можеш спокойно да игнорираш този имейл.
  </p>
  ${emailContactLine()}
`;
  return wrapInEmailLayout(bodyHtml);
}

// ============================================================================
// Delivery Confirmation Email Templates
// ============================================================================

export interface DeliveryReminderEmailData {
  customerName: string;
  orderNumber: string;
  shippedAt: string;
  confirmUrl: string;
  reminderNumber: number;
  autoConfirmDate: string;
  reportProblemUrl: string;
}

export interface DeliveryAutoConfirmedEmailData {
  customerName: string;
  orderNumber: string;
  confirmedAt: string;
  reportProblemUrl: string;
}

/**
 * Generate a delivery reminder email HTML.
 * Sent to customers who haven't confirmed receipt of their order.
 *
 * @param data - Reminder email data
 * @returns HTML string for the email
 */
export function generateDeliveryReminderEmail(data: DeliveryReminderEmailData): string {
  const {
    customerName,
    orderNumber,
    shippedAt,
    confirmUrl,
    reminderNumber,
    autoConfirmDate,
    reportProblemUrl,
  } = data;

  const safeName = escapeHtml(customerName);
  const safeOrder = escapeHtml(orderNumber);
  const shippedFormatted = formatDateShort(shippedAt);
  const safeAutoDate = escapeHtml(autoConfirmDate);

  let escalationHtml = '';
  if (reminderNumber === 2) {
    escalationHtml = `
  <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6; font-weight: 600;">
    Това е второ напомняне.
  </p>`;
  } else if (reminderNumber === 3) {
    escalationHtml = `
  <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6; font-weight: 600;">
    Това е последно напомняне. След 2 дни статусът ще бъде автоматично променен.
  </p>`;
  }

  const bodyHtml = `
  <h2 style="color: ${EMAIL.colors.textHeading}; margin-top: 0; font-size: 24px;">
    Получихте ли поръчката си?
  </h2>
  <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
    Здравей, ${safeName}! Поръчка ${safeOrder} беше изпратена на ${shippedFormatted}. Ако вече си я получила, моля потвърди доставката.
  </p>
  ${emailCtaButton(confirmUrl, 'Потвърди доставка')}
  <div style="background-color: ${EMAIL.sections.delivery}; border-left: 4px solid ${EMAIL.colors.ctaButton}; padding: 16px 20px; margin: 30px 0; border-radius: 4px;">
    <p style="color: ${EMAIL.colors.textPrimary}; font-size: 14px; line-height: 1.6; margin: 0;">
      Ако не потвърдиш, поръчката ще бъде автоматично маркирана като доставена на ${safeAutoDate}.
    </p>
  </div>
  ${escalationHtml}
  <p style="color: ${EMAIL.colors.textMuted}; font-size: 14px; line-height: 1.6;">
    Не си получила поръчката? <a href="${reportProblemUrl}" style="color: ${EMAIL.colors.linkColor}; font-weight: 600;">Свържи се с нас</a>
  </p>
  ${emailContactLine()}
`;
  return wrapInEmailLayout(bodyHtml);
}

/**
 * Generate a delivery auto-confirmed notification email HTML.
 * Sent to customers when their order is automatically marked as delivered.
 *
 * @param data - Auto-confirmed email data
 * @returns HTML string for the email
 */
export function generateDeliveryAutoConfirmedEmail(data: DeliveryAutoConfirmedEmailData): string {
  const { customerName, orderNumber, confirmedAt, reportProblemUrl } = data;

  const safeName = escapeHtml(customerName);
  const safeOrder = escapeHtml(orderNumber);
  const confirmedFormatted = formatDateShort(confirmedAt);

  const bodyHtml = `
  <h2 style="color: ${EMAIL.colors.textHeading}; margin-top: 0; font-size: 24px;">
    Поръчката ти е маркирана като доставена
  </h2>
  <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
    Здравей, ${safeName}! Поръчка ${safeOrder} беше автоматично маркирана като доставена на ${confirmedFormatted}.
  </p>
  <div style="background-color: ${EMAIL.sections.delivery}; border-left: 4px solid ${EMAIL.colors.ctaButton}; padding: 16px 20px; margin: 30px 0; border-radius: 4px;">
    <p style="color: ${EMAIL.colors.textPrimary}; font-size: 14px; line-height: 1.6; margin: 0;">
      Ако не си получила поръчката или имаш проблем, моля свържи се с нас възможно най-скоро.
    </p>
  </div>
  ${emailCtaButton(reportProblemUrl, 'Имам проблем с доставката')}
  ${emailContactLine()}
`;
  return wrapInEmailLayout(bodyHtml);
}

// ============================================================================
// Admin Action Email Templates
// ============================================================================

export interface ProfileFieldChange {
  label: string;
  oldValue: string;
  newValue: string;
}

export interface ProfileUpdatedParams {
  changes: ProfileFieldChange[];
}

export function generateProfileUpdatedEmail(params: ProfileUpdatedParams): string {
  const rows = params.changes
    .map(
      (c) => `<tr>
        <td style="padding: 8px 12px; border-bottom: 1px solid #eee; font-weight: 600; color: ${EMAIL.colors.textHeading};">${escapeHtml(c.label)}</td>
        <td style="padding: 8px 12px; border-bottom: 1px solid #eee; color: ${EMAIL.colors.textMuted}; text-decoration: line-through;">${escapeHtml(c.oldValue)}</td>
        <td style="padding: 8px 12px; border-bottom: 1px solid #eee; color: ${EMAIL.colors.textPrimary}; font-weight: 600;">${escapeHtml(c.newValue)}</td>
      </tr>`,
    )
    .join('\n');

  const bodyHtml = `
  <h2 style="color: ${EMAIL.colors.textHeading}; margin-top: 0; font-size: 24px;">
    Профилът ти беше обновен
  </h2>
  <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
    Администратор на FitFlow направи промени по профила ти:
  </p>
  <table style="width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 14px;">
    <thead>
      <tr style="background-color: ${EMAIL.sections.delivery};">
        <th style="padding: 8px 12px; text-align: left; color: ${EMAIL.colors.textHeading};">Поле</th>
        <th style="padding: 8px 12px; text-align: left; color: ${EMAIL.colors.textHeading};">Старо</th>
        <th style="padding: 8px 12px; text-align: left; color: ${EMAIL.colors.textHeading};">Ново</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
    </tbody>
  </table>
  <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
    Ако не си поисквал/а тези промени, моля свържи се с нас незабавно.
  </p>
  ${emailContactLine()}
`;
  return wrapInEmailLayout(bodyHtml);
}

export function generateAccountDeletedEmail(): string {
  const bodyHtml = `
  <h2 style="color: ${EMAIL.colors.textHeading}; margin-top: 0; font-size: 24px;">
    Акаунтът ти беше изтрит
  </h2>
  <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
    Администратор на FitFlow изтри акаунта ти. Всички лични данни са премахнати от системата.
  </p>
  <p style="color: ${EMAIL.colors.textPrimary}; font-size: 16px; line-height: 1.6;">
    Ако смяташ, че това е грешка, свържи се с нас.
  </p>
  ${emailContactLine()}
`;
  return wrapInEmailLayout(bodyHtml);
}

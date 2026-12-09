/**
 * Subscription Lifecycle Email Notifications
 *
 * Fire-and-forget email helpers for subscription events.
 * Uses local code-controlled templates with the unified FitFlow design.
 * All calls catch errors to prevent failures from blocking the main flow.
 */

import { sendTransactionalEmail } from '@/lib/email/brevo';
import { resolveEmailLabels, FREQUENCY_LABELS, buildPersonalizationLines } from '@/lib/email/labels';
import { displayLabels, getLabelOrKey } from '@/lib/utils/labels';
import type { EmailLabelMaps } from '@/lib/email/templates';
import { formatPriceEur } from '@/lib/catalog';
import { formatAddressOneLine, type AddressDisplayFields } from '@/lib/order/format';
import { getDeliveryFee } from '@/lib/delivery/pricing';
import {
  generateSubscriptionCreatedEmail,
  generateSubscriptionPausedEmail,
  generateSubscriptionResumedEmail,
  generateSubscriptionCancelledEmail,
  generateDeliveryUpcomingEmail,
  generateFrequencyChangedEmail,
  generateAddressChangedEmail,
  generatePreferencesUpdatedEmail,
} from '@/lib/email/subscription-templates';
import {
  generateSubscriptionConversionEmail,
  SUBSCRIPTION_CONVERSION_SUBJECT,
  type SubscriptionConversionEmailData,
} from '@/lib/email/order-subscription-conversion-email';
import type { SubscriptionRow, AddressRow } from '@/lib/supabase/types';

/**
 * Send email when a new subscription is created.
 */
export async function sendSubscriptionCreatedEmail(
  email: string,
  subscription: SubscriptionRow,
  nextDeliveryDate: string,
  deliveryCycleName?: string | null,
  address?: AddressRow | null,
): Promise<void> {
  try {
    const labels = await resolveEmailLabels();
    const boxTypeName = labels.boxTypes[subscription.box_type] ?? subscription.box_type;
    const frequency = FREQUENCY_LABELS[subscription.frequency] ?? subscription.frequency;
    const personalizationLines = buildPersonalizationLines({
      wants_personalization: subscription.wants_personalization,
      sports: subscription.sports,
      sport_other: subscription.sport_other,
      colors: subscription.colors,
      flavors: subscription.flavors,
      flavor_other: subscription.flavor_other,
      dietary: subscription.dietary,
      dietary_other: subscription.dietary_other,
      size_upper: subscription.size_upper,
      size_lower: subscription.size_lower,
      additional_notes: subscription.additional_notes,
    }, labels);

    const feeEur = address ? await getDeliveryFee(address.delivery_method) : null;
    const feeLabel = feeEur != null ? (feeEur > 0 ? formatPriceEur(feeEur) : 'Безплатна') : null;

    const htmlContent = generateSubscriptionCreatedEmail({
      subscriptionNumber: subscription.subscription_number,
      boxTypeName,
      frequency,
      nextDeliveryDate,
      deliveryCycleName,
      personalizationLines,
      delivery: address ? {
        deliveryMethod: address.delivery_method,
        speedyOfficeName: address.speedy_office_name,
        speedyOfficeAddress: address.speedy_office_address,
        deliveryDate: nextDeliveryDate,
        deliveryFeeLabel: feeLabel,
        shippingAddress: {
          firstName: address.first_name,
          lastName: address.last_name,
          phone: address.phone,
          city: address.city,
          postalCode: address.postal_code,
          streetAddress: address.street_address,
          buildingEntrance: address.building_entrance,
          floor: address.floor,
          apartment: address.apartment,
          deliveryNotes: address.delivery_notes,
        },
      } : undefined,
      manageUrl: 'https://fitflow.bg/account/subscriptions',
    });

    await sendTransactionalEmail({
      to: { email },
      subject: 'FitFlow - Абонаментът ти е активиран!',
      htmlContent,
      tags: ['subscription', 'created'],
      category: 'sub-created',
      relatedEntityType: 'subscription',
      relatedEntityId: subscription.id,
    });
  } catch (err) {
    console.error('[EMAIL] subscription-created failed:', err);
  }
}

/**
 * Send email when subscription is paused.
 */
export async function sendSubscriptionPausedEmail(
  email: string,
  subscription: SubscriptionRow,
): Promise<void> {
  try {
    const labels = await resolveEmailLabels();
    const boxTypeName = labels.boxTypes[subscription.box_type] ?? subscription.box_type;

    const htmlContent = generateSubscriptionPausedEmail({
      subscriptionNumber: subscription.subscription_number,
      boxTypeName,
      resumeUrl: 'https://fitflow.bg/account/subscriptions',
    });

    await sendTransactionalEmail({
      to: { email },
      subject: 'FitFlow - Абонаментът ти е на пауза',
      htmlContent,
      tags: ['subscription', 'paused'],
      category: 'sub-paused',
      relatedEntityType: 'subscription',
      relatedEntityId: subscription.id,
    });
  } catch (err) {
    console.error('[EMAIL] subscription-paused failed:', err);
  }
}

/**
 * Send email when subscription is resumed.
 */
export async function sendSubscriptionResumedEmail(
  email: string,
  subscription: SubscriptionRow,
  nextDeliveryDate: string,
): Promise<void> {
  try {
    const labels = await resolveEmailLabels();
    const boxTypeName = labels.boxTypes[subscription.box_type] ?? subscription.box_type;

    const htmlContent = generateSubscriptionResumedEmail({
      subscriptionNumber: subscription.subscription_number,
      boxTypeName,
      nextDeliveryDate,
      manageUrl: 'https://fitflow.bg/account/subscriptions',
    });

    await sendTransactionalEmail({
      to: { email },
      subject: 'FitFlow - Абонаментът ти е възобновен',
      htmlContent,
      tags: ['subscription', 'resumed'],
      category: 'sub-resumed',
      relatedEntityType: 'subscription',
      relatedEntityId: subscription.id,
    });
  } catch (err) {
    console.error('[EMAIL] subscription-resumed failed:', err);
  }
}

/**
 * Send email when subscription is cancelled.
 */
export async function sendSubscriptionCancelledEmail(
  email: string,
  subscription: SubscriptionRow,
): Promise<void> {
  try {
    const labels = await resolveEmailLabels();
    const boxTypeName = labels.boxTypes[subscription.box_type] ?? subscription.box_type;

    const htmlContent = generateSubscriptionCancelledEmail({
      subscriptionNumber: subscription.subscription_number,
      boxTypeName,
      resubscribeUrl: 'https://fitflow.bg/order',
    });

    await sendTransactionalEmail({
      to: { email },
      subject: 'FitFlow - Абонаментът ти е отменен',
      htmlContent,
      tags: ['subscription', 'cancelled'],
      category: 'sub-cancelled',
      relatedEntityType: 'subscription',
      relatedEntityId: subscription.id,
    });
  } catch (err) {
    console.error('[EMAIL] subscription-cancelled failed:', err);
  }
}

/**
 * Send email when an order is generated for a subscription (upcoming delivery).
 */
export async function sendDeliveryUpcomingEmail(
  email: string,
  subscription: SubscriptionRow,
  deliveryDate: string,
  orderId: string,
  orderNumber: string,
  deliveryCycleName?: string | null,
): Promise<void> {
  try {
    const labels = await resolveEmailLabels();
    const boxTypeName = labels.boxTypes[subscription.box_type] ?? subscription.box_type;

    const htmlContent = generateDeliveryUpcomingEmail({
      subscriptionNumber: subscription.subscription_number,
      boxTypeName,
      orderNumber,
      deliveryDate,
      deliveryCycleName,
      trackUrl: `https://fitflow.bg/order/track?orderId=${orderId}`,
    });

    await sendTransactionalEmail({
      to: { email },
      subject: 'FitFlow - Доставката ти наближава!',
      htmlContent,
      tags: ['subscription', 'delivery-upcoming'],
      category: 'delivery-upcoming',
      relatedEntityType: 'order',
      relatedEntityId: orderId,
    });
  } catch (err) {
    console.error('[EMAIL] delivery-upcoming failed:', err);
  }
}

/**
 * Send combined subscription-conversion + optional account-setup email.
 */
export async function sendSubscriptionConversionEmail(
  data: SubscriptionConversionEmailData & { subscriptionId: string },
): Promise<void> {
  try {
    const htmlContent = generateSubscriptionConversionEmail(data);

    await sendTransactionalEmail({
      to: { email: data.email, name: `${data.firstName} ${data.lastName}`.trim() },
      subject: SUBSCRIPTION_CONVERSION_SUBJECT,
      htmlContent,
      tags: ['subscription', 'order-conversion'],
      category: 'subscription-conversion',
      relatedEntityType: 'subscription',
      relatedEntityId: data.subscriptionId,
    });
  } catch (err) {
    console.error('[EMAIL] subscription-conversion failed:', err);
  }
}

/**
 * Send email when subscription frequency changes.
 */
export async function sendSubscriptionFrequencyChangedEmail(
  email: string,
  subscription: SubscriptionRow,
  oldFrequency: string,
  newFrequency: string,
): Promise<void> {
  try {
    const labels = await resolveEmailLabels();
    const boxTypeName = labels.boxTypes[subscription.box_type] ?? subscription.box_type;

    const htmlContent = generateFrequencyChangedEmail({
      subscriptionNumber: subscription.subscription_number,
      boxTypeName,
      oldFrequency: FREQUENCY_LABELS[oldFrequency] ?? oldFrequency,
      newFrequency: FREQUENCY_LABELS[newFrequency] ?? newFrequency,
      manageUrl: 'https://fitflow.bg/account/subscriptions',
    });

    await sendTransactionalEmail({
      to: { email },
      subject: 'FitFlow - Честотата на абонамента ти е променена',
      htmlContent,
      tags: ['subscription', 'frequency-changed'],
      category: 'sub-frequency-changed',
      relatedEntityType: 'subscription',
      relatedEntityId: subscription.id,
    });
  } catch (err) {
    console.error('[EMAIL] subscription-frequency-changed failed:', err);
  }
}

/**
 * Send email when subscription delivery address changes.
 */
export async function sendSubscriptionAddressChangedEmail(
  email: string,
  subscription: SubscriptionRow,
  oldAddress: string,
  newAddress: string,
): Promise<void> {
  try {
    const labels = await resolveEmailLabels();
    const boxTypeName = labels.boxTypes[subscription.box_type] ?? subscription.box_type;

    const htmlContent = generateAddressChangedEmail({
      subscriptionNumber: subscription.subscription_number,
      boxTypeName,
      oldAddress,
      newAddress,
      manageUrl: 'https://fitflow.bg/account/subscriptions',
    });

    await sendTransactionalEmail({
      to: { email },
      subject: 'FitFlow - Адресът на абонамента ти е променен',
      htmlContent,
      tags: ['subscription', 'address-changed'],
      category: 'sub-address-changed',
      relatedEntityType: 'subscription',
      relatedEntityId: subscription.id,
    });
  } catch (err) {
    console.error('[EMAIL] subscription-address-changed failed:', err);
  }
}

/**
 * Send email when subscription personalization preferences are updated.
 */
export async function sendSubscriptionPreferencesUpdatedEmail(
  email: string,
  subscription: SubscriptionRow,
  oldPrefs: Record<string, unknown>,
  newPrefs: Record<string, unknown>,
): Promise<void> {
  try {
    const labels = await resolveEmailLabels();
    const boxTypeName = labels.boxTypes[subscription.box_type] ?? subscription.box_type;
    const summaryLines = formatPreferencesSummary(oldPrefs, newPrefs, labels);

    const htmlContent = generatePreferencesUpdatedEmail({
      subscriptionNumber: subscription.subscription_number,
      boxTypeName,
      summaryLines,
      manageUrl: 'https://fitflow.bg/account/subscriptions',
    });

    await sendTransactionalEmail({
      to: { email },
      subject: 'FitFlow - Предпочитанията на абонамента ти са обновени',
      htmlContent,
      tags: ['subscription', 'preferences-updated'],
      category: 'sub-preferences-updated',
      relatedEntityType: 'subscription',
      relatedEntityId: subscription.id,
    });
  } catch (err) {
    console.error('[EMAIL] subscription-preferences-updated failed:', err);
  }
}

/**
 * Format an address row into a single-line string for emails.
 */
export function formatAddressForEmail(addr: AddressDisplayFields | null): string {
  return formatAddressOneLine(addr, { includeBuildingDetails: false, fallback: 'Не е зададен' });
}

/**
 * Produce human-readable summary lines for preference changes.
 * Only includes fields that actually changed.
 */
function formatPreferencesSummary(
  oldPrefs: Record<string, unknown>,
  newPrefs: Record<string, unknown>,
  labels: EmailLabelMaps,
): string[] {
  const lines: string[] = [];
  const labelMap: Record<string, string> = {
    sports: '🏃 Спортове',
    colors: '🎨 Цветове',
    flavors: '🍫 Вкусове',
    dietary: '🥗 Диета',
    size_upper: '👕 Размер горе',
    size_lower: '👖 Размер долу',
    additional_notes: '📝 Бележки',
    wants_personalization: '🎯 Персонализация',
  };

  const formatValue = (key: string, value: unknown): string => {
    if (key === 'wants_personalization') {
      return value === true ? 'Да' : value === false ? 'Не' : '—';
    }
    if (key === 'sports') return displayLabels(value, labels.sports).join(', ') || '—';
    if (key === 'colors') return displayLabels(value, labels.colors).join(', ') || '—';
    if (key === 'flavors') return displayLabels(value, labels.flavors).join(', ') || '—';
    if (key === 'dietary') return displayLabels(value, labels.dietary).join(', ') || '—';
    if (key === 'size_upper' || key === 'size_lower') {
      return typeof value === 'string' && value
        ? getLabelOrKey(labels.sizes, value)
        : '—';
    }
    return typeof value === 'string' ? value : '—';
  };

  for (const [key, label] of Object.entries(labelMap)) {
    const oldStr = formatValue(key, oldPrefs[key]);
    const newStr = formatValue(key, newPrefs[key]);
    if (oldStr !== newStr) {
      lines.push(`${label}: ${oldStr} → ${newStr}`);
    }
  }

  return lines.length > 0 ? lines : ['Предпочитанията са обновени'];
}

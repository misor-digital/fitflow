/**
 * Email service types for Brevo integration
 */

export interface EmailRecipient {
  email: string;
  name?: string;
}

export interface EmailSender {
  email: string;
  name: string;
}

export interface EmailAttachment {
  name: string;
  content: string; // Base64 encoded content
  contentType?: string;
}

export interface SendEmailOptions {
  to: EmailRecipient | EmailRecipient[];
  subject: string;
  htmlContent?: string;
  textContent?: string;
  sender?: EmailSender;
  replyTo?: EmailRecipient;
  cc?: EmailRecipient[];
  bcc?: EmailRecipient[];
  attachments?: EmailAttachment[];
  tags?: string[];
  params?: Record<string, string | number | boolean>;
}

export interface SendTemplateEmailOptions {
  to: EmailRecipient | EmailRecipient[];
  templateId: number;
  params?: Record<string, string | number | boolean | string[]>;
  /** Override the template's default subject line (useful for test emails) */
  subject?: string;
  sender?: EmailSender;
  replyTo?: EmailRecipient;
  cc?: EmailRecipient[];
  bcc?: EmailRecipient[];
  attachments?: EmailAttachment[];
  tags?: string[];
}

export interface EmailResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

export interface ContactData {
  email: string;
  firstName?: string;
  lastName?: string;
  attributes?: Record<string, string | number | boolean | string[]>;
  listIds?: number[];
  updateEnabled?: boolean;
}

export interface ContactResult {
  success: boolean;
  contactId?: string;
  error?: string;
}

// Confirmation email data (shared by all confirmation emails)
export interface ConfirmationEmailData {
  firstName: string;
  lastName: string;
  email: string;
  boxType: string;
  boxTypeDisplay: string;
  wantsPersonalization: boolean;
  /** Human-readable order number (e.g. FF-201224-A7K2) */
  orderId: string;
  sports?: string[];
  sportOther?: string;
  colors?: string[];
  flavors?: string[];
  flavorOther?: string;
  sizeUpper?: string;
  sizeLower?: string;
  dietary?: string[];
  dietaryOther?: string;
  additionalNotes?: string;
  // Promo code fields
  hasPromoCode: boolean;
  promoCode?: string | null;
  discountPercent?: number | null;
  // Price fields
  originalPriceEur?: number | null;
  finalPriceEur?: number | null;
  discountAmountEur?: number | null;
  // Delivery fields
  deliveryMethod?: 'address' | 'speedy_office' | 'speedy_automat';
  deliveryFeeEur?: number | null;
  deliveryCycleName?: string | null;
  deliveryDate?: string | null;
  speedyOfficeName?: string | null;
  speedyOfficeAddress?: string | null;
  // Immediate orders (special boxes "Специални кутии"): shipped on their own, no cycle
  /** Marks an immediate order: the cycle and personalization lines are replaced */
  isImmediate?: boolean;
  /** Name of the special box, shown before the box type */
  editionName?: string;
  /** The promise made to the customer, e.g. "до 3 работни дни" */
  deliveryPromise?: string;
  /** The day the parcel must arrive by (YYYY-MM-DD) */
  deliverByDate?: string;
  /** The items of the box (self-pick orders) */
  boxItems?: Array<{
    categoryName: string;
    productName: string;
    variantLabel: string;
    size: string | null;
    quantity: number;
  }>;
  /** Staff choose the items later (phase 9): shown instead of the item list */
  staffPicks?: boolean;
  /** The customer's comment on an immediate order */
  comment?: string;
  /** Customer messages of the special box for the ordered tier and way of ordering (texts current at order time) */
  editionMessages?: string[];
  shippingAddress?: {
    firstName: string;
    lastName: string;
    phone?: string | null;
    city?: string;
    postalCode?: string;
    streetAddress?: string;
    buildingEntrance?: string | null;
    floor?: string | null;
    apartment?: string | null;
    deliveryNotes?: string | null;
  } | null;
}

// ============================================================================
// Email Campaign Types
// ============================================================================

export type EmailCampaignType = 'one-off' | 'preorder-conversion' | 'promotional' | 'lifecycle';

export type EmailCampaignStatus = 'draft' | 'scheduled' | 'sending' | 'sent' | 'paused' | 'cancelled' | 'failed';

export type EmailRecipientStatus = 'pending' | 'sent' | 'delivered' | 'opened' | 'clicked' | 'bounced' | 'failed' | 'skipped';

export type EmailLogStatus = 'sent' | 'delivered' | 'opened' | 'clicked' | 'bounced' | 'failed';

export type EmailLogType = 'transactional' | 'campaign';

export type TargetListType = 'preorder-holders' | 'subscribers' | 'all-customers' | 'custom-list';

/** Input for the email_send_log table */
export interface EmailSendLogInput {
  emailType: EmailLogType;
  emailCategory: string;
  recipientEmail: string;
  recipientName: string | null;
  subject: string | null;
  templateId: number | null;
  brevoMessageId: string | null;
  campaignId: string | null;
  status: EmailLogStatus;
  params: Record<string, unknown> | null;
  error: string | null;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
}

/** Campaign history action types */
export type CampaignHistoryAction =
  | 'created'
  | 'updated'
  | 'scheduled'
  | 'started'
  | 'paused'
  | 'resumed'
  | 'cancelled'
  | 'completed'
  | 'failed';

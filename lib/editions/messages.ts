/**
 * Customer messages of a special box ("Съобщения към клиента"). Client-safe.
 * Each place (page, checkout, email) gets only the messages ticked for it; this
 * picks those that apply to the customer's tier and way of ordering.
 */

import type { EditionMode, EditionTier } from '@/lib/supabase/types';

export interface CustomerMessage {
  body: string;
  tiers: EditionTier[];
  modes: EditionMode[];
}

/** Only what a customer may see of a stored message. */
export function toCustomerMessage(message: CustomerMessage): CustomerMessage {
  return { body: message.body, tiers: message.tiers, modes: message.modes };
}

/** The texts, in order, of the messages for this tier and way of ordering; none while either is unknown. */
export function messagesFor(
  messages: CustomerMessage[] | undefined,
  tier: EditionTier | null | undefined,
  mode: EditionMode | null | undefined,
): string[] {
  if (!messages || !tier || !mode) return [];
  return messages.filter((m) => m.tiers.includes(tier) && m.modes.includes(mode)).map((m) => m.body);
}

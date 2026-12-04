/**
 * Centralized label resolution for email templates.
 * Single source of truth - all email senders call this instead of
 * assembling label maps manually.
 */

import { getBoxTypeNames, getOptionLabels, getColorNames } from '@/lib/data/catalog';
import type { EmailLabelMaps } from './templates';

/**
 * Resolve all label maps needed for email personalization.
 * Fetches from database via catalog.ts (React.cache'd per request).
 * Call once per email-sending flow, then pass the result to template functions.
 */
export async function resolveEmailLabels(): Promise<EmailLabelMaps> {
  const [boxTypes, sports, flavors, dietary, colors, sizes] = await Promise.all([
    getBoxTypeNames(),
    getOptionLabels('sports'),
    getOptionLabels('flavors'),
    getOptionLabels('dietary'),
    getColorNames(),
    getOptionLabels('sizes'),
  ]);

  return { boxTypes, sports, flavors, dietary, colors, contents: {}, sizes };
}

/**
 * Best-effort variant for customer-facing pages: when the lookup fails, log it and
 * return empty maps, so the page still renders with the raw saved ids.
 */
export async function resolveEmailLabelsSafe(): Promise<EmailLabelMaps> {
  try {
    return await resolveEmailLabels();
  } catch (error) {
    console.error('Failed to resolve preference labels:', error);
    return { boxTypes: {}, sports: {}, flavors: {}, dietary: {}, colors: {}, contents: {}, sizes: {} };
  }
}

/** Static display labels for subscription frequency values */
export const FREQUENCY_LABELS: Record<string, string> = {
  monthly: 'Месечна',
  seasonal: 'Сезонна',
};

/** Static display labels for subscription status values */
export const STATUS_LABELS: Record<string, string> = {
  active: 'Активен',
  paused: 'На пауза',
  cancelled: 'Отменен',
};

export { buildPersonalizationLines } from './personalization-lines';

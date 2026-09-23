/**
 * Subscription Validation Rules
 *
 * Validation functions for subscription operations.
 * Reuses personalization validation logic from catalog domain.
 */

import type { SubscriptionPreferencesUpdate } from './types';
import type { BoxTypeId } from '@/lib/catalog';
import { isPremiumBox } from '@/lib/catalog';

// ============================================================================
// Preference Validation
// ============================================================================

/**
 * Validate a preferences update.
 *
 * Mandatory (always enforced, regardless of personalization):
 * - Dietary: at least one selection ('none' counts); 'other' requires detail.
 * - Premium boxes: both sizes required.
 *
 * Optional personalization (sports / colors / flavors / notes):
 * - Never required; only 'other' selections require accompanying detail.
 */
export function validatePreferenceUpdate(
  prefs: SubscriptionPreferencesUpdate,
  boxType: string,
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const isPremium = isPremiumBox(boxType as BoxTypeId);

  // --- Mandatory: dietary ---
  if (!prefs.dietary || prefs.dietary.length === 0) {
    errors.push('Моля, изберете хранителни ограничения');
  }
  if (prefs.dietary?.includes('other') && !prefs.dietary_other?.trim()) {
    errors.push('Моля, уточнете какви ограничения');
  }

  // --- Mandatory: sizes (premium only) ---
  if (isPremium) {
    if (!prefs.size_upper) {
      errors.push('Моля, изберете размер за горна част');
    }
    if (!prefs.size_lower) {
      errors.push('Моля, изберете размер за долна част');
    }
  }

  // --- Optional: only "other requires detail" ---
  if (prefs.sports?.includes('other') && !prefs.sport_other?.trim()) {
    errors.push('Моля, уточнете кой спорт');
  }
  if (prefs.flavors?.includes('other') && !prefs.flavor_other?.trim()) {
    errors.push('Моля, уточнете кой вкус');
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

// ============================================================================
// Frequency Validation
// ============================================================================

const VALID_FREQUENCIES = ['monthly', 'seasonal'] as const;

/**
 * Validate a frequency change request.
 */
export function validateFrequencyChange(
  currentFrequency: string,
  newFrequency: string,
): { valid: boolean; error?: string } {
  if (currentFrequency === newFrequency) {
    return { valid: false, error: 'Новата честота е същата като текущата' };
  }

  if (!(VALID_FREQUENCIES as readonly string[]).includes(newFrequency)) {
    return { valid: false, error: 'Невалидна честота на доставка' };
  }

  return { valid: true };
}

// ============================================================================
// Cancellation Validation
// ============================================================================

/**
 * Validate a cancellation reason.
 * Must be non-empty and at most 1000 characters.
 */
export function validateCancellationReason(reason: string): boolean {
  const trimmed = reason.trim();
  return trimmed.length > 0 && trimmed.length <= 1000;
}

/**
 * Order Derived State
 *
 * Pure functions that compute state from OrderUserInput.
 * Delegates box-type logic to @/lib/catalog/derived.
 */

import type { BoxTypeId } from '@/lib/catalog';
import type { OrderUserInput, OrderDerivedState } from './types';
import { isPremiumBox, isSubscriptionBox } from '@/lib/catalog';
import { validateOrderStep1, validateOrderStep2, validateOrderStep3 } from './validation';

// ============================================================================
// Auth Requirements
// ============================================================================

/**
 * Check if the given box type requires an authenticated user.
 * Subscription boxes require auth.
 */
export function requiresAuth(boxType: BoxTypeId | null): boolean {
  return isSubscriptionBox(boxType);
}

/**
 * Check if the given box type allows guest checkout.
 * One-time boxes allow guest checkout.
 */
export function canCheckoutAsGuest(boxType: BoxTypeId | null): boolean {
  return !isSubscriptionBox(boxType);
}

// ============================================================================
// Personalization
// ============================================================================

/**
 * Presence-based derivation of the personalization flag.
 *
 * `dietary` and `sizes` are mandatory order attributes, NOT personalization,
 * so they are intentionally excluded. The flag is true when the customer has
 * provided any truly-optional value (sports / colors / flavors / notes).
 */
export function deriveWantsPersonalization(p: {
  sports?: string[] | null;
  sportOther?: string | null;
  colors?: string[] | null;
  flavors?: string[] | null;
  flavorOther?: string | null;
  additionalNotes?: string | null;
}): boolean {
  return Boolean(
    (p.sports && p.sports.length) ||
      (p.colors && p.colors.length) ||
      (p.flavors && p.flavors.length) ||
      p.sportOther?.trim() ||
      p.flavorOther?.trim() ||
      p.additionalNotes?.trim(),
  );
}

/** Snake_case adapter for {@link deriveWantsPersonalization}. */
export function deriveWantsPersonalizationSnake(p: {
  sports?: string[] | null;
  sport_other?: string | null;
  colors?: string[] | null;
  flavors?: string[] | null;
  flavor_other?: string | null;
  additional_notes?: string | null;
}): boolean {
  return deriveWantsPersonalization({
    sports: p.sports,
    sportOther: p.sport_other,
    colors: p.colors,
    flavors: p.flavors,
    flavorOther: p.flavor_other,
    additionalNotes: p.additional_notes,
  });
}

// ============================================================================
// Full Derived State
// ============================================================================

/**
 * Compute all derived state from order user input.
 * This is the main function to use in components.
 */
export function computeOrderDerivedState(input: OrderUserInput): OrderDerivedState {
  const isPremium = isPremiumBox(input.boxType);
  const isSubscription = isSubscriptionBox(input.boxType);

  const isStep1Valid = validateOrderStep1(input);
  const isStep2Valid = validateOrderStep2(input);
  const isStep3Valid = validateOrderStep3(input);
  const isStep4Valid = isStep1Valid && isStep2Valid && isStep3Valid;

  return {
    // Box characteristics
    isPremium,
    isSubscription,

    // Auth requirements
    requiresAuth: isSubscription,
    canCheckoutAsGuest: !isSubscription,

    // Step validity
    isStep1Valid,
    isStep2Valid,
    isStep3Valid,
    isStep4Valid,
    isComplete: isStep4Valid,

    // Address state
    hasSelectedAddress: input.selectedAddressId !== null,
    hasInlineAddress:
      Boolean(input.address.city.trim()) &&
      Boolean(input.address.postalCode.trim()) &&
      Boolean(input.address.streetAddress.trim()),
  };
}

/**
 * Modes and tiers of editions ("Специални кутии"): labels and the box type
 * each tier is priced as. Client-safe: no server imports.
 */

import type { EditionMode, EditionTier } from '@/lib/supabase/types';

export const EDITION_MODES: readonly EditionMode[] = ['self_pick', 'staff_pick'];
export const EDITION_TIERS: readonly EditionTier[] = ['standard', 'premium'];

/** The tier's price is the price of this existing box type. */
export const TIER_BOX_TYPE: Record<EditionTier, string> = {
  standard: 'onetime-standard',
  premium: 'onetime-premium',
};

export const EDITION_MODE_LABELS: Record<EditionMode, string> = {
  self_pick: 'Избери сам',
  staff_pick: 'Остави избора на нас',
};

export const EDITION_TIER_LABELS: Record<EditionTier, string> = {
  standard: 'Стандартна',
  premium: 'Премиум',
};

/**
 * The most units one tier of any edition can hold. A self-pick reservation takes at
 * most this many items and the assignment of a staff-pick box takes at most this
 * many item lines, so no tier of an edition (whatever its modes) can be larger.
 */
export const MAX_BOX_ITEMS = 30;

/** URL prefix of the customer page of an edition */
export const EDITION_PAGE_PATH = '/box/special';

/** Slugs that cannot be used: they would clash with other box pages. */
export const RESERVED_EDITION_SLUGS: readonly string[] = ['mystery', 'current', 'active', 'special'];

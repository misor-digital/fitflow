/**
 * What customers see of an active edition in the navigation, on the homepage and
 * on the list page. Pure (no server imports): the type is shared with the client store.
 */

import { getEditionPreset, resolveEditionPresetId, type EditionPresetId } from '@/lib/editions/presets';

export interface ActiveEditionCard {
  slug: string;
  name: string;
  intro: string | null;
  /** A preset id of the registry (an unknown stored id is already `default`) */
  preset: EditionPresetId;
  navIcon: string;
  /** For the promise „до N работни дни“ on the cards */
  deliveryWorkingDays: number;
}

export function toActiveEditionCard(edition: {
  slug: string;
  name: string;
  intro: string | null;
  preset: string;
  delivery_working_days: number;
}): ActiveEditionCard {
  return {
    slug: edition.slug,
    name: edition.name,
    intro: edition.intro,
    preset: resolveEditionPresetId(edition.preset),
    navIcon: getEditionPreset(edition.preset).navIcon,
    deliveryWorkingDays: edition.delivery_working_days,
  };
}

/** The navigation entry for the given active editions: one → its page, several → the list page, none → nothing. */
export function navEntryFor(editions: ActiveEditionCard[]): { href: string; label: string } | null {
  if (editions.length === 0) return null;
  if (editions.length === 1) {
    const [edition] = editions;
    return { href: `/box/special/${edition.slug}`, label: `${edition.navIcon} ${edition.name}` };
  }
  return { href: '/box/special', label: '✨ Специални кутии' };
}

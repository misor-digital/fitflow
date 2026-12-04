/**
 * Plain-text personalization lines for emails.
 * Kept free of server-only imports so it can be called directly from tests.
 */

import { getLabelOrKey, stringEntries, nonEmptyString } from '@/lib/utils/labels';
import type { EmailLabelMaps, LabelMap } from './templates';

/**
 * Build a human-readable list of personalization lines suitable for email templates.
 * Sports, colours and flavours are included only when personalization is wanted.
 * Sizes, dietary preferences and notes are always included when present.
 * Saved values are not trusted: labels come only from own string entries of the maps,
 * non-string entries are skipped, and a line with nothing to show is omitted.
 * The output is plain text (callers' templates escape it).
 * Returns an empty array when there is nothing to show.
 */
export function buildPersonalizationLines(
  prefs: {
    wants_personalization: boolean;
    sports?: string[] | null;
    sport_other?: string | null;
    colors?: string[] | null;
    flavors?: string[] | null;
    flavor_other?: string | null;
    dietary?: string[] | null;
    dietary_other?: string | null;
    size_upper?: string | null;
    size_lower?: string | null;
    additional_notes?: string | null;
  },
  labels: EmailLabelMaps,
): string[] {
  const lines: string[] = [];
  const namesWithOther = (list: unknown, map: LabelMap, other: unknown): string => {
    const ids = stringEntries(list);
    const names = ids.map((id) => getLabelOrKey(map, id));
    const otherText = nonEmptyString(other);
    if (ids.includes('other') && otherText) names.push(otherText);
    return names.join(', ');
  };
  const addLine = (title: string, value: string) => {
    if (value) lines.push(`${title}: ${value}`);
  };

  if (prefs.wants_personalization) {
    addLine('Спортове', namesWithOther(prefs.sports, labels.sports, prefs.sport_other));
    addLine('Цветове', stringEntries(prefs.colors).map((c) => getLabelOrKey(labels.colors, c)).join(', '));
    addLine('Вкусове', namesWithOther(prefs.flavors, labels.flavors, prefs.flavor_other));
  }
  const sizeUpper = nonEmptyString(prefs.size_upper);
  const sizeLower = nonEmptyString(prefs.size_lower);
  if (sizeUpper) addLine('Размер (горна)', getLabelOrKey(labels.sizes, sizeUpper));
  if (sizeLower) addLine('Размер (долна)', getLabelOrKey(labels.sizes, sizeLower));
  addLine('Диета', namesWithOther(prefs.dietary, labels.dietary, prefs.dietary_other));
  addLine('Бележки', nonEmptyString(prefs.additional_notes));
  return lines;
}

/**
 * Client-safe label lookup helpers (no server-only imports).
 */

export type LabelMap = Record<string, string>;

/**
 * Get the display label for an id, or the raw id when there is none.
 * The id can be browser-supplied, so only an own string entry is used; inherited
 * properties such as "constructor" or "__proto__" never count as labels.
 */
export function getLabelOrKey(labelMap: LabelMap | null | undefined, key: string): string {
  if (labelMap && Object.prototype.hasOwnProperty.call(labelMap, key)) {
    const label = labelMap[key];
    if (typeof label === 'string') return label;
  }
  return key;
}

/** Keep only the string entries of a saved list (saved JSON may contain anything). */
export function stringEntries(list: unknown): string[] {
  return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [];
}

/** The value when it is a non-empty (after trimming) string, else ''. */
export function nonEmptyString(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value : '';
}

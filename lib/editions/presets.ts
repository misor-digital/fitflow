/**
 * Style presets for editions ("Специални кутии").
 *
 * An edition stores only the preset id. The registry is validated in code (not
 * in the database), so adding a preset needs no migration. For now an entry
 * holds only the admin label; the styling (CSS variables, decoration) is added
 * to the entries later.
 */

export const EDITION_PRESETS = {
  default: { label: 'Стандартен' },
  christmas: { label: 'Коледен' },
} as const;

export type EditionPresetId = keyof typeof EDITION_PRESETS;

export const EDITION_PRESET_IDS = Object.keys(EDITION_PRESETS) as EditionPresetId[];

export function isEditionPreset(id: unknown): id is EditionPresetId {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(EDITION_PRESETS, id);
}

/** Preset id → label shown in the admin */
export const EDITION_PRESET_LABELS: Record<string, string> = Object.fromEntries(
  EDITION_PRESET_IDS.map((id) => [id, EDITION_PRESETS[id].label]),
);

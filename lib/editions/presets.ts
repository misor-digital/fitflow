/**
 * Style presets for editions ("Специални кутии").
 *
 * An edition stores only the preset id. The registry is validated in code (not
 * in the database), so adding a preset needs no migration. A preset is:
 * - `vars`: values of the four `--edition-*` CSS variables, applied to the
 *   edition page (and the countdown/summary of its checkout) only;
 * - `Decoration`: a purely visual component for the page header (or none);
 * - `images`: files under `public/editions/<preset>/`;
 * - `navIcon`: the emoji in front of the edition's name in the navigation.
 * Staff pick a preset by name; they can never enter colours, CSS or HTML.
 */

import type { ComponentType, CSSProperties } from 'react';
import ChristmasDecoration from '@/components/box/edition/decorations/ChristmasDecoration';

export interface EditionPresetVars {
  '--edition-accent': string;
  /** Accent-coloured TEXT on a light surface (filled buttons with white text use `--edition-accent`) */
  '--edition-accent-text': string;
  '--edition-accent-soft': string;
  '--edition-ink': string;
  '--edition-surface': string;
}

export interface EditionPresetDefinition {
  label: string;
  vars: EditionPresetVars;
  Decoration: ComponentType | null;
  images: readonly string[];
  navIcon: string;
}

export const EDITION_PRESETS = {
  default: {
    label: 'Стандартен',
    vars: {
      '--edition-accent': 'var(--color-brand-orange)',
      '--edition-accent-text': '#B45309',
      '--edition-accent-soft': '#fff3e6',
      '--edition-ink': 'var(--color-brand-navy)',
      '--edition-surface': '#ffffff',
    },
    Decoration: null,
    images: [],
    navIcon: '✨',
  },
  christmas: {
    label: 'Коледен',
    vars: {
      '--edition-accent': '#b3261e',
      '--edition-accent-text': '#b3261e',
      '--edition-accent-soft': '#fbeaea',
      '--edition-ink': '#0f3d2e',
      '--edition-surface': '#fffdf8',
    },
    Decoration: ChristmasDecoration,
    images: ['/editions/christmas/header.svg'],
    navIcon: '🎄',
  },
} as const satisfies Record<string, EditionPresetDefinition>;

export type EditionPresetId = keyof typeof EDITION_PRESETS;

export const EDITION_PRESET_IDS = Object.keys(EDITION_PRESETS) as EditionPresetId[];

export function isEditionPreset(id: unknown): id is EditionPresetId {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(EDITION_PRESETS, id);
}

/** The preset with this id; an unknown id falls back to `default`. */
export function getEditionPreset(id: unknown): EditionPresetDefinition {
  return EDITION_PRESETS[isEditionPreset(id) ? id : 'default'];
}

/** The id itself when it is in the registry, else `default`. */
export function resolveEditionPresetId(id: unknown): EditionPresetId {
  return isEditionPreset(id) ? id : 'default';
}

/** The preset's variables as an inline `style` for the wrapper of an edition page. */
export function editionPresetStyle(id: unknown): CSSProperties {
  return { ...getEditionPreset(id).vars } as CSSProperties;
}

/** Preset id → label shown in the admin */
export const EDITION_PRESET_LABELS: Record<string, string> = Object.fromEntries(
  EDITION_PRESET_IDS.map((id) => [id, EDITION_PRESETS[id].label]),
);

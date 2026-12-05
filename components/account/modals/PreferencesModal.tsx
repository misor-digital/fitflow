'use client';

import { useState } from 'react';
import type { CatalogData, BoxTypeId } from '@/lib/catalog';
import { isPremiumBox } from '@/lib/catalog';
import { deriveWantsPersonalizationSnake } from '@/lib/order';

/** Snake_case personalization payload shared by all save handlers. */
export interface PersonalizationPreferences {
  wants_personalization: boolean;
  sports: string[] | null;
  sport_other: string | null;
  colors: string[] | null;
  flavors: string[] | null;
  flavor_other: string | null;
  dietary: string[] | null;
  dietary_other: string | null;
  size_upper: string | null;
  size_lower: string | null;
  /**
   * Left out when the modal does not offer notes (`showNotes={false}`), so a
   * save never touches the stored notes.
   */
  additional_notes?: string | null;
}

/** Initial field values used to seed the form. */
export interface PersonalizationInitialValues {
  wants_personalization?: boolean;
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
}

interface PreferencesModalProps {
  boxType: string;
  initialValues: PersonalizationInitialValues;
  catalogOptions: CatalogData;
  /**
   * Show the "Допълнителни бележки" section and send the notes on save
   * (default). The thank-you popup hides it: order notes are entered on the
   * order page and a save there must not touch them.
   */
  showNotes?: boolean;
  /** Character limit for the notes (order notes allow fewer than subscription notes). */
  notesMaxLength?: number;
  /** Line under the title. */
  subtitle?: string;
  /** Persists the preferences. Should throw on failure. */
  onSave: (preferences: PersonalizationPreferences) => Promise<void>;
  onSuccess: () => void;
  onClose: () => void;
}

export default function PreferencesModal({
  boxType,
  initialValues,
  catalogOptions,
  showNotes = true,
  notesMaxLength = 1000,
  subtitle = 'Промените ще се отразят в следващата доставка.',
  onSave,
  onSuccess,
  onClose,
}: PreferencesModalProps) {
  const isPremium = isPremiumBox(boxType as BoxTypeId);

  // Local form state initialized from the provided values
  const [sports, setSports] = useState<string[]>(initialValues.sports ?? []);
  const [sportOther, setSportOther] = useState(initialValues.sport_other ?? '');
  const [colors, setColors] = useState<string[]>(initialValues.colors ?? []);
  const [flavors, setFlavors] = useState<string[]>(initialValues.flavors ?? []);
  const [flavorOther, setFlavorOther] = useState(initialValues.flavor_other ?? '');
  const [dietary, setDietary] = useState<string[]>(initialValues.dietary ?? []);
  const [dietaryOther, setDietaryOther] = useState(initialValues.dietary_other ?? '');
  const [sizeUpper, setSizeUpper] = useState(initialValues.size_upper ?? '');
  const [sizeLower, setSizeLower] = useState(initialValues.size_lower ?? '');
  const [notes, setNotes] = useState(initialValues.additional_notes ?? '');

  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedSection, setExpandedSection] = useState<string | null>('sports');

  const sportsOptions = catalogOptions.options?.sports ?? [];
  const colorsOptions = catalogOptions.options?.colors ?? [];
  const flavorsOptions = catalogOptions.options?.flavors ?? [];
  const dietaryOptions = catalogOptions.options?.dietary ?? [];
  const sizesOptions = catalogOptions.options?.sizes ?? [];

  const toggleItem = (array: string[], item: string, setter: (arr: string[]) => void) => {
    if (array.includes(item)) {
      setter(array.filter((i) => i !== item));
    } else {
      setter([...array, item]);
    }
  };

  // 'none' is exclusive: it clears the others, and picking any other clears 'none'.
  const toggleDietary = (item: string) => {
    if (item === 'none') {
      setDietary(dietary.includes('none') ? [] : ['none']);
      return;
    }
    const withoutNone = dietary.filter((d) => d !== 'none');
    setDietary(
      withoutNone.includes(item)
        ? withoutNone.filter((d) => d !== item)
        : [...withoutNone, item],
    );
  };

  const toggleSection = (section: string) => {
    setExpandedSection((prev) => (prev === section ? null : section));
  };

  // Mandatory: dietary (+ detail if 'other'); premium sizes.
  const dietaryValid =
    dietary.length > 0 && (!dietary.includes('other') || dietaryOther.trim() !== '');
  const sizesValid = !isPremium || (!!sizeUpper && !!sizeLower);
  const canSave = dietaryValid && sizesValid;

  const handleSave = async () => {
    if (!canSave) return;
    setLoading(true);
    setError(null);
    try {
      const preferences: PersonalizationPreferences = {
        wants_personalization: deriveWantsPersonalizationSnake({
          sports: sports.length > 0 ? sports : null,
          sport_other: sportOther || null,
          colors: colors.length > 0 ? colors : null,
          flavors: flavors.length > 0 ? flavors : null,
          flavor_other: flavorOther || null,
        }),
        sports: sports.length > 0 ? sports : null,
        sport_other: sportOther || null,
        colors: colors.length > 0 ? colors : null,
        flavors: flavors.length > 0 ? flavors : null,
        flavor_other: flavorOther || null,
        dietary: dietary.length > 0 ? dietary : null,
        dietary_other: dietaryOther || null,
        size_upper: sizeUpper || null,
        size_lower: sizeLower || null,
        ...(showNotes ? { additional_notes: notes || null } : {}),
      };

      await onSave(preferences);
      setSaved(true);
      // Briefly show the success screen before the parent closes/navigates.
      setTimeout(() => onSuccess(), 1200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Възникна грешка. Моля, опитайте отново.');
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/50" onClick={onClose} />
      <div className="relative bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 bg-white border-b border-gray-100 px-6 py-4 rounded-t-xl">
          <h2 className="text-lg font-semibold text-[var(--color-brand-navy)]">
            Промяна на предпочитания
          </h2>
          <p className="text-xs text-gray-500 mt-1">
            {subtitle}
          </p>
        </div>

        <div className="px-6 py-4 space-y-3">
          {/* Sports Section */}
          <AccordionSection
            title="Спорт"
            isOpen={expandedSection === 'sports'}
            onToggle={() => toggleSection('sports')}
                badge={sports.length > 0 ? `${sports.length}` : undefined}
              >
                <div className="flex flex-wrap gap-2">
                  {sportsOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => toggleItem(sports, opt.id, setSports)}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                        sports.includes(opt.id)
                          ? 'bg-[var(--color-brand-orange)] text-white border-transparent'
                          : 'bg-white text-gray-700 border-gray-300 hover:border-gray-400'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {sports.includes('other') && (
                  <input
                    type="text"
                    value={sportOther}
                    onChange={(e) => setSportOther(e.target.value)}
                    placeholder="Друг спорт..."
                    className="mt-2 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-brand-orange)] focus:border-transparent"
                  />
                )}
              </AccordionSection>

              {/* Flavors Section */}
              <AccordionSection
                title="Вкусове"
                isOpen={expandedSection === 'flavors'}
                onToggle={() => toggleSection('flavors')}
                badge={flavors.length > 0 ? `${flavors.length}` : undefined}
              >
                <div className="flex flex-wrap gap-2">
                  {flavorsOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => toggleItem(flavors, opt.id, setFlavors)}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                        flavors.includes(opt.id)
                          ? 'bg-[var(--color-brand-orange)] text-white border-transparent'
                          : 'bg-white text-gray-700 border-gray-300 hover:border-gray-400'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {flavors.includes('other') && (
                  <input
                    type="text"
                    value={flavorOther}
                    onChange={(e) => setFlavorOther(e.target.value)}
                    placeholder="Друг вкус..."
                    className="mt-2 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-brand-orange)] focus:border-transparent"
                  />
                )}
              </AccordionSection>

              {/* Dietary Section */}
              <AccordionSection
                title="Хранителен режим"
                isOpen={expandedSection === 'dietary'}
                onToggle={() => toggleSection('dietary')}
                badge={dietary.length > 0 ? `${dietary.length}` : undefined}
              >
                <div className="flex flex-wrap gap-2">
                  {dietaryOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => toggleDietary(opt.id)}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                        dietary.includes(opt.id)
                          ? 'bg-[var(--color-brand-orange)] text-white border-transparent'
                          : 'bg-white text-gray-700 border-gray-300 hover:border-gray-400'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {dietary.includes('other') && (
                  <input
                    type="text"
                    value={dietaryOther}
                    onChange={(e) => setDietaryOther(e.target.value)}
                    placeholder="Друг хранителен режим..."
                    className="mt-2 w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-brand-orange)] focus:border-transparent"
                  />
                )}
              </AccordionSection>

              {/* Colors Section (premium only) */}
              {isPremium && (
                <AccordionSection
                  title="Цветове"
                  isOpen={expandedSection === 'colors'}
                  onToggle={() => toggleSection('colors')}
                  badge={colors.length > 0 ? `${colors.length}` : undefined}
                >
                  <div className="flex flex-wrap gap-2">
                    {colorsOptions.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => toggleItem(colors, opt.hex, setColors)}
                        className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                          colors.includes(opt.hex)
                            ? 'bg-[var(--color-brand-orange)] text-white border-transparent'
                            : 'bg-white text-gray-700 border-gray-300 hover:border-gray-400'
                        }`}
                      >
                        <span
                          className="w-3 h-3 rounded-full border border-gray-200"
                          style={{ backgroundColor: opt.hex }}
                        />
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </AccordionSection>
              )}

              {/* Sizes Section (premium only) */}
              {isPremium && (
                <AccordionSection
                  title="Размери"
                  isOpen={expandedSection === 'sizes'}
                  onToggle={() => toggleSection('sizes')}
                  badge={sizeUpper || sizeLower ? '✓' : undefined}
                >
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs text-gray-500 mb-1 block">Горна част</label>
                      <select
                        value={sizeUpper}
                        onChange={(e) => setSizeUpper(e.target.value)}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-brand-orange)] focus:border-transparent"
                      >
                        <option value="">Избери...</option>
                        {sizesOptions.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-xs text-gray-500 mb-1 block">Долна част</label>
                      <select
                        value={sizeLower}
                        onChange={(e) => setSizeLower(e.target.value)}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-brand-orange)] focus:border-transparent"
                      >
                        <option value="">Избери...</option>
                        {sizesOptions.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </AccordionSection>
              )}

              {/* Notes Section */}
              {showNotes && (
              <AccordionSection
                title="Допълнителни бележки"
                isOpen={expandedSection === 'notes'}
                onToggle={() => toggleSection('notes')}
                badge={notes ? '✓' : undefined}
              >
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Споделете допълнителни предпочитания..."
                  maxLength={notesMaxLength}
                  rows={3}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-brand-orange)] focus:border-transparent resize-none"
                />
              </AccordionSection>
              )}
        </div>

        {/* Footer */}
        <div className="sticky bottom-0 bg-white border-t border-gray-100 px-6 py-4 rounded-b-xl">
          {error && (
            <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2 mb-3">{error}</p>
          )}
          {!canSave && !error && (
            <p className="text-xs text-gray-500 mb-3">
              {isPremium
                ? 'Изберете хранителен режим и размери, за да запазите.'
                : 'Изберете хранителен режим, за да запазите.'}
            </p>
          )}
          <div className="flex gap-3 justify-end">
            <button
              onClick={onClose}
              disabled={loading}
              className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 transition-colors disabled:opacity-50"
            >
              Отказ
            </button>
            <button
              onClick={handleSave}
              disabled={loading || !canSave}
              className="px-4 py-2 text-sm font-medium text-white bg-[var(--color-brand-orange)] rounded-lg hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              {loading ? 'Запазване...' : 'Запази'}
            </button>
          </div>
        </div>
      </div>

      {(loading || saved) && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-white/85 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-3 text-center">
            {saved ? (
              <>
                <div className="w-14 h-14 rounded-full bg-green-100 flex items-center justify-center animate-[scaleIn_0.4s_ease-out]">
                  <svg className="w-7 h-7 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                  </svg>
                </div>
                <p className="text-base font-semibold text-[var(--color-brand-navy)]">Запазено!</p>
              </>
            ) : (
              <>
                <div className="animate-spin w-10 h-10 border-4 border-[var(--color-brand-orange)] border-t-transparent rounded-full" />
                <p className="text-sm font-medium text-gray-600">Запазване...</p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Accordion Section sub-component
// ============================================================================

function AccordionSection({
  title,
  isOpen,
  onToggle,
  badge,
  children,
}: {
  title: string;
  isOpen: boolean;
  onToggle: () => void;
  badge?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="border border-gray-200 rounded-lg overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        className="w-full flex items-center justify-between px-4 py-3 text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors"
      >
        <div className="flex items-center gap-2">
          <span>{title}</span>
          {badge && (
            <span className="bg-[var(--color-brand-orange)] text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full min-w-[18px] text-center">
              {badge}
            </span>
          )}
        </div>
        <span className="text-xs text-gray-400">{isOpen ? '▲' : '▼'}</span>
      </button>
      {isOpen && <div className="px-4 pb-4">{children}</div>}
    </div>
  );
}

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { EditionStorefront } from '@/lib/data/edition-storefront';
import type { EditionItemInput } from '@/lib/order/types';
import type { PricesMap } from '@/lib/catalog';
import type { EditionMode, EditionTier } from '@/lib/supabase/types';
import { useOrderStore, useOrderStoreHydrated } from '@/store/orderStore';
import { reserveBox, releaseReservation, soldOutNames } from '@/lib/editions/reservation-client';
import {
  SOLD_OUT_NOTICE_KEY,
  editionDraftKey,
  indexVariants,
  keepFittingItems,
  mergeItems,
  pruneItems,
  rememberItems,
  soldOutMessage,
  toEditionItem,
} from '@/lib/editions/wizard';
import { editionPresetStyle, getEditionPreset, resolveEditionPresetId } from '@/lib/editions/presets';
import { messagesFor } from '@/lib/editions/messages';
import ModePicker from './ModePicker';
import TierPicker from './TierPicker';
import SizePicker from './SizePicker';
import SlotSection, { type SectionLock } from './SlotSection';

interface EditionPageProps {
  storefront: EditionStorefront;
  prices: PricesMap;
}

const COMMENT_MAX_LENGTH = 2000;
const CLEAR_SELECTION_PROMPT = 'Избраните продукти ще бъдат изчистени. Продължаваш ли?';
const RELEASE_FAILED_MESSAGE = 'Не успяхме да освободим избраните продукти. Моля, опитай отново.';
const REFRESH_FAILED_MESSAGE = 'Не успяхме да обновим наличностите. Моля, опитай отново.';

/**
 * The page visit that is currently open (null when the edition page is not shown). A
 * reservation answer is used only by the visit that asked for it, so an answer arriving
 * after the customer left, or came back, can never switch the checkout to a stale box.
 */
let activeWizardVisit: string | null = null;
const LIMIT_MESSAGE_MS = 4000;

/** Same variants with the same quantities (names are ignored). */
function sameQuantities(a: EditionItemInput[], b: EditionItemInput[]): boolean {
  return (
    a.length === b.length &&
    a.every((item, i) => item.variantId === b[i].variantId && item.quantity === b[i].quantity)
  );
}

/**
 * The edition page: choose standard or premium, give sizes when the box has
 * clothing, fill every slot from stock, write a comment and continue to
 * reservation and checkout. The choices live in the order store, so going back
 * from checkout shows the wizard as it was.
 */
export default function EditionPage({ storefront: initialStorefront, prices }: EditionPageProps) {
  const router = useRouter();
  const hydrated = useOrderStoreHydrated();
  const [storefront, setStorefront] = useState(initialStorefront);
  const { edition } = storefront;

  const storeSlug = useOrderStore((s) => s.editionSlug);
  const storeMode = useOrderStore((s) => s.editionMode);
  const storeTier = useOrderStore((s) => s.editionTier);
  const storeItems = useOrderStore((s) => s.editionItems);
  const storeSizeUpper = useOrderStore((s) => s.editionSizeUpper);
  const storeSizeLower = useOrderStore((s) => s.editionSizeLower);
  const comment = useOrderStore((s) => s.editionComment);
  const promoCode = useOrderStore((s) => s.promoCode);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reserving, setReserving] = useState(false);
  // Staff-pick-only editions start with the settle (release + refresh) pending: Continue stays disabled
  const [switching, setSwitching] = useState(edition.modes.length === 1 && edition.modes[0] === 'staff_pick');
  const staffPickSettled = useRef(false);
  const settleStarted = useRef(false);
  const [settleFailed, setSettleFailed] = useState(false);
  const [limitCategory, setLimitCategory] = useState<string | null>(null);
  const [promoPrices, setPromoPrices] = useState<PricesMap>(prices);
  const noticeRead = useRef(false);
  const visitRef = useRef<string | null>(null);
  const commentRef = useRef<HTMLTextAreaElement>(null);

  // A new visit id each time the page is shown
  useEffect(() => {
    const visit = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    visitRef.current = visit;
    activeWizardVisit = visit;
    return () => {
      if (activeWizardVisit === visit) activeWizardVisit = null;
      visitRef.current = null;
    };
  }, []);

  // The prices with the customer's promo code, like the order flow shows them
  useEffect(() => {
    if (!promoCode) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/catalog?type=prices&promoCode=${encodeURIComponent(promoCode)}`);
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && data.prices) setPromoPrices(data.prices);
      } catch {
        // keep the current prices on a network error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [promoCode]);
  const shownPrices = promoCode ? promoPrices : prices;

  // Start (or resume) this edition's draft once the stored state is read
  const modesKey = edition.modes.join(',');
  useEffect(() => {
    if (!hydrated) return;
    useOrderStore.getState().enterEdition({
      slug: edition.slug,
      name: edition.name,
      deliveryWorkingDays: edition.deliveryWorkingDays,
      modes: modesKey.split(',') as EditionMode[],
    });
  }, [hydrated, edition.slug, edition.name, edition.deliveryWorkingDays, modesKey]);

  // Items sold out at checkout: say so once
  useEffect(() => {
    if (!hydrated || noticeRead.current) return;
    noticeRead.current = true;
    try {
      const raw = sessionStorage.getItem(SOLD_OUT_NOTICE_KEY);
      if (!raw) return;
      sessionStorage.removeItem(SOLD_OUT_NOTICE_KEY);
      const names: unknown = JSON.parse(raw);
      if (Array.isArray(names) && names.length > 0) {
        const message = soldOutMessage(names.filter((n): n is string => typeof n === 'string'));
        queueMicrotask(() => setNotice(message));
      }
    } catch {
      // an unreadable notice is not worth showing
    }
  }, [hydrated]);

  const sameEdition = hydrated && storeSlug === edition.slug;
  // The way of ordering: a single offered mode is preselected; with both the customer chooses first
  const offersBoth = edition.modes.length > 1;
  const mode: EditionMode | null = offersBoth
    ? sameEdition && storeMode && edition.modes.includes(storeMode)
      ? storeMode
      : null
    : edition.modes[0];
  const staffPick = mode === 'staff_pick';
  const tierData = (sameEdition && storefront.tiers.find((t) => t.tier === storeTier)) || null;
  const needsSizes = tierData?.needsSizes ?? false;
  const sizeUpper = sameEdition && needsSizes ? storeSizeUpper : '';
  const sizeLower = sameEdition && needsSizes ? storeSizeLower : '';
  const sizesChosen = !needsSizes || (Boolean(sizeUpper) && Boolean(sizeLower));

  const index = useMemo(() => indexVariants(storefront), [storefront]);
  // "Остави избора на нас" has no items: the wizard selection belongs to "Избери сам" only
  const items = useMemo(
    () =>
      sameEdition && mode === 'self_pick' ? pruneItems(storeItems, tierData, sizeUpper, sizeLower, index) : [],
    [sameEdition, mode, storeItems, tierData, sizeUpper, sizeLower, index],
  );

  // Drop what is no longer valid (a sold-out variant that was removed, a size that changed ...)
  useEffect(() => {
    if (!sameEdition) return;
    const state = useOrderStore.getState();
    if (state.editionSlug === edition.slug && !sameQuantities(state.editionItems, items)) {
      state.updateEditionDraft({ items });
    }
  }, [sameEdition, items, edition.slug]);

  // Remembered items of variants the page no longer offers are forgotten; those of other tiers stay
  useEffect(() => {
    if (!sameEdition) return;
    const state = useOrderStore.getState();
    const known = state.editionMemory.items.filter((item) => index.has(item.variantId));
    if (known.length !== state.editionMemory.items.length) state.updateEditionMemory({ items: known });
  }, [sameEdition, index]);

  // The "you can choose up to N" message goes away by itself
  useEffect(() => {
    if (!limitCategory) return;
    const timer = setTimeout(() => setLimitCategory(null), LIMIT_MESSAGE_MS);
    return () => clearTimeout(timer);
  }, [limitCategory]);

  const quantities = useMemo(() => new Map(items.map((i) => [i.variantId, i.quantity])), [items]);

  function countIn(categoryId: string, list: EditionItemInput[] = items): number {
    return list.reduce(
      (sum, item) => (index.get(item.variantId)?.category.id === categoryId ? sum + item.quantity : sum),
      0,
    );
  }

  const complete =
    tierData !== null &&
    sizesChosen &&
    tierData.slots.every((slot) => countIn(slot.categoryId) === slot.quantity);
  // "Остави избора на нас" needs only the tier (that can still be filled) and the sizes
  const staffPickComplete = tierData !== null && tierData.staffPickAvailable && sizesChosen;

  const lock: SectionLock = !tierData ? 'tier' : !sizesChosen ? 'size' : null;
  // Customer messages for the chosen tier and way of ordering (none until both are chosen)
  const shownMessages = messagesFor(edition.messages, tierData?.tier, mode);
  // Before a tier is chosen the sections of the first tier are shown, dimmed
  const shownSlots = (tierData ?? storefront.tiers[0])?.slots ?? [];

  function commitItems(next: EditionItemInput[]) {
    const state = useOrderStore.getState();
    state.updateEditionDraft({ items: next });
    state.updateEditionMemory({ items: rememberItems(next, state.editionMemory.items, tierData, index) });
  }

  function selectTier(tier: EditionTier) {
    if (tier === storeTier) return;
    const next = storefront.tiers.find((t) => t.tier === tier) ?? null;
    const memory = useOrderStore.getState().editionMemory;
    // A tier with clothing gets the sizes back that were chosen earlier
    const keepSizes = next?.needsSizes ?? false;
    const nextUpper = keepSizes ? storeSizeUpper || memory.sizeUpper : '';
    const nextLower = keepSizes ? storeSizeLower || memory.sizeLower : '';

    if (staffPick) {
      useOrderStore.getState().updateEditionDraft({ tier, sizeUpper: nextUpper, sizeLower: nextLower, items: [] });
      return;
    }
    // Items of categories the new tier also has carry over; remembered ones (the garment) come back
    const merged = mergeItems(items, memory.items);
    const nextItems = pruneItems(merged, next, nextUpper, nextLower, index);
    useOrderStore.getState().updateEditionDraft({ tier, sizeUpper: nextUpper, sizeLower: nextLower, items: nextItems });
    useOrderStore.getState().updateEditionMemory({ items: rememberItems(nextItems, merged, next, index) });
  }

  function changeSize(part: 'upper' | 'lower', size: string) {
    const nextUpper = part === 'upper' ? size : sizeUpper;
    const nextLower = part === 'lower' ? size : sizeLower;
    const memory = useOrderStore.getState().editionMemory;
    useOrderStore.getState().updateEditionDraft({
      sizeUpper: nextUpper,
      sizeLower: nextLower,
      items: pruneItems(items, tierData, nextUpper, nextLower, index),
    });
    // A new size is a new choice: garments in the old size are not brought back later
    useOrderStore.getState().updateEditionMemory({
      sizeUpper: nextUpper,
      sizeLower: nextLower,
      items: keepFittingItems(memory.items, nextUpper, nextLower, index),
    });
  }

  function setQuantity(variantId: string, quantity: number) {
    const location = index.get(variantId);
    if (!location) return;
    const others = items.filter((i) => i.variantId !== variantId);
    if (quantity <= 0) return commitItems(others);
    const entry = toEditionItem(location, quantity);
    const exists = items.some((i) => i.variantId === variantId);
    commitItems(exists ? items.map((i) => (i.variantId === variantId ? entry : i)) : [...others, entry]);
  }

  function selectVariant(variantId: string) {
    const location = index.get(variantId);
    const slot = tierData?.slots.find((s) => s.categoryId === location?.category.id);
    if (!location || !slot) return;

    if ((quantities.get(variantId) ?? 0) > 0) return setQuantity(variantId, 0);

    // One place: the new choice replaces the old one
    if (slot.quantity === 1) {
      const kept = items.filter((i) => index.get(i.variantId)?.category.id !== slot.categoryId);
      return commitItems([...kept, toEditionItem(location, 1)]);
    }

    if (countIn(slot.categoryId) >= slot.quantity) return setLimitCategory(slot.categoryId);
    if (location.variant.available < 1) return;
    setQuantity(variantId, 1);
  }

  function stepVariant(variantId: string, delta: 1 | -1) {
    const location = index.get(variantId);
    const slot = tierData?.slots.find((s) => s.categoryId === location?.category.id);
    if (!location || !slot) return;
    const quantity = quantities.get(variantId) ?? 0;

    if (delta < 0) return setQuantity(variantId, quantity - 1);
    if (countIn(slot.categoryId) >= slot.quantity) return setLimitCategory(slot.categoryId);
    if (quantity >= location.variant.available) return;
    setQuantity(variantId, quantity + 1);
  }

  /** "Изчисти": the section's products go, also from what the page remembers. */
  function clearCategory(categoryId: string) {
    if (reserving || switching) return;
    commitItems(items.filter((item) => index.get(item.variantId)?.category.id !== categoryId));
  }

  /** "Изчисти всички продукти": tier, sizes, comment and the way of ordering stay. */
  function clearAll() {
    if (reserving || switching || !confirm(CLEAR_SELECTION_PROMPT)) return;
    const state = useOrderStore.getState();
    state.updateEditionDraft({ items: [] });
    state.updateEditionMemory({ items: [] });
  }

  /** Fetch the storefront again; false when it could not be read (the page keeps what it has). */
  async function reloadStorefront(): Promise<boolean> {
    try {
      const response = await fetch(`/api/editions/${encodeURIComponent(edition.slug)}`, { cache: 'no-store' });
      if (!response.ok) return false;
      setStorefront(await response.json());
      return true;
    } catch {
      // the page keeps what it has; the next try will say again
      return false;
    }
  }

  /** Whether this page instance is still the open one (it was not left or opened anew since). */
  const isPageLive = () => visitRef.current !== null && activeWizardVisit === visitRef.current;

  /**
   * Give the visitor's own hold back on the server (it does nothing when there is none: the
   * local reservation fields may have been cleared by an edit while the hold lives on), drop
   * the stale local reservation metadata and read the availability again, because the old
   * figures counted that hold. 'failed' shows its error; 'stale' means the visitor left the
   * page (or opened it anew) while a request was out: the answer is dropped silently and
   * nothing is written to the shared order store, which may have moved on to a checkout.
   */
  async function releaseAndRefresh(): Promise<'ok' | 'failed' | 'stale'> {
    const released = await releaseReservation(edition.slug);
    if (!isPageLive()) return 'stale';
    if (!released) {
      setError(RELEASE_FAILED_MESSAGE);
      return 'failed';
    }
    // Only the reservation metadata: the box itself (items, tier, sizes, comment, order type) is untouched
    useOrderStore.getState().clearEditionReservation();
    const refreshed = await reloadStorefront();
    if (!isPageLive()) return 'stale';
    if (!refreshed) {
      setError(REFRESH_FAILED_MESSAGE);
      return 'failed';
    }
    return 'ok';
  }

  /** Choose "Избери сам" or "Остави избора на нас"; see releaseAndRefresh for the way to staff-pick. */
  async function selectMode(next: EditionMode) {
    if (next === mode || switching || reserving) return;
    const state = useOrderStore.getState();
    setError(null);
    setNotice(null);

    if (next === 'staff_pick') {
      if (mode === 'self_pick' && state.editionItems.length > 0 && !confirm(CLEAR_SELECTION_PROMPT)) return;

      setSwitching(true);
      try {
        const result = await releaseAndRefresh();
        if (result !== 'ok') return;
        staffPickSettled.current = true;
        setSettleFailed(false);
        useOrderStore.getState().setEditionMode(next);
      } finally {
        setSwitching(false);
      }
      return;
    }

    useOrderStore.getState().setEditionMode(next);
    // Back to "Избери сам": the products chosen before come back (stock is checked again on Continue)
    const afterSwitch = useOrderStore.getState();
    const restored = pruneItems(afterSwitch.editionMemory.items, tierData, sizeUpper, sizeLower, index);
    if (restored.length > 0) afterSwitch.updateEditionDraft({ items: restored });
  }

  // The page can end up in staff-pick mode without a click on a mode card: an edition that
  // only offers "Остави избора на нас" preselects it, and a kept draft returns to it. The
  // visitor may still hold a self-pick box FOR THIS EDITION (made before it changed, or in
  // another tab), so the same release-and-refresh runs; Continue stays disabled until it
  // has succeeded. The visit counts as settled only then; a failure offers a retry.
  async function settleStaffPick() {
    setSwitching(true);
    setError(null);
    try {
      const result = await releaseAndRefresh();
      if (result === 'stale') return;
      staffPickSettled.current = result === 'ok';
      setSettleFailed(result === 'failed');
    } finally {
      setSwitching(false);
    }
  }

  useEffect(() => {
    if (!hydrated || !staffPick || staffPickSettled.current || settleStarted.current) return;
    settleStarted.current = true;
    void settleStaffPick();
    // settleStaffPick only uses the edition's slug and stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, staffPick]);

  /** "Остави избора на нас": nothing is reserved, the choice goes straight to the order steps. */
  function handleContinueStaffPick() {
    if (!staffPickComplete || !tierData) return;
    // What is typed in the comment box is what is ordered, even if its last change event was missed
    const typedComment = commentRef.current?.value;
    if (typedComment !== undefined && typedComment !== useOrderStore.getState().editionComment) {
      useOrderStore.getState().updateEditionDraft({ comment: typedComment });
    }
    useOrderStore.getState().applyStaffPickChoice({
      tier: tierData.tier,
      sizeUpper: needsSizes ? sizeUpper : null,
      sizeLower: needsSizes ? sizeLower : null,
    });
    router.push(`/order?edition=${encodeURIComponent(edition.slug)}`);
  }

  async function handleContinue() {
    if (!complete || !tierData || reserving || switching) return;
    // What is typed in the comment box is what is ordered, even if its last change event was missed
    const typedComment = commentRef.current?.value;
    if (typedComment !== undefined && typedComment !== useOrderStore.getState().editionComment) {
      useOrderStore.getState().updateEditionDraft({ comment: typedComment });
    }
    setReserving(true);
    setError(null);
    setNotice(null);

    // The box and the page visit this request is for: if the customer changes the box, or
    // leaves the page, while we wait, the answer is not applied
    const draftKey = editionDraftKey(useOrderStore.getState());
    const visit = visitRef.current;
    const result = await reserveBox(edition.slug, { tier: tierData.tier, sizeUpper, sizeLower, items });

    if (visit === null || activeWizardVisit !== visit) {
      // Nobody is waiting for this answer any more: no redirect and nothing is applied.
      // The hold it made runs out by itself (15 minutes); it is not released from here,
      // because the visitor's cookie may meanwhile belong to a newer hold made in another tab.
      return;
    }
    const unchanged = editionDraftKey(useOrderStore.getState()) === draftKey;

    if (result.ok) {
      if (unchanged && useOrderStore.getState().applyEditionReservation(result.reservation, draftKey)) {
        router.push(`/order?edition=${encodeURIComponent(edition.slug)}`);
        return;
      }
      // The box changed meanwhile: the held items are not the ones now shown; reserve again from the page
      setReserving(false);
      return;
    }

    setReserving(false);
    if (!unchanged) return;
    if (result.soldOut.length > 0) {
      const gone = new Set(result.soldOut.map((s) => s.variantId));
      commitItems(items.filter((i) => !gone.has(i.variantId)));
      setNotice(soldOutMessage(soldOutNames(result.soldOut)));
      await reloadStorefront();
    } else {
      setError(result.error);
    }
  }

  const preset = getEditionPreset(edition.preset);
  const Decoration = preset.Decoration;

  return (
    <div
      data-edition-preset={resolveEditionPresetId(edition.preset)}
      style={editionPresetStyle(edition.preset)}
      className="min-h-screen bg-white text-[var(--edition-ink)]"
    >
      <section className="relative overflow-hidden bg-[var(--edition-ink)] px-4 pb-12 pt-28 sm:px-5 sm:pb-16 sm:pt-32">
        {Decoration && <Decoration />}
        <div className="relative mx-auto max-w-3xl text-center">
          <h1 className="mb-4 text-3xl font-bold tracking-wide text-white sm:text-4xl md:text-5xl">{edition.name}</h1>
          {edition.intro && <p className="mx-auto max-w-xl text-base text-white/80 sm:text-lg">{edition.intro}</p>}
        </div>
      </section>

      <div className="mx-auto max-w-5xl space-y-8 px-4 py-10 sm:space-y-10 sm:px-5 sm:py-12">
        {notice && (
          <div role="alert" className="rounded-xl border-l-4 border-[var(--edition-accent)] bg-[var(--edition-accent-soft)] p-4 text-sm font-semibold text-[var(--edition-ink)]">
            {notice}
          </div>
        )}
        {error && (
          <div role="alert" className="rounded-xl bg-red-50 p-4 text-sm font-semibold text-red-700">
            {error}
            {settleFailed && (
              <button
                type="button"
                onClick={settleStaffPick}
                disabled={switching}
                className="mt-3 block rounded-full bg-red-700 px-5 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                Опитай отново
              </button>
            )}
          </div>
        )}

        {!hydrated ? (
          <div className="flex min-h-[40vh] items-center justify-center">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-[var(--edition-accent)] border-t-transparent" />
          </div>
        ) : (
          <>
            {offersBoth && <ModePicker modes={edition.modes} selected={mode} onSelect={selectMode} />}

            {mode && (
              <>
                <TierPicker
                  tiers={storefront.tiers}
                  selected={tierData?.tier ?? null}
                  prices={shownPrices}
                  onSelect={selectTier}
                  staffPick={staffPick}
                />

                {shownMessages.length > 0 && (
                  <div className="mx-auto max-w-2xl space-y-2">
                    {shownMessages.map((body, i) => (
                      <p
                        key={i}
                        role="note"
                        className="whitespace-pre-line rounded-xl border-l-4 border-[var(--edition-accent)] bg-[var(--edition-accent-soft)] p-4 text-sm font-semibold text-[var(--edition-ink)]"
                      >
                        {body}
                      </p>
                    ))}
                  </div>
                )}

                {needsSizes && (
                  <SizePicker
                    sizes={storefront.sizes}
                    sizeUpper={sizeUpper}
                    sizeLower={sizeLower}
                    onChange={changeSize}
                    description={staffPick ? 'Ще подберем облекло в твоя размер.' : undefined}
                  />
                )}

                {!staffPick &&
                  (tierData && needsSizes && !sizesChosen ? (
                    <p className="rounded-2xl bg-gray-50 p-6 text-center text-base font-semibold text-gray-600">
                      Избери размер, за да видиш продуктите.
                    </p>
                  ) : (
                    <div className="space-y-6">
                      {tierData && items.length > 0 && (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={clearAll}
                            disabled={reserving || switching}
                            className="rounded-full border-2 border-gray-300 px-4 py-1.5 text-sm font-semibold text-[var(--edition-ink)] transition-colors hover:border-[var(--edition-accent)] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            Изчисти всички продукти
                          </button>
                        </div>
                      )}
                      {shownSlots.map((slot) => (
                        <SlotSection
                          key={slot.categoryId}
                          slot={slot}
                          category={storefront.categories.find((c) => c.id === slot.categoryId)}
                          lock={lock}
                          count={lock === 'tier' ? 0 : countIn(slot.categoryId)}
                          overLimit={limitCategory === slot.categoryId}
                          sizeUpper={sizeUpper}
                          sizeLower={sizeLower}
                          quantities={quantities}
                          onSelect={selectVariant}
                          onStep={stepVariant}
                          onClear={() => clearCategory(slot.categoryId)}
                          clearDisabled={reserving || switching}
                        />
                      ))}
                    </div>
                  ))}

                <section>
                  <label htmlFor="edition-comment" className="mb-2 block text-lg font-bold text-[var(--edition-ink)]">
                    Коментар (по желание)
                  </label>
                  <textarea
                    id="edition-comment"
                    ref={commentRef}
                    rows={3}
                    maxLength={COMMENT_MAX_LENGTH}
                    value={comment}
                    aria-describedby={staffPick ? 'edition-comment-help' : undefined}
                    onChange={(event) => useOrderStore.getState().updateEditionDraft({ comment: event.target.value })}
                    className="w-full rounded-xl border-2 border-gray-200 bg-[var(--edition-surface)] p-3 text-sm text-gray-800 focus:border-[var(--edition-accent)] focus:outline-none"
                  />
                  {staffPick && (
                    <p id="edition-comment-help" className="mt-2 text-sm text-gray-600">
                      Ако имаш алергии или продукти, които не искаш, напиши ги тук.
                    </p>
                  )}
                </section>
              </>
            )}
          </>
        )}
      </div>

      {mode && (
        <div className="sticky bottom-0 z-30 border-t border-gray-200 bg-white/95 shadow-[0_-4px_12px_rgba(0,0,0,0.08)] backdrop-blur-sm">
          <div className="mx-auto flex max-w-5xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold text-[var(--edition-ink)]">
              {!staffPick &&
                tierData?.slots.map((slot) => (
                  <li key={slot.categoryId}>
                    {slot.categoryName} {countIn(slot.categoryId)}/{slot.quantity}
                  </li>
                ))}
            </ul>
            <button
              type="button"
              disabled={
                staffPick ? !staffPickComplete || switching || settleFailed : !complete || reserving || switching
              }
              onClick={staffPick ? handleContinueStaffPick : handleContinue}
              className="rounded-full bg-[var(--edition-accent)] px-6 py-3 text-sm font-semibold uppercase tracking-wide text-white shadow-lg transition-all hover:-translate-y-0.5 hover:shadow-xl disabled:cursor-not-allowed disabled:bg-gray-300 disabled:shadow-none disabled:hover:translate-y-0 sm:px-8"
            >
              {reserving ? 'Запазваме продуктите…' : 'Продължи към данни за доставка'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

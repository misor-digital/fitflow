/**
 * Order Store
 *
 * Client-side state management for the order flow.
 * Uses Zustand with persistence to maintain state across step transitions.
 *
 * NOTE: This store holds raw user input. Derived state (isPremium, validation, etc.)
 * should be computed using functions from @/lib/order/derived
 */

import { useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { BoxTypeId, UserInput } from '@/lib/catalog';
import type { OrderUserInput, OrderStep, AddressInput, DeliveryMethod, SpeedyOfficeSelection, EditionItemInput } from '@/lib/order';
import { INITIAL_ORDER_INPUT } from '@/lib/order';
import { TIER_BOX_TYPE } from '@/lib/editions/tiers';
import { EMPTY_EDITION_MEMORY, editionDraftKey, type EditionMemory } from '@/lib/editions/wizard';
import { isImmediateOrderType } from '@/lib/order/immediate';
import type { EditionMode, EditionTier } from '@/lib/supabase/types';

/**
 * Order store state and actions
 */
interface OrderStore extends OrderUserInput {
  // Navigation
  currentStep: OrderStep;

  // Step 1
  setBoxType: (boxType: BoxTypeId | null) => void;
  setFrequency: (frequency: string) => void;

  // Step 2 - personalization
  setPersonalization: (wants: boolean) => void;
  setSports: (sports: string[]) => void;
  setSportOther: (other: string) => void;
  setColors: (colors: string[]) => void;
  setFlavors: (flavors: string[]) => void;
  setFlavorOther: (other: string) => void;
  setSizes: (upper: string, lower: string) => void;
  setDietary: (dietary: string[]) => void;
  setDietaryOther: (other: string) => void;
  setAdditionalNotes: (notes: string) => void;

  // Step 3
  setGuestMode: (isGuest: boolean) => void;
  setContactInfo: (firstName: string, lastName: string, email: string, phone: string) => void;
  setSelectedAddressId: (id: string | null) => void;
  setAddress: (address: Partial<AddressInput>) => void;
  setDeliveryMethod: (method: DeliveryMethod) => void;
  setSpeedyOffice: (office: SpeedyOfficeSelection | null) => void;

  // Promo
  setPromoCode: (code: string | null) => void;

  // Conversion
  setConversionToken: (token: string | null) => void;
  prefillFromConversion: (source: UserInput) => void;

  // Delivery cycle
  setDeliveryCycleId: (id: string | null) => void;
  setOrderType: (type: string | null) => void;
  resetSubscriptionFields: () => void;

  // Admin: on-behalf ordering
  setOnBehalfOfUserId: (id: string | null) => void;

  // Special box ("Специални кутии")
  /** Start (or resume) building a box of this edition; a draft of another edition is dropped */
  enterEdition: (edition: {
    slug: string;
    name: string;
    deliveryWorkingDays: number;
    /** The ways the edition can be ordered: a single one is preselected, with two the customer chooses */
    modes: EditionMode[];
  }) => void;
  /**
   * Choose between "Избери сам" and "Остави избора на нас". The tier and sizes are kept. A
   * staff-pick box has no items and no reservation, so those are cleared when switching to it
   * (the caller releases the reservation on the server first); a checkout prepared for the
   * other way is no longer valid.
   */
  setEditionMode: (mode: EditionMode) => void;
  /**
   * The visitor's hold was given back on the server: forget the stored reservation (id and
   * expiry) and nothing else. Not an edit of the box: items, tier, sizes, comment and the
   * order type stay as they are.
   */
  clearEditionReservation: () => void;
  /**
   * "Остави избора на нас": the customer continues with the chosen tier and sizes. From now on
   * the store describes an immediate staff-pick order, at the details step. No items, no reservation.
   */
  applyStaffPickChoice: (choice: {
    tier: EditionTier;
    sizeUpper: string | null;
    sizeLower: string | null;
  }) => void;
  /** Change the draft; a change to the tier, sizes or items makes the old reservation stale */
  updateEditionDraft: (draft: {
    tier?: EditionTier | null;
    items?: EditionItemInput[];
    comment?: string;
    sizeUpper?: string;
    sizeLower?: string;
  }) => void;
  /**
   * Hold the same box again: applied only while the stored draft still has the given key
   * (see editionDraftKey); returns whether it was applied.
   */
  renewReservation: (draftKey: string, reservationId: string, expiresAt: string) => boolean;
  /**
   * A reservation was made: from now on the store describes an immediate order, at the details
   * step. Applied only while the stored draft still has the given key; returns whether it was applied.
   */
  applyEditionReservation: (
    reservation: {
      reservationId: string;
      expiresAt: string;
      tier: EditionTier;
      sizeUpper: string | null;
      sizeLower: string | null;
      items: EditionItemInput[];
    },
    draftKey: string,
  ) => boolean;
  clearEdition: () => void;

  /**
   * Choices the edition page remembers while the customer switches tiers and ways of ordering
   * (see EditionMemory). Belongs to the current edition; never sent to the server.
   */
  editionMemory: EditionMemory;
  updateEditionMemory: (memory: Partial<EditionMemory>) => void;
  /**
   * A "Запази отново" request is in flight (null when none). Kept here, not in a component,
   * so it survives leaving and returning to the checkout. It is released only when the request
   * has resolved (success or failure) and is never persisted, so a reload clears it.
   */
  reservationRenewing: { startedAt: number } | null;
  /** Take the renewal lock; returns its start time (the token to finish it with) */
  startRenewal: () => number;
  /** Release the lock taken at `startedAt` (a newer lock is left alone) */
  finishRenewal: (startedAt: number) => void;

  // Navigation
  setStep: (step: OrderStep) => void;
  goToNextStep: () => void;
  goToPreviousStep: () => void;

  // Reset
  reset: () => void;
}

/**
 * Create the order store with persistence
 */
export const useOrderStore = create<OrderStore>()(
  persist(
    (set, get) => ({
      // Initial state
      ...INITIAL_ORDER_INPUT,
      currentStep: 1 as OrderStep,
      reservationRenewing: null,
      editionMemory: EMPTY_EDITION_MEMORY,

      // Step 1: Box Selection
      setBoxType: (boxType) => set({ boxType }),
      setFrequency: (frequency) => set({ frequency }),

      // Step 2: Personalization
      setPersonalization: (wants) => set({ wantsPersonalization: wants }),
      setSports: (sports) => set({ sports }),
      setSportOther: (other) => set({ sportOther: other }),
      setColors: (colors) => set({ colors }),
      setFlavors: (flavors) => set({ flavors }),
      setFlavorOther: (other) => set({ flavorOther: other }),
      setSizes: (upper, lower) => set({ sizeUpper: upper, sizeLower: lower }),
      setDietary: (dietary) => set({ dietary }),
      setDietaryOther: (other) => set({ dietaryOther: other }),
      setAdditionalNotes: (notes) => set({ additionalNotes: notes }),

      // Step 3: Identity & Address
      setGuestMode: (isGuest) => set({ isGuest }),
      setContactInfo: (firstName, lastName, email, phone) =>
        set({ firstName, lastName, email, phone }),
      setSelectedAddressId: (id) => set({ selectedAddressId: id }),
      setAddress: (partial) =>
        set((state) => ({
          address: { ...state.address, ...partial },
        })),

      // Delivery method
      setDeliveryMethod: (method) => {
        if (method === 'address') {
          set({ deliveryMethod: method, speedyOffice: null });
        } else {
          set({ deliveryMethod: method, selectedAddressId: null });
        }
      },
      setSpeedyOffice: (office) => set({ speedyOffice: office }),

      // Promo
      setPromoCode: (code) => set({ promoCode: code }),

      // Conversion
      setConversionToken: (token) => set({ conversionToken: token }),

      prefillFromConversion: (source) =>
        set({
          boxType: source.boxType,
          frequency: 'monthly',
          wantsPersonalization: source.wantsPersonalization,
          sports: source.sports,
          sportOther: source.sportOther,
          colors: source.colors,
          flavors: source.flavors,
          flavorOther: source.flavorOther,
          sizeUpper: source.sizeUpper,
          sizeLower: source.sizeLower,
          dietary: source.dietary,
          dietaryOther: source.dietaryOther,
          additionalNotes: source.additionalNotes,
          promoCode: source.promoCode,
        }),

      // Delivery cycle
      setDeliveryCycleId: (id) => set({ deliveryCycleId: id }),
      setOrderType: (type) => set({ orderType: type }),
      resetSubscriptionFields: () => set({
        orderType: null,
        deliveryCycleId: null,
      }),

      // Admin: on-behalf ordering
      setOnBehalfOfUserId: (id) => set({ onBehalfOfUserId: id }),

      // Special box
      enterEdition: (edition) =>
        set((state) => {
          // A conversion or an order on behalf of a customer never mixes with a special box:
          // it is always the visitor's own order, so that checkout state starts empty.
          const delegated = !!(state.conversionToken || state.onBehalfOfUserId);
          const keepDraft = !delegated && state.editionSlug === edition.slug;
          // A kept draft keeps its way of ordering while the edition still offers it
          const keptMode = keepDraft && state.editionMode && edition.modes.includes(state.editionMode)
            ? state.editionMode
            : null;
          return {
            ...(delegated ? { ...INITIAL_ORDER_INPUT, currentStep: 1 as OrderStep } : {}),
            editionSlug: edition.slug,
            editionName: edition.name,
            editionMode: keptMode ?? (edition.modes.length === 1 ? edition.modes[0] : null),
            editionDeliveryWorkingDays: edition.deliveryWorkingDays,
            ...(keepDraft
              ? {}
              : {
                  editionTier: null,
                  editionItems: [],
                  editionComment: '',
                  editionSizeUpper: '',
                  editionSizeLower: '',
                  editionMemory: EMPTY_EDITION_MEMORY,
                  reservationId: null,
                  reservationExpiresAt: null,
                }),
          };
        }),
      updateEditionDraft: (draft) =>
        set((state) => {
          const next: Partial<OrderStore> = {};
          let changesContents = false;
          if (draft.tier !== undefined) {
            next.editionTier = draft.tier;
            changesContents = true;
          }
          if (draft.items !== undefined) {
            next.editionItems = draft.items;
            changesContents = true;
          }
          if (draft.sizeUpper !== undefined) {
            next.editionSizeUpper = draft.sizeUpper;
            changesContents = true;
          }
          if (draft.sizeLower !== undefined) {
            next.editionSizeLower = draft.sizeLower;
            changesContents = true;
          }
          if (draft.comment !== undefined) next.editionComment = draft.comment;
          if (changesContents && (state.reservationId || state.reservationExpiresAt)) {
            next.reservationId = null;
            next.reservationExpiresAt = null;
          }
          // A staff-pick checkout was prepared for the old choice: the new one must be applied again
          if (changesContents && state.orderType === 'immediate-staff-pick') {
            next.orderType = null;
          }
          return next;
        }),
      setEditionMode: (mode) =>
        set((state) => {
          if (state.editionMode === mode) return {};
          return {
            editionMode: mode,
            // Items and their hold belong to "Избери сам"; a prepared checkout is no longer valid
            ...(mode === 'staff_pick'
              ? { editionItems: [], reservationId: null, reservationExpiresAt: null }
              : {}),
            ...(isImmediateOrderType(state.orderType) ? { orderType: null } : {}),
          };
        }),
      clearEditionReservation: () =>
        set((state) =>
          state.reservationId || state.reservationExpiresAt
            ? { reservationId: null, reservationExpiresAt: null }
            : {},
        ),
      applyStaffPickChoice: (choice) =>
        set({
          boxType: TIER_BOX_TYPE[choice.tier] as BoxTypeId,
          orderType: 'immediate-staff-pick',
          deliveryCycleId: null,
          conversionToken: null,
          onBehalfOfUserId: null,
          wantsPersonalization: false,
          editionMode: 'staff_pick',
          editionTier: choice.tier,
          editionSizeUpper: choice.sizeUpper ?? '',
          editionSizeLower: choice.sizeLower ?? '',
          sizeUpper: choice.sizeUpper ?? '',
          sizeLower: choice.sizeLower ?? '',
          editionItems: [],
          reservationId: null,
          reservationExpiresAt: null,
          // A new box always goes through the delivery details again
          currentStep: 3 as OrderStep,
        }),
      renewReservation: (draftKey, reservationId, expiresAt) => {
        // Only for the box the renewal was asked for: the customer may have changed it since
        if (editionDraftKey(get()) !== draftKey) return false;
        set({ reservationId, reservationExpiresAt: expiresAt });
        return true;
      },
      applyEditionReservation: (reservation, draftKey) => {
        // Only for the draft the reservation was made for: the customer may have changed it since
        if (editionDraftKey(get()) !== draftKey) return false;
        set({
          boxType: TIER_BOX_TYPE[reservation.tier] as BoxTypeId,
          orderType: 'immediate-self-pick',
          deliveryCycleId: null,
          conversionToken: null,
          onBehalfOfUserId: null,
          wantsPersonalization: false,
          editionMode: 'self_pick',
          editionTier: reservation.tier,
          editionSizeUpper: reservation.sizeUpper ?? '',
          editionSizeLower: reservation.sizeLower ?? '',
          sizeUpper: reservation.sizeUpper ?? '',
          sizeLower: reservation.sizeLower ?? '',
          editionItems: reservation.items,
          reservationId: reservation.reservationId,
          reservationExpiresAt: reservation.expiresAt,
          // A new box always goes through the delivery details again
          currentStep: 3 as OrderStep,
        });
        return true;
      },
      clearEdition: () =>
        set({
          editionSlug: null,
          editionName: null,
          editionMode: null,
          editionTier: null,
          editionItems: [],
          editionComment: '',
          editionSizeUpper: '',
          editionSizeLower: '',
          editionDeliveryWorkingDays: null,
          editionMemory: EMPTY_EDITION_MEMORY,
          reservationId: null,
          reservationExpiresAt: null,
          reservationRenewing: null,
        }),
      updateEditionMemory: (memory) => set((state) => ({ editionMemory: { ...state.editionMemory, ...memory } })),

      startRenewal: () => {
        const startedAt = Date.now();
        set({ reservationRenewing: { startedAt } });
        return startedAt;
      },
      finishRenewal: (startedAt) =>
        set((state) =>
          state.reservationRenewing?.startedAt === startedAt ? { reservationRenewing: null } : {},
        ),


      // Navigation
      setStep: (step) => set({ currentStep: step }),
      goToNextStep: () => {
        const { currentStep } = get();
        if (currentStep < 4) {
          set({ currentStep: (currentStep + 1) as OrderStep });
        }
      },
      goToPreviousStep: () => {
        const { currentStep } = get();
        if (currentStep > 1) {
          set({ currentStep: (currentStep - 1) as OrderStep });
        }
      },

      // Reset
      reset: () =>
        set({
          ...INITIAL_ORDER_INPUT,
          currentStep: 1 as OrderStep,
          reservationRenewing: null,
          editionMemory: EMPTY_EDITION_MEMORY,
        }),
    }),
    {
      name: 'fitflow-order-storage',
      storage: createJSONStorage(() => sessionStorage),
      // A renewal in flight belongs to this page load: a reload must not keep the lock
      partialize: ({ reservationRenewing: _renewing, ...persisted }) => persisted,
    },
  ),
);

/** Map store state to OrderUserInput shape. */
function mapStoreToInput(store: OrderStore): OrderUserInput {
  return {
    boxType: store.boxType,
    frequency: store.frequency,
    wantsPersonalization: store.wantsPersonalization,
    sports: store.sports,
    sportOther: store.sportOther,
    colors: store.colors,
    flavors: store.flavors,
    flavorOther: store.flavorOther,
    sizeUpper: store.sizeUpper,
    sizeLower: store.sizeLower,
    dietary: store.dietary,
    dietaryOther: store.dietaryOther,
    additionalNotes: store.additionalNotes,
    isGuest: store.isGuest,
    firstName: store.firstName,
    lastName: store.lastName,
    email: store.email,
    phone: store.phone,
    selectedAddressId: store.selectedAddressId,
    address: store.address,
    deliveryMethod: store.deliveryMethod,
    speedyOffice: store.speedyOffice,
    promoCode: store.promoCode,
    conversionToken: store.conversionToken,
    deliveryCycleId: store.deliveryCycleId,
    orderType: store.orderType,
    onBehalfOfUserId: store.onBehalfOfUserId,
    editionSlug: store.editionSlug,
    editionName: store.editionName,
    editionMode: store.editionMode,
    editionTier: store.editionTier,
    editionItems: store.editionItems,
    editionComment: store.editionComment,
    editionSizeUpper: store.editionSizeUpper,
    editionSizeLower: store.editionSizeLower,
    editionDeliveryWorkingDays: store.editionDeliveryWorkingDays,
    reservationId: store.reservationId,
    reservationExpiresAt: store.reservationExpiresAt,
  };
}

/**
 * Whether the persisted order state has been read from sessionStorage.
 * False on the server and during the first client render, so that pages that
 * show stored values render the same HTML on both and fill in afterwards.
 */
export function useOrderStoreHydrated(): boolean {
  return useSyncExternalStore(
    (onChange) => useOrderStore.persist.onFinishHydration(() => onChange()),
    () => useOrderStore.persist.hasHydrated(),
    () => false,
  );
}

/**
 * Hook to get user input as OrderUserInput type.
 * Useful for passing to derived state / validation functions.
 */
export function useOrderInput(): OrderUserInput {
  const store = useOrderStore();
  return mapStoreToInput(store);
}

/**
 * Non-hook getter: reads the latest store state synchronously.
 * Use inside callbacks to avoid stale-closure issues.
 */
export function getOrderInput(): OrderUserInput {
  return mapStoreToInput(useOrderStore.getState() as OrderStore);
}

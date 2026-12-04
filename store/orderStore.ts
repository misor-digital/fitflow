/**
 * Order Store
 *
 * Client-side state management for the order flow.
 * Uses Zustand with persistence to maintain state across step transitions.
 *
 * NOTE: This store holds raw user input. Derived state (isPremium, validation, etc.)
 * should be computed using functions from @/lib/order/derived
 */

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { BoxTypeId, UserInput } from '@/lib/catalog';
import type { OrderUserInput, OrderStep, AddressInput, DeliveryMethod, SpeedyOfficeSelection } from '@/lib/order';
import { INITIAL_ORDER_INPUT } from '@/lib/order';
import { useAuthStore } from './authStore';

/** Same value, comparing plain objects and arrays one level deep. */
function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  return keysA.length === keysB.length
    && keysA.every((key) => Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

/**
 * Order store state and actions
 */
interface OrderStore extends OrderUserInput {
  // Navigation
  currentStep: OrderStep;

  // The signed-in customer whose personal details are in the draft; null while
  // the draft holds none or only a guest's. Compared with the signed-in
  // account by AuthProvider so that one customer's draft is not shown to
  // another one in the same tab.
  draftOwnerId: string | null;

  // True while the new-address form is the one shown to a customer with saved
  // addresses, even if it is still empty or only partly filled.
  newAddressFormOpen: boolean;
  setNewAddressFormOpen: (open: boolean) => void;

  // True only while the details the review page shows were confirmed with
  // "Напред" on /order. Any later change to the box, the answers or the
  // delivery details clears it, so /order/confirm is reachable only with
  // details the customer confirmed (see OrderConfirmClient).
  detailsConfirmed: boolean;
  setDetailsConfirmed: (confirmed: boolean) => void;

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
    (set, get) => {
      /**
       * Writes values that a confirmed order depends on.
       *
       * - Writing what is already stored changes nothing, so it does not
       *   invalidate `detailsConfirmed` (e.g. a lookup or a "Напред" that
       *   saves the same details again) and does not notify subscribers.
       * - A change clears `detailsConfirmed`: it has to be confirmed again
       *   (unless `keepConfirmation`: also used while submitting, after
       *   confirming).
       * - `personal` writes (contact, recipient, address, Speedy office,
       *   on-behalf customer) stamp the signed-in customer as the owner of the
       *   draft, so that another account in the same tab does not get to see
       *   it (see AuthProvider). A guest write leaves the owner as it is: it is
       *   cleared only by `reset`. A write of equal values still claims an
       *   ownerless draft (a guest's draft the customer has just confirmed),
       *   but never takes over a draft that has another owner.
       */
      const write = (
        patch: Partial<OrderStore> | ((state: OrderStore) => Partial<OrderStore>),
        { personal = false, keepConfirmation = false } = {},
      ) =>
        set((state) => {
          const values = typeof patch === 'function' ? patch(state) : patch;
          const unchanged = (Object.keys(values) as (keyof OrderStore)[])
            .every((key) => sameValue(state[key], values[key]));
          const id = personal ? useAuthStore.getState().user?.id : undefined;
          const claim: Partial<OrderStore> =
            id && state.draftOwnerId !== id && (!unchanged || !state.draftOwnerId)
              ? { draftOwnerId: id }
              : {};
          if (unchanged) return Object.keys(claim).length ? claim : state;
          return { ...values, ...(keepConfirmation ? {} : { detailsConfirmed: false }), ...claim };
        });

      return {
      // Initial state
      ...INITIAL_ORDER_INPUT,
      currentStep: 1 as OrderStep,
      detailsConfirmed: false,
      draftOwnerId: null,
      newAddressFormOpen: false,
      setNewAddressFormOpen: (open) => set({ newAddressFormOpen: open }),
      setDetailsConfirmed: (confirmed) => set({ detailsConfirmed: confirmed }),

      // Step 1: Box Selection
      // (Setters of the box, the answers and the delivery details also clear
      // `detailsConfirmed` when they change something: what they change has to
      // be confirmed again.)
      setBoxType: (boxType) => write({ boxType }),
      setFrequency: (frequency) => set({ frequency }),

      // Step 2: Personalization
      setPersonalization: (wants) => set({ wantsPersonalization: wants }),
      setSports: (sports) => set({ sports }),
      setSportOther: (other) => set({ sportOther: other }),
      setColors: (colors) => set({ colors }),
      setFlavors: (flavors) => set({ flavors }),
      setFlavorOther: (other) => set({ flavorOther: other }),
      setSizes: (upper, lower) => write({ sizeUpper: upper, sizeLower: lower }),
      setDietary: (dietary) => write({ dietary }),
      setDietaryOther: (other) => write({ dietaryOther: other }),
      setAdditionalNotes: (notes) => set({ additionalNotes: notes }),

      // Step 3: Identity & Address
      setGuestMode: (isGuest) => write({ isGuest }),
      setContactInfo: (firstName, lastName, email, phone) =>
        write({ firstName, lastName, email, phone }, { personal: true }),
      // Not clearing the flag: also used while submitting, after confirming.
      setSelectedAddressId: (id) =>
        write({ selectedAddressId: id }, { personal: true, keepConfirmation: true }),
      setAddress: (partial) =>
        write((state) => ({ address: { ...state.address, ...partial } }), { personal: true }),

      // Delivery method
      setDeliveryMethod: (method) =>
        write(
          method === 'address'
            ? { deliveryMethod: method, speedyOffice: null }
            : { deliveryMethod: method, selectedAddressId: null },
          { personal: true },
        ),
      setSpeedyOffice: (office) => write({ speedyOffice: office }, { personal: true }),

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
          detailsConfirmed: false,
        }),

      // Delivery cycle
      setDeliveryCycleId: (id) => set({ deliveryCycleId: id }),
      setOrderType: (type) => set({ orderType: type }),
      resetSubscriptionFields: () => set({
        orderType: null,
        deliveryCycleId: null,
      }),

      // Admin: on-behalf ordering
      setOnBehalfOfUserId: (id) => write({ onBehalfOfUserId: id }, { personal: true }),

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
          detailsConfirmed: false,
          draftOwnerId: null,
          newAddressFormOpen: false,
        }),
      };
    },
    {
      name: 'fitflow-order-storage',
      storage: createJSONStorage(() => sessionStorage),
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
  };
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

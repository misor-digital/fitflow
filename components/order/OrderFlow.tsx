'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useOrderStore, useOrderInput, getOrderInput } from '@/store/orderStore';
import { useAuthStore } from '@/store/authStore';
import { computeOrderDerivedState, isImmediateOrderType, transformOrderToApiRequest, transformOrderToSubscriptionRequest } from '@/lib/order';
import type { OrderStep, PricesMap } from '@/lib/order';
import { isSubscriptionBox } from '@/lib/catalog';
import type { CatalogData } from '@/lib/catalog';
import { SOLD_OUT_NOTICE_KEY, editionCheckoutReady } from '@/lib/editions/wizard';
import { soldOutNames, type SoldOutItem } from '@/lib/editions/reservation-client';
import { editionPresetStyle, resolveEditionPresetId } from '@/lib/editions/presets';
import { messagesFor, type CustomerMessage } from '@/lib/editions/messages';
import OrderStepBox from './OrderStepBox';
import OrderStepPersonalize from './OrderStepPersonalize';
import OrderStepDetails from './OrderStepDetails';
import OrderStepConfirm from './OrderStepConfirm';
import OrderStepper from './OrderStepper';
import ReservationCountdown from './ReservationCountdown';

interface OrderFlowProps {
  initialPrices: PricesMap;
  boxTypeNames: Record<string, string>;
  catalogData: CatalogData;
  initialBoxType?: string;       // pre-select box type from URL
  deliveryCycleId?: string;      // link order to delivery cycle
  orderType?: string;            // 'onetime-mystery' | 'onetime-revealed'
  /** Special box ("Избери сам"): the flow starts at the details step with the reserved items */
  edition?: {
    slug: string;
    name: string;
    deliveryWorkingDays: number;
    preset: string;
    /** Customer messages ticked for the checkout */
    messages?: CustomerMessage[];
  };
}

/** An immediate order the server refused: the items that are gone (none when the reservation was lost). */
interface ImmediateRefusal {
  variantIds: string[];
  names: string[];
}

export default function OrderFlow({
  initialPrices,
  boxTypeNames,
  catalogData,
  initialBoxType,
  deliveryCycleId: propCycleId,
  orderType: propOrderType,
  edition,
}: OrderFlowProps) {
  const router = useRouter();
  const [hydrated, setHydrated] = useState(false);
  const [prices, setPrices] = useState<PricesMap>(initialPrices);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<ImmediateRefusal | null>(null);
  const lastPromoRef = useRef<string | null>(null);
  const isSubmittingRef = useRef(false);
  // Set once the order is placed or the customer leaves for the edition page: no redirect may follow
  const skipEditionRedirectRef = useRef(false);

  const { currentStep, setStep, promoCode, orderType, editionSlug, editionItems, reservationId, editionMode, editionTier } =
    useOrderStore();
  // A "Запази отново" request is in flight (the lock is in the store, so it outlives this component):
  // the order must wait for its answer
  const renewing = useOrderStore((s) => s.reservationRenewing !== null);
  const input = useOrderInput();
  const user = useAuthStore((s) => s.user);
  const derived = computeOrderDerivedState(input);

  // A special box is ready once the edition page has prepared it for this edition: with the
  // items reserved ("Избери сам") or with the chosen tier and sizes ("Остави избора на нас")
  const editionReady =
    !!edition &&
    editionCheckoutReady(
      { editionSlug, editionMode, editionTier, editionItems, orderType, reservationId },
      edition.slug,
    ) &&
    isImmediateOrderType(orderType);

  // Revealed box: skip personalization step entirely
  const isRevealedBox = orderType === 'onetime-revealed' || propOrderType === 'onetime-revealed';
  const activeSteps = useMemo<OrderStep[]>(
    () => (isRevealedBox ? [1, 3, 4] : [1, 2, 3, 4]),
    [isRevealedBox],
  );

  // ---------------------------------------------------------------------------
  // Special box: only with the items reserved on the edition page. Opening the
  // normal flow while the store still holds a special box must never send one.
  // (Declared before the pre-selection effect so that runs on a clean store.)
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (!hydrated) return;
    const store = useOrderStore.getState();

    if (edition) {
      if (skipEditionRedirectRef.current) return;
      const ready = editionCheckoutReady(store, edition.slug) && isImmediateOrderType(store.orderType);
      if (!ready) {
        router.replace(`/box/special/${encodeURIComponent(edition.slug)}`);
        return;
      }
      // The same checkout resumes (keeping its step); only the edition's current name and promise are refreshed
      useOrderStore.setState({
        editionName: edition.name,
        editionDeliveryWorkingDays: edition.deliveryWorkingDays,
      });
      if (store.currentStep !== 3 && store.currentStep !== 4) store.setStep(3);
      return;
    }

    // The normal flow never sends a special box: an immediate order left in the store is dropped.
    // Anything else (a normal draft, an edition draft without a reservation) is left as it is.
    if (isImmediateOrderType(store.orderType)) {
      store.clearEdition();
      useOrderStore.setState({
        orderType: null,
        deliveryCycleId: null,
        boxType: null,
        wantsPersonalization: null,
        sizeUpper: '',
        sizeLower: '',
        currentStep: 1,
      });
    }
  }, [hydrated, edition, router]);

  // ---------------------------------------------------------------------------
  // Pre-selection from URL params (mystery box flow)
  // ---------------------------------------------------------------------------
  const hasAppliedPreselection = useRef(false);

  useEffect(() => {
    if (!hydrated || hasAppliedPreselection.current) return;
    hasAppliedPreselection.current = true;

    const store = useOrderStore.getState();

    // Set delivery cycle fields
    if (propCycleId) {
      store.setDeliveryCycleId(propCycleId);
    }
    if (propOrderType) {
      store.setOrderType(propOrderType);
    }

    // Pre-select box type and auto-advance
    if (initialBoxType && !store.boxType) {
      const validTypes = ['onetime-standard', 'onetime-premium', 'monthly-standard', 'monthly-premium'];
      if (validTypes.includes(initialBoxType)) {
        store.setBoxType(initialBoxType as import('@/lib/catalog').BoxTypeId);
        // For revealed box, skip personalization → go to step 3 (details)
        if (propOrderType === 'onetime-revealed') {
          store.setStep(3 as OrderStep);
        } else {
          store.setStep(2 as OrderStep);
        }
      }
    }
  }, [hydrated, initialBoxType, propCycleId, propOrderType]);

  // ---------------------------------------------------------------------------
  // Hydration guard - avoid server/client mismatch with sessionStorage
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const unsub = useOrderStore.persist.onFinishHydration(() => {
      setHydrated(true);
    });
    if (useOrderStore.persist.hasHydrated()) {
      setHydrated(true);
    }
    return () => unsub?.();
  }, []);

  // ---------------------------------------------------------------------------
  // Scroll to top on step change (skip during submission / navigation)
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (hydrated && !isSubmittingRef.current) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [currentStep, hydrated]);

  // ---------------------------------------------------------------------------
  // Promo code price refresh
  // ---------------------------------------------------------------------------
  useEffect(() => {
    // Only re-fetch if the promo code actually changed
    if (!hydrated) return;
    if (promoCode === lastPromoRef.current) return;
    lastPromoRef.current = promoCode;

    if (!promoCode) {
      // Reset to initial prices (no promo)
      setPrices(initialPrices);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/catalog?type=prices&promoCode=${encodeURIComponent(promoCode)}`,
        );
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && data.prices) {
          setPrices(data.prices);
        }
      } catch {
        // silently keep current prices on network error
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [promoCode, hydrated, initialPrices]);

  // ---------------------------------------------------------------------------
  // Step navigation with validation guards
  // ---------------------------------------------------------------------------
  // Navigate to next active step, skipping steps not in activeSteps
  const goToNextActiveStep = useCallback(() => {
    const currentIndex = activeSteps.indexOf(currentStep);
    if (currentIndex < activeSteps.length - 1) {
      setStep(activeSteps[currentIndex + 1]);
    }
  }, [currentStep, activeSteps, setStep]);

  // Navigate to previous active step
  const goToPreviousActiveStep = useCallback(() => {
    const currentIndex = activeSteps.indexOf(currentStep);
    if (currentIndex > 0) {
      setStep(activeSteps[currentIndex - 1]);
    }
  }, [currentStep, activeSteps, setStep]);

  const handleNextStep = useCallback(() => {
    // Read fresh state from the store to avoid stale-closure issues
    // (child components update the store right before calling onNext)
    const freshDerived = computeOrderDerivedState(getOrderInput());

    // Validate current step before advancing
    switch (currentStep) {
      case 1:
        if (!freshDerived.isStep1Valid) return;
        break;
      case 2:
        if (!freshDerived.isStep2Valid) return;
        break;
      case 3: {
        if (!freshDerived.isStep3Valid) return;
        break;
      }
    }
    goToNextActiveStep();
  }, [currentStep, goToNextActiveStep]);

  // ---------------------------------------------------------------------------
  // Order submission
  // ---------------------------------------------------------------------------
  /** Show why a special box was refused, with the way back to change the choice. */
  const showImmediateRefusal = useCallback((message: string, soldOut: SoldOutItem[]) => {
    setSubmitError(message);
    setRefusal({ variantIds: soldOut.map((s) => s.variantId), names: soldOutNames(soldOut) });
  }, []);

  const handleSubmit = useCallback(async () => {
    if (isSubmittingRef.current) return;
    // Do not send the order while a renewal may still replace the reservation it would use
    if (useOrderStore.getState().reservationRenewing) return;
    setIsSubmitting(true);
    isSubmittingRef.current = true;
    setSubmitError(null);
    setRefusal(null);

    try {
      let currentInput = getOrderInput();
      const isSubscription = isSubscriptionBox(currentInput.boxType);

      let responseData: Record<string, unknown>;

      if (isSubscription) {
        // ---- Subscription flow ----
        // Subscriptions require a saved address. When the user entered a new
        // inline address (selectedAddressId is null), persist it first via the
        // address API and use the returned ID for the subscription request.
        if (!currentInput.selectedAddressId) {
          const addressPayload: Record<string, unknown> = {
            ...currentInput.address,
            deliveryMethod: currentInput.deliveryMethod,
          };
          if ((currentInput.deliveryMethod === 'speedy_office' || currentInput.deliveryMethod === 'speedy_automat') && currentInput.speedyOffice) {
            addressPayload.speedyOfficeId = currentInput.speedyOffice.id;
            addressPayload.speedyOfficeName = currentInput.speedyOffice.name;
            addressPayload.speedyOfficeAddress = currentInput.speedyOffice.address;
          }
          const addrRes = await fetch('/api/address', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(addressPayload),
          });
          const addrData = await addrRes.json();
          if (!addrRes.ok || !addrData.address?.id) {
            throw new Error(addrData.error || 'Грешка при запазване на адреса');
          }
          currentInput = { ...currentInput, selectedAddressId: addrData.address.id };
          useOrderStore.getState().setSelectedAddressId(addrData.address.id);
        }

        const subscriptionRequest = transformOrderToSubscriptionRequest(currentInput);
        const response = await fetch('/api/subscription', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(subscriptionRequest),
        });
        responseData = await response.json();

        if (!responseData.success) {
          throw new Error(
            (responseData.error as string) || 'Създаването на абонамент не беше успешно',
          );
        }

        // Store subscription info for thank-you page
        const sub = responseData.subscription as Record<string, unknown>;
        sessionStorage.setItem(
          'fitflow-last-order',
          JSON.stringify({
            orderNumber: null,
            orderId: null,
            subscriptionId: sub.id,
            email: currentInput.email || user?.email,
            isGuest: false,
            isSubscription: true,
            boxType: currentInput.boxType,
            finalPriceEur: sub.current_price_eur ?? null,
            capiEventId: responseData.capiEventId ?? null,
          }),
        );
      } else {
        // ---- One-time order flow (existing) ----
        const apiRequest = transformOrderToApiRequest(currentInput);
        const response = await fetch('/api/order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(apiRequest),
        });
        responseData = await response.json();

        if (!responseData.success) {
          // A special box the server refused (items gone, reservation lost): offer to change the choice
          if (isImmediateOrderType(currentInput.orderType) && response.status === 409) {
            const soldOut = Array.isArray(responseData.soldOut) ? (responseData.soldOut as SoldOutItem[]) : [];
            showImmediateRefusal(
              (responseData.error as string) || 'Изпращането на поръчката не беше успешно',
              soldOut,
            );
            return;
          }
          throw new Error(
            (responseData.error as string) || 'Изпращането на поръчката не беше успешно',
          );
        }

        // Store order info for thank-you page
        sessionStorage.setItem(
          'fitflow-last-order',
          JSON.stringify({
            orderNumber: responseData.orderNumber,
            orderId: responseData.orderId,
            email: currentInput.email || user?.email,
            isGuest: currentInput.isGuest,
            isSubscription: false,
            finalPriceEur: responseData.finalPriceEur ?? null,
            boxType: currentInput.boxType,
            capiEventId: responseData.capiEventId ?? null,
            // Special boxes: the day the parcel must arrive by
            deliverByDate: responseData.deliverByDate ?? null,
          }),
        );
      }

      // The order is placed: the redirect to the edition page must not follow the reset
      skipEditionRedirectRef.current = true;

      // Clear order store so next visit starts fresh
      useOrderStore.getState().reset();

      router.push('/order/thank-you');
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Възникна неочаквана грешка',
      );
    } finally {
      setIsSubmitting(false);
      isSubmittingRef.current = false;
    }
  }, [router, user?.email, showImmediateRefusal]);

  // ---------------------------------------------------------------------------
  // Special box: back to the edition page
  // ---------------------------------------------------------------------------
  const goToEditionPage = useCallback(() => {
    if (!edition) return;
    skipEditionRedirectRef.current = true;
    router.push(`/box/special/${encodeURIComponent(edition.slug)}`);
  }, [edition, router]);

  /** Remove the sold-out items from the box and go back to choose others (the page says which). */
  const changeSelection = useCallback(() => {
    if (!edition || !refusal) return;
    skipEditionRedirectRef.current = true;
    if (refusal.names.length > 0) {
      try {
        sessionStorage.setItem(SOLD_OUT_NOTICE_KEY, JSON.stringify(refusal.names));
      } catch {
        // the notice is a courtesy; the unavailable items are removed anyway
      }
    }
    const gone = new Set(refusal.variantIds);
    const state = useOrderStore.getState();
    // Any change of the items also drops the stale reservation
    state.updateEditionDraft({ items: state.editionItems.filter((i) => !gone.has(i.variantId)) });
    // Nor may the edition page bring them back when the customer switches tiers
    state.updateEditionMemory({ items: state.editionMemory.items.filter((i) => !gone.has(i.variantId)) });
    router.push(`/box/special/${encodeURIComponent(edition.slug)}`);
  }, [edition, refusal, router]);

  // ---------------------------------------------------------------------------
  // Loading state during hydration (and while a special box without a reservation is sent back)
  // ---------------------------------------------------------------------------
  if (!hydrated || (edition && !editionReady)) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="animate-spin w-8 h-8 border-4 border-[var(--color-brand-orange)] border-t-transparent rounded-full" />
      </div>
    );
  }

  // A special box has only the details and confirmation steps
  const visibleStep: OrderStep = edition ? (currentStep === 4 ? 4 : 3) : currentStep;

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------
  // For a special box the preset's variables are in scope; only the reservation countdown and
  // the box summary on the confirmation step use them. The steps themselves keep their look.
  return (
    <div
      className="max-w-3xl mx-auto px-4 py-8"
      {...(edition
        ? { 'data-edition-preset': resolveEditionPresetId(edition.preset), style: editionPresetStyle(edition.preset) }
        : {})}
    >
      {!edition && (
        <OrderStepper
          currentStep={visibleStep}
          isStep1Valid={derived.isStep1Valid}
          isStep2Valid={derived.isStep2Valid}
          isStep3Valid={derived.isStep3Valid}
          steps={activeSteps}
        />
      )}

      {edition && orderType !== 'immediate-staff-pick' && (visibleStep === 3 || visibleStep === 4) && (
        <ReservationCountdown
          onSoldOut={showImmediateRefusal}
          disabled={isSubmitting}
        />
      )}

      {visibleStep === 1 && (
        <OrderStepBox
          prices={prices}
          boxTypeNames={boxTypeNames}
          onNext={handleNextStep}
        />
      )}

      {visibleStep === 2 && !isRevealedBox && (
        <OrderStepPersonalize
          catalogData={catalogData}
          onNext={handleNextStep}
          onBack={goToPreviousActiveStep}
        />
      )}

      {visibleStep === 3 && (
        <OrderStepDetails
          onNext={handleNextStep}
          onBack={edition ? goToEditionPage : goToPreviousActiveStep}
        />
      )}

      {visibleStep === 4 && (
        <OrderStepConfirm
          prices={prices}
          catalogData={catalogData}
          onBack={goToPreviousActiveStep}
          onSubmit={handleSubmit}
          isSubmitting={isSubmitting}
          submitDisabled={renewing}
          isRevealedBox={isRevealedBox}
          editionMessages={edition ? messagesFor(edition.messages, editionTier, editionMode) : []}
        />
      )}

      {submitError && (
        <div role="alert" className="mt-4 p-4 bg-red-50 text-red-700 rounded-lg">
          <p>{submitError}</p>
          {edition && refusal && (
            <button
              type="button"
              onClick={changeSelection}
              className="mt-3 bg-[var(--color-brand-orange)] text-white px-5 py-2 rounded-full text-sm font-semibold hover:bg-[var(--color-brand-orange-dark)] transition-colors"
            >
              Промени избора
            </button>
          )}
        </div>
      )}
    </div>
  );
}

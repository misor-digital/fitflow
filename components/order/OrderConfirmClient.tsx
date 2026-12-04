'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useOrderStore, useOrderInput } from '@/store/orderStore';
import { useAuthStore } from '@/store/authStore';
import { computeOrderDerivedState } from '@/lib/order';
import { isPremiumBox } from '@/lib/catalog';
import type { CatalogData, PricesMap } from '@/lib/catalog';
import OrderStepConfirm from './OrderStepConfirm';
import { useOrderSubmit } from './useOrderSubmit';

interface OrderConfirmClientProps {
  initialPrices: PricesMap;
  catalogData: CatalogData;
}

export default function OrderConfirmClient({ initialPrices, catalogData }: OrderConfirmClientProps) {
  const router = useRouter();
  const [hydrated, setHydrated] = useState(false);
  const boxType = useOrderStore((s) => s.boxType);
  const promoCode = useOrderStore((s) => s.promoCode);
  const orderType = useOrderStore((s) => s.orderType);
  const detailsConfirmed = useOrderStore((s) => s.detailsConfirmed);
  // Nothing of the draft is shown (or judged) until the session is checked:
  // AuthProvider may still drop a draft of someone who is no longer signed in.
  const authLoading = useAuthStore((s) => s.isLoading);
  const input = useOrderInput();
  const [promoPrices, setPromoPrices] = useState<{ code: string; map: PricesMap } | null>(null);
  const [promoPriceErrorFor, setPromoPriceErrorFor] = useState<string | null>(null);
  const { submit, isSubmitting, submitError, clearSubmitError } = useOrderSubmit();

  const isRevealedBox = orderType === 'onetime-revealed';
  const activePromoPrices = promoPrices?.code === promoCode ? promoPrices.map : null;
  const prices = activePromoPrices ?? initialPrices;
  const promoPriceError = !!promoCode && promoPriceErrorFor === promoCode;

  // Whether the stored order may be reviewed: a complete order whose delivery
  // details were confirmed with "Напред" on /order (the form saves while
  // typing, so valid-looking details alone do not mean they were confirmed,
  // e.g. after browser Back, a change, then Forward). Computed while rendering
  // so that the review and its submit button never show for a draft that fails.
  const canReview = hydrated && !authLoading && !!boxType && detailsConfirmed
    && computeOrderDerivedState(input).isStep3Valid
    && (input.orderType === 'onetime-revealed' || (
      input.dietary.length > 0 &&
      (!input.dietary.includes('other') || !!input.dietaryOther.trim()) &&
      (!isPremiumBox(input.boxType) || (!!input.sizeUpper && !!input.sizeLower))
    ));

  // Hydration guard
  useEffect(() => {
    const unsub = useOrderStore.persist.onFinishHydration(() => setHydrated(true));
    if (useOrderStore.persist.hasHydrated()) {
      // Defer to avoid a synchronous setState-in-effect (cascading render)
      queueMicrotask(() => setHydrated(true));
    }
    return () => unsub?.();
  }, []);

  // Guard: if the user lands here without a reviewable order, send them back.
  useEffect(() => {
    if (hydrated && !authLoading && !canReview) router.replace('/order');
  }, [hydrated, authLoading, canReview, router]);

  useEffect(() => {
    if (!canReview || !promoCode || promoPrices?.code === promoCode) return;

    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(
          `/api/catalog?type=prices&promoCode=${encodeURIComponent(promoCode)}`,
        );
        if (!response.ok) throw new Error('Неуспешно зареждане на промоционалните цени.');

        const data = (await response.json()) as { prices?: PricesMap };
        if (!data.prices) throw new Error('Липсват промоционалните цени.');

        if (!cancelled) setPromoPrices({ code: promoCode, map: data.prices });
      } catch (error) {
        if (!cancelled) {
          console.error('Error loading promotional order prices:', error);
          setPromoPriceErrorFor(promoCode);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [canReview, promoCode, promoPrices]);

  useEffect(() => {
    if (isSubmitting) return;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [isSubmitting]);

  if (!canReview || (promoCode && !activePromoPrices && !promoPriceError)) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="animate-spin w-8 h-8 border-4 border-[var(--color-brand-orange)] border-t-transparent rounded-full" />
      </div>
    );
  }

  if (promoPriceError) {
    return (
      <div role="alert" className="max-w-xl mx-auto p-6 text-center text-red-700">
        <p>Не успяхме да заредим промоционалните цени. Върни се към поръчката и опитай отново.</p>
        <button
          onClick={() => router.push('/order')}
          className="mt-4 rounded-full bg-[var(--color-brand-orange)] px-6 py-3 font-semibold text-white"
        >
          Назад към поръчката
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      <OrderStepConfirm
        prices={prices}
        catalogData={catalogData}
        onBack={() => router.push('/order')}
        onEdit={() => router.push('/order')}
        onSubmit={submit}
        isSubmitting={isSubmitting}
        isRevealedBox={isRevealedBox}
      />

      {submitError && (
        <div className="mt-4 p-4 bg-red-50 text-red-700 rounded-lg">
          {submitError}
          {promoCode && (
            <button type="button" className="block mt-2 underline" onClick={() => {
              useOrderStore.getState().setPromoCode(null);
              clearSubmitError();
            }}>
              Премахни промо кода
            </button>
          )}
        </div>
      )}
    </div>
  );
}

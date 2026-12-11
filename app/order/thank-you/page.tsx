'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useOrderStore } from '@/store/orderStore';
import {
  trackPurchase,
  trackGAPurchase,
  trackFormSubmit,
  setUserProperties,
} from '@/lib/analytics';
import { trackSubscriptionCreated } from '@/lib/analytics/subscription';
import { formatDateLong } from '@/lib/utils/date';
import PreferencesModal, {
  type PersonalizationPreferences,
  type PersonalizationInitialValues,
} from '@/components/account/modals/PreferencesModal';
import type { CatalogData } from '@/lib/catalog';

interface LastOrderInfo {
  orderNumber: string | null;
  orderId: string | null;
  subscriptionId?: string | null;
  email: string;
  isGuest: boolean;
  isSubscription?: boolean;
  boxType?: string | null;
  finalPriceEur?: number | null;
  capiEventId?: string | null;
  /** Special boxes: the day the parcel must arrive by (YYYY-MM-DD) */
  deliverByDate?: string | null;
  personalizationToken?: string | null;
}

export default function OrderThankYou() {
  const router = useRouter();
  const hasTracked = useRef(false);
  const orderInfoRef = useRef<LastOrderInfo | null>(null);
  const [orderInfo, setOrderInfo] = useState<LastOrderInfo | null>(null);
  const [showPrefsModal, setShowPrefsModal] = useState(false);
  const [catalogOptions, setCatalogOptions] = useState<CatalogData | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);

  // Read order info from sessionStorage on mount
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('fitflow-last-order');
      if (!raw) {
        router.replace('/order');
        return;
      }
      const info: LastOrderInfo = JSON.parse(raw);
      if (!info.orderNumber && !info.isSubscription) {
        router.replace('/order');
        return;
      }
      orderInfoRef.current = info;
      // Batch via queueMicrotask to avoid synchronous setState-in-effect
      queueMicrotask(() => setOrderInfo(info));
    } catch {
      router.replace('/order');
    }
  }, [router]);

  // Track conversion events once
  useEffect(() => {
    if (!orderInfo || hasTracked.current) return;

    if (orderInfo.isSubscription) {
      // Meta Pixel - Subscribe custom event (client-side, deduplicated with CAPI)
      trackSubscriptionCreated(
        orderInfo.boxType ?? 'unknown',
        'monthly', // default frequency
        orderInfo.finalPriceEur ?? 0,
        orderInfo.capiEventId ?? undefined,
      );
    } else {
      // Meta Pixel - Purchase event (primary conversion, deduplicated with CAPI via event_id)
      trackPurchase({
        value: orderInfo.finalPriceEur ?? 0,
        currency: 'EUR',
        contentName: orderInfo.boxType ?? undefined,
        orderId: orderInfo.orderId ?? undefined,
        eventId: orderInfo.capiEventId ?? undefined,
      });
    }

    // GA4 — purchase event (critical for revenue reporting)
    trackGAPurchase({
      transaction_id: orderInfo.orderId ?? orderInfo.orderNumber ?? 'unknown',
      value: orderInfo.finalPriceEur ?? 0,
      currency: 'EUR',
      items: [{
        item_id: orderInfo.boxType ?? 'fitflow-box',
        item_name: orderInfo.boxType ?? 'FitFlow Box',
        item_brand: 'FitFlow',
        price: orderInfo.finalPriceEur ?? 0,
        quantity: 1,
      }],
    });

    // GA4 — form submission completed
    trackFormSubmit({ form_name: 'order', success: true });

    // GA4 — user properties
    setUserProperties({
      promo_code_used: false,
    });

    hasTracked.current = true;
  }, [orderInfo]);

  const handleGoHome = () => {
    // Clean up order state
    useOrderStore.getState().reset();
    sessionStorage.removeItem('fitflow-last-order');
    router.push('/');
  };

  // Whether a personalization popup can be offered for this result.
  const canPersonalize = Boolean(
    (orderInfo?.isSubscription && orderInfo.subscriptionId) ||
      (orderInfo?.orderId && orderInfo.personalizationToken),
  );

  // Seed the popup with the values already chosen in the order wizard.
  const buildInitialValues = (): PersonalizationInitialValues => {
    const s = useOrderStore.getState();
    return {
      sports: s.sports,
      sport_other: s.sportOther,
      colors: s.colors,
      flavors: s.flavors,
      flavor_other: s.flavorOther,
      dietary: s.dietary,
      dietary_other: s.dietaryOther,
      size_upper: s.sizeUpper,
      size_lower: s.sizeLower,
    };
  };

  // Open the popup, lazily fetching the catalog option sets it needs.
  const openPrefsModal = async () => {
    if (!catalogOptions && !catalogLoading) {
      setCatalogLoading(true);
      try {
        const res = await fetch('/api/catalog?type=all');
        if (res.ok) {
          setCatalogOptions((await res.json()) as CatalogData);
        }
      } catch {
        /* modal will show empty option sets */
      } finally {
        setCatalogLoading(false);
      }
    }
    setShowPrefsModal(true);
  };

  // Save handler for the post-checkout personalization step. Subscriptions use
  // the session-authorized subscription endpoint; direct (one-time) orders use
  // the token-authorized order endpoint (guest-safe).
  const handleSavePersonalization = async (preferences: PersonalizationPreferences) => {
    let url: string;
    let payload: Record<string, unknown>;
    if (orderInfo?.isSubscription && orderInfo.subscriptionId) {
      url = `/api/subscription/${orderInfo.subscriptionId}`;
      payload = { action: 'update_preferences', preferences };
    } else if (orderInfo?.orderId && orderInfo.personalizationToken) {
      url = `/api/order/${orderInfo.orderId}`;
      payload = {
        action: 'update_preferences',
        token: orderInfo.personalizationToken,
        preferences,
      };
    } else {
      throw new Error('Невъзможно е да се запази персонализацията.');
    }

    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Грешка при запазване на предпочитанията');
    }
  };

  // Loading state
  if (!orderInfo) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin w-8 h-8 border-4 border-[var(--color-brand-orange)] border-t-transparent rounded-full" />
      </div>
    );
  }

  // The long date already ends with „г.“: do not add a second full stop
  const deliverByLong = orderInfo.deliverByDate ? formatDateLong(orderInfo.deliverByDate) : '';
  const deliverByText = deliverByLong.endsWith('.') ? deliverByLong : `${deliverByLong}.`;

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#f0f9ff] to-white flex items-center justify-center p-3 sm:p-5">
      <div className="max-w-lg w-full">
        {/* Card */}
        <div className="bg-white rounded-2xl sm:rounded-3xl p-5 sm:p-8 md:p-12 shadow-2xl text-center">
          {/* Success Icon */}
          <div className="flex justify-center mb-5 sm:mb-6 md:mb-8">
            <div className="w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24 bg-green-100 rounded-full flex items-center justify-center animate-[scaleIn_0.5s_ease-out]">
              <svg
                className="w-8 h-8 sm:w-10 sm:h-10 md:w-12 md:h-12 text-green-500"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={3}
                  d="M5 13l4 4L19 7"
                />
              </svg>
            </div>
          </div>

          {/* Logo */}
          <div className="text-2xl sm:text-3xl font-extrabold text-[#023047] italic mb-4 sm:mb-5 md:mb-6">
            FitFlow
          </div>

          {/* Title */}
          <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold text-[#023047] mb-3 sm:mb-4">
            {orderInfo.isSubscription
              ? 'Абонаментът е активиран!'
              : 'Благодарим за поръчката!'}
          </h1>

          {/* Order/Subscription info */}
          {orderInfo.orderNumber ? (
            <div className="bg-gray-50 rounded-xl p-4 mb-4 sm:mb-5">
              <p className="text-sm text-gray-500 mb-1">Номер на поръчка</p>
              <p className="text-lg sm:text-xl font-bold text-[#023047] font-mono">
                {orderInfo.orderNumber}
              </p>
              {orderInfo.deliverByDate && (
                <p className="text-sm sm:text-base text-[#023047] font-semibold mt-3">
                  Ще получиш кутията до {deliverByText}
                </p>
              )}
            </div>
          ) : orderInfo.isSubscription ? (
            <div className="bg-green-50 rounded-xl p-4 mb-4 sm:mb-5">
              <p className="text-sm text-green-600 mb-1">Месечен абонамент</p>
              <p className="text-base font-semibold text-[#023047]">
                Ще получите кутията си с всяка следваща доставка.
              </p>
            </div>
          ) : null}

          {/* Divider */}
          <div className="w-12 sm:w-16 h-1 bg-black mx-auto my-4 sm:my-5 md:my-6 rounded" />

          {/* Go home / Post-checkout personalization */}
          {canPersonalize ? (
            <div className="space-y-3 sm:space-y-4">
              <button
                onClick={openPrefsModal}
                disabled={catalogLoading}
                className="w-full bg-[#FB7D00] text-white py-3 sm:py-4 px-4 rounded-full text-sm sm:text-base font-semibold shadow-lg hover:bg-[#e67100] transition-all hover:-translate-y-0.5 hover:shadow-xl disabled:opacity-60"
              >
                {catalogLoading ? 'Зареждане...' : 'Помогни ни - персонализирай'}
              </button>
              <button
                onClick={handleGoHome}
                className="w-full bg-white text-[var(--color-brand-navy)] border-2 border-gray-300 py-3 sm:py-4 px-4 rounded-full text-sm sm:text-base font-semibold hover:border-gray-400 transition-all"
              >
                Към начална страница
              </button>
            </div>
          ) : (
            <button
              onClick={handleGoHome}
              className="w-full bg-[#FB7D00] text-white py-3 sm:py-4 rounded-full text-base sm:text-lg font-semibold uppercase tracking-wide shadow-lg hover:bg-[#e67100] transition-all hover:-translate-y-0.5 hover:shadow-xl"
            >
              Към начална страница
            </button>
          )}

          {/* Divider */}
          <div className="w-12 sm:w-16 h-1 bg-black mx-auto my-4 sm:my-5 md:my-6 rounded" />

          {/* Email confirmation */}
          {orderInfo.email && (
            <p className="text-gray-600 text-base sm:text-lg mb-4 sm:mb-5 leading-relaxed">
              Изпратихме потвърждение на{' '}
              <span className="font-semibold text-[#023047]">
                {orderInfo.email}
              </span>
            </p>
          )}

          {/* Guest vs Authenticated messaging */}
          {orderInfo.isGuest ? (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-5 sm:mb-6 text-left">
              <p className="text-sm text-amber-800 font-medium mb-1">
                📋 Запазете номера на поръчката!
              </p>
              <p className="text-sm text-amber-700">
                Можете да проследите поръчката си{' '}
                <Link
                  href={`/order/track?order=${encodeURIComponent(orderInfo.orderNumber ?? '')}`}
                  className="text-[var(--color-brand-orange)] hover:underline font-semibold"
                >
                  тук
                </Link>
                .
              </p>
            </div>
          ) : orderInfo.isSubscription ? (
            <p className="text-gray-600 text-base mb-5 sm:mb-6 leading-relaxed">
              Управлявайте абонамента си в{' '}
              <Link
                href="/account/subscriptions"
                className="text-[var(--color-brand-orange)] hover:underline font-semibold"
              >
                абонаменти
              </Link>
              .
            </p>
          ) : (
            <p className="text-gray-600 text-base mb-5 sm:mb-6 leading-relaxed">
              Можете да видите поръчката си в{' '}
              <Link
                href="/account"
                className="text-[var(--color-brand-orange)] hover:underline font-semibold"
              >
                акаунта
              </Link>
              .
            </p>
          )}

          {/* Divider */}
          <div className="w-12 sm:w-16 h-1 bg-black mx-auto mb-5 sm:mb-6 md:mb-8 rounded" />

          {/* Contact info */}
          <div className="bg-gradient-to-br from-[#FB7D00]/10 to-[#FB7D00]/5 rounded-xl sm:rounded-2xl p-4 sm:p-5 md:p-6 mb-5 sm:mb-6 md:mb-8">
            <p className="text-sm sm:text-base text-[#023047] font-medium">
              Имаш въпроси? Свържи се с нас на{' '}
              <a
                href="mailto:info@fitflow.bg"
                className="text-[#FB7D00] hover:underline font-semibold"
              >
                info@fitflow.bg
              </a>
            </p>
          </div>

        </div>
      </div>

      {showPrefsModal && catalogOptions && orderInfo.boxType && (
        <PreferencesModal
          boxType={orderInfo.boxType}
          initialValues={buildInitialValues()}
          catalogOptions={catalogOptions}
          showNotes={false}
          onSave={handleSavePersonalization}
          onSuccess={handleGoHome}
          onClose={() => setShowPrefsModal(false)}
        />
      )}
    </div>
  );
}

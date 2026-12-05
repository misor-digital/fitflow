'use client';

import { useEffect, useState } from 'react';
import OtpCodeInput, { EMPTY_OTP_DIGITS } from '@/components/order/OtpCodeInput';
import type { OrderManageView } from '@/lib/order-edit/types';
import OrderManagePanel from './OrderManagePanel';

interface GuestOrderAccessProps {
  orderNumber: string;
  /** The email the guest tracked the order with. */
  email: string;
  onChanged: (view: OrderManageView) => void;
}

type Step = 'start' | 'code' | 'unlocked';

/**
 * Tracking page: a guest proves access with a one-time code sent to the
 * order's email, then may change (or cancel) the order for a short time.
 */
export default function GuestOrderAccess({ orderNumber, email, onChanged }: GuestOrderAccessProps) {
  const [step, setStep] = useState<Step>('start');
  const [view, setView] = useState<OrderManageView | null>(null);
  const [digits, setDigits] = useState<string[]>(EMPTY_OTP_DIGITS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function loadView(): Promise<boolean> {
    const res = await fetch(`/api/order/manage/${encodeURIComponent(orderNumber)}`);
    if (!res.ok) return false;
    const data = (await res.json()) as { order: OrderManageView };
    setView(data.order);
    setStep('unlocked');
    return true;
  }

  // A browser unlocked a few minutes ago does not need a new code.
  useEffect(() => {
    let active = true;
    fetch(`/api/order/manage/${encodeURIComponent(orderNumber)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { order: OrderManageView } | null) => {
        if (active && data) {
          setView(data.order);
          setStep('unlocked');
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [orderNumber]);

  async function requestCode() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/order/guest-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderNumber, email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? 'Възникна грешка. Моля, опитайте отново.');
        return;
      }
      setDigits(EMPTY_OTP_DIGITS);
      setInfo(data.message ?? null);
      setStep('code');
    } finally {
      setBusy(false);
    }
  }

  async function verify(code: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/order/guest-access/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderNumber, email, code }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? 'Грешен код. Опитай отново.');
        setDigits(EMPTY_OTP_DIGITS);
        return;
      }
      if (!(await loadView())) setError('Възникна грешка. Моля, опитайте отново.');
    } finally {
      setBusy(false);
    }
  }

  if (step === 'unlocked' && view) {
    return (
      <OrderManagePanel
        initialView={view}
        onChanged={(next) => {
          setView(next);
          onChanged(next);
        }}
      />
    );
  }

  return (
    <section aria-labelledby="guest-access-title" className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 mb-6">
      <h2 id="guest-access-title" className="text-lg font-bold text-gray-900 mb-1">Промени по поръчката</h2>
      {step === 'start' ? (
        <>
          <p className="text-sm text-gray-500 mb-4">
            Докато поръчката е „Изчакваща“ или „Потвърдена“, можеш да я промениш или откажеш. За целта ще ти изпратим код на имейла от поръчката.
          </p>
          <button
            type="button"
            onClick={requestCode}
            disabled={busy}
            className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[var(--color-brand-orange)] hover:opacity-90 transition-opacity disabled:opacity-50"
          >
            {busy ? 'Изпращане...' : 'Изпрати ми код'}
          </button>
        </>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-gray-600">
            {info ?? 'Изпратихме 6-цифрен код на имейла, с който е направена поръчката.'} Кодът е валиден 10 минути.
          </p>
          <OtpCodeInput digits={digits} onChange={setDigits} onComplete={verify} busy={busy} />
          <button
            type="button"
            onClick={requestCode}
            disabled={busy}
            className="text-sm text-[var(--color-brand-orange)] font-semibold hover:underline disabled:opacity-50"
          >
            Изпрати нов код
          </button>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2 mt-4">{error}</p>}
    </section>
  );
}

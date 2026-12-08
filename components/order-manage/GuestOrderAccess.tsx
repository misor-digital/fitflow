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

async function fetchGuestView(orderNumber: string, signal?: AbortSignal) {
  const startedAt = Date.now();
  const res = await fetch(`/api/order/manage/${encodeURIComponent(orderNumber)}`, { signal, cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Не успяхме да заредим данните за поръчката. Моля, опитай отново.');
  const data = (await res.json()) as { order: OrderManageView; sessionExpiresInMs?: number };
  if (typeof data.sessionExpiresInMs !== 'number' || !Number.isFinite(data.sessionExpiresInMs)) {
    throw new Error('Не успяхме да заредим времето за достъп. Моля, опитай отново.');
  }
  return { order: data.order, deadline: startedAt + data.sessionExpiresInMs };
}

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
  const [deadline, setDeadline] = useState<number | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);

  async function loadView(): Promise<boolean> {
    const data = await fetchGuestView(orderNumber);
    if (!data) return false;
    setView(data.order);
    setDeadline(data.deadline);
    setRemainingSeconds(Math.max(0, Math.ceil((data.deadline - Date.now()) / 1000)));
    setStep('unlocked');
    return true;
  }

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    fetchGuestView(orderNumber, controller.signal)
      .then((data) => {
        if (active && data) {
          setView(data.order);
          setDeadline(data.deadline);
          setRemainingSeconds(Math.max(0, Math.ceil((data.deadline - Date.now()) / 1000)));
          setStep('unlocked');
        }
      })
      .catch((err: unknown) => {
        if (active) {
          console.error('Error loading guest order access:', err);
          setError(err instanceof Error ? err.message : 'Възникна грешка. Моля, опитай отново.');
        }
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [orderNumber]);

  useEffect(() => {
    if (deadline === null) return;
    const tick = () => setRemainingSeconds(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [deadline]);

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
      setDeadline(null);
      setRemainingSeconds(null);
      setStep('code');
    } catch (err) {
      console.error('Error requesting guest order code:', err);
      setError('Не успяхме да изпратим кода. Моля, опитай отново.');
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
    } catch (err) {
      console.error('Error verifying guest order access:', err);
      setError(err instanceof Error ? err.message : 'Възникна грешка. Моля, опитайте отново.');
    } finally {
      setBusy(false);
    }
  }

  if (step === 'unlocked' && view && remainingSeconds !== null) {
    const time = `${String(Math.floor(remainingSeconds / 60)).padStart(2, '0')}:${String(remainingSeconds % 60).padStart(2, '0')}`;
    return (
      <>
        <div className="bg-orange-50 border border-orange-200 rounded-xl p-4 mb-4 text-sm text-[var(--color-brand-navy)]">
          <p>Оставащо време за промени: <time>{time}</time></p>
          {remainingSeconds === 0 && (
            <div role="alert" className="mt-2">
              <p>Времето за достъп изтече. Поискай нов код, за да запазиш промени.</p>
              <button type="button" onClick={requestCode} disabled={busy} className="mt-2 font-semibold text-[var(--color-brand-orange)] hover:underline disabled:opacity-50">
                {busy ? 'Изпращане...' : 'Изпрати ми нов код'}
              </button>
              {error && <p className="mt-2 text-red-600">{error}</p>}
            </div>
          )}
        </div>
        <OrderManagePanel
          initialView={view}
          onChanged={(next) => {
            setView(next);
            onChanged(next);
          }}
        />
      </>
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

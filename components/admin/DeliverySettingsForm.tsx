'use client';

import { useState, useMemo } from 'react';
import {
  calculateDefaultCutoffAt,
  calculateNextDeliveryDate,
  formatDeliveryDate,
  type DeliveryConfig,
} from '@/lib/delivery';
import type { DeliveryPricing } from '@/lib/delivery/pricing';
import { HHMM_PATTERN, toLocalYmd } from '@/lib/utils/sofia-time';

interface DeliverySettingsFormProps {
  config: DeliveryConfig;
  pricing?: DeliveryPricing[];
}

export function DeliverySettingsForm({ config, pricing }: DeliverySettingsFormProps) {
  const [deliveryDay, setDeliveryDay] = useState(config.deliveryDay);
  const [firstDeliveryDate, setFirstDeliveryDate] = useState(config.firstDeliveryDate ?? '');
  const [subscriptionEnabled, setSubscriptionEnabled] = useState(config.subscriptionEnabled);
  const [revealedBoxEnabled, setRevealedBoxEnabled] = useState(config.revealedBoxEnabled);
  const [cutoffDisplayDays, setCutoffDisplayDays] = useState(config.orderCutoffDisplayDays);
  const [cutoffWidgetsEnabled, setCutoffWidgetsEnabled] = useState(config.cutoffWidgetsEnabled);
  const [cutoffBannerEnabled, setCutoffBannerEnabled] = useState(config.cutoffBannerEnabled);
  const [cutoffPopupEnabled, setCutoffPopupEnabled] = useState(config.cutoffPopupEnabled);
  const [cutoffDaysBefore, setCutoffDaysBefore] = useState(config.orderCutoffDaysBefore);
  const [cutoffTime, setCutoffTime] = useState(config.orderCutoffTime);

  // Snapshot of what's been saved — starts as server config, updates after each successful save
  const [savedSnapshot, setSavedSnapshot] = useState({
    deliveryDay: config.deliveryDay,
    firstDeliveryDate: config.firstDeliveryDate ?? '',
    subscriptionEnabled: config.subscriptionEnabled,
    revealedBoxEnabled: config.revealedBoxEnabled,
    cutoffDisplayDays: config.orderCutoffDisplayDays,
    cutoffWidgetsEnabled: config.cutoffWidgetsEnabled,
    cutoffBannerEnabled: config.cutoffBannerEnabled,
    cutoffPopupEnabled: config.cutoffPopupEnabled,
    cutoffDaysBefore: config.orderCutoffDaysBefore,
    cutoffTime: config.orderCutoffTime,
  });

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Track which fields changed from last saved state
  const changes = useMemo(() => {
    const c: { key: string; value: string }[] = [];
    if (deliveryDay !== savedSnapshot.deliveryDay) {
      c.push({ key: 'SUBSCRIPTION_DELIVERY_DAY', value: String(deliveryDay) });
    }
    if ((firstDeliveryDate || '') !== (savedSnapshot.firstDeliveryDate || '')) {
      c.push({ key: 'FIRST_DELIVERY_DATE', value: firstDeliveryDate });
    }
    if (subscriptionEnabled !== savedSnapshot.subscriptionEnabled) {
      c.push({ key: 'SUBSCRIPTION_ENABLED', value: String(subscriptionEnabled) });
    }
    if (revealedBoxEnabled !== savedSnapshot.revealedBoxEnabled) {
      c.push({ key: 'REVEALED_BOX_ENABLED', value: String(revealedBoxEnabled) });
    }
    if (cutoffDisplayDays !== savedSnapshot.cutoffDisplayDays) {
      c.push({ key: 'ORDER_CUTOFF_DISPLAY_DAYS', value: String(cutoffDisplayDays) });
    }
    if (cutoffWidgetsEnabled !== savedSnapshot.cutoffWidgetsEnabled) {
      c.push({ key: 'CUTOFF_WIDGETS_ENABLED', value: String(cutoffWidgetsEnabled) });
    }
    if (cutoffBannerEnabled !== savedSnapshot.cutoffBannerEnabled) {
      c.push({ key: 'CUTOFF_BANNER_ENABLED', value: String(cutoffBannerEnabled) });
    }
    if (cutoffPopupEnabled !== savedSnapshot.cutoffPopupEnabled) {
      c.push({ key: 'CUTOFF_POPUP_ENABLED', value: String(cutoffPopupEnabled) });
    }
    if (cutoffDaysBefore !== savedSnapshot.cutoffDaysBefore) {
      c.push({ key: 'ORDER_CUTOFF_DAYS_BEFORE', value: String(cutoffDaysBefore) });
    }
    if (cutoffTime !== savedSnapshot.cutoffTime) {
      c.push({ key: 'ORDER_CUTOFF_TIME', value: cutoffTime });
    }
    return c;
  }, [deliveryDay, firstDeliveryDate, subscriptionEnabled, revealedBoxEnabled, cutoffDisplayDays, cutoffWidgetsEnabled, cutoffBannerEnabled, cutoffPopupEnabled, cutoffDaysBefore, cutoffTime, savedSnapshot]);

  const hasChanges = changes.length > 0;

  // Live preview of next delivery date and its default cutoff (shared calculation)
  const preview = useMemo(() => {
    const next = toLocalYmd(
      calculateNextDeliveryDate({ ...config, deliveryDay, firstDeliveryDate: firstDeliveryDate || null }),
    );
    let cutoff: string | null = null;
    if (HHMM_PATTERN.test(cutoffTime)) {
      const [date, time] = calculateDefaultCutoffAt(next, cutoffDaysBefore, cutoffTime).split('T');
      cutoff = `${formatDeliveryDate(date)}, ${time}`;
    }
    return { date: formatDeliveryDate(next), cutoff };
  }, [config, deliveryDay, firstDeliveryDate, cutoffDaysBefore, cutoffTime]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    // Validate
    if (deliveryDay < 1 || deliveryDay > 28 || !Number.isInteger(deliveryDay)) {
      setError('Денят трябва да е цяло число между 1 и 28.');
      return;
    }
    if (!Number.isInteger(cutoffDaysBefore) || cutoffDaysBefore < 0 || cutoffDaysBefore > 14) {
      setError('Дните преди доставката за краен срок трябва да са цяло число между 0 и 14.');
      return;
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(cutoffTime)) {
      setError('Невалиден час за краен срок (ЧЧ:ММ).');
      return;
    }

    setSaving(true);

    try {
      // Save each changed key
      for (const change of changes) {
        const res = await fetch('/api/admin/settings/delivery', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(change),
        });

        if (!res.ok) {
          const data = await res.json();
          setError(data.error || `Грешка при запазване на ${change.key}.`);
          setSaving(false);
          return;
        }
      }

      setSuccess('Настройките са запазени.');
      setSavedSnapshot({
        deliveryDay,
        firstDeliveryDate,
        subscriptionEnabled,
        revealedBoxEnabled,
        cutoffDisplayDays,
        cutoffWidgetsEnabled,
        cutoffBannerEnabled,
        cutoffPopupEnabled,
        cutoffDaysBefore,
        cutoffTime,
      });
      setTimeout(() => setSuccess(null), 3000);
    } catch {
      setError('Грешка при запазване на настройките.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="max-w-xl space-y-6">
      {/* Next delivery preview */}
      <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg text-sm text-blue-800">
        Следваща доставка ще бъде на: <strong>{preview.date}</strong>
        {preview.cutoff && (
          <span className="block mt-1">
            Краен срок за поръчки по подразбиране: <strong>{preview.cutoff}</strong>
          </span>
        )}
      </div>

      {/* Delivery Day */}
      <div>
        <label htmlFor="deliveryDay" className="block text-sm font-semibold text-gray-700 mb-1">
          Ден на доставка (месечна)
        </label>
        <input
          id="deliveryDay"
          type="number"
          min={1}
          max={28}
          value={deliveryDay}
          onChange={(e) => setDeliveryDay(parseInt(e.target.value, 10) || 1)}
          className="w-32 border rounded-lg px-3 py-2 text-sm focus:border-[var(--color-brand-orange)] focus:outline-none"
        />
        <p className="text-xs text-gray-400 mt-1">
          Ден от месеца (1-28). Ако месецът е по-кратък, се използва последният ден.
        </p>
      </div>

      {/* First Delivery Date */}
      <div>
        <label htmlFor="firstDate" className="block text-sm font-semibold text-gray-700 mb-1">
          Дата на първа доставка
        </label>
        <input
          id="firstDate"
          type="date"
          value={firstDeliveryDate}
          onChange={(e) => setFirstDeliveryDate(e.target.value)}
          className="border rounded-lg px-3 py-2 text-sm focus:border-[var(--color-brand-orange)] focus:outline-none"
        />
        {firstDeliveryDate && (
          <button
            type="button"
            onClick={() => setFirstDeliveryDate('')}
            className="ml-2 text-xs text-red-500 hover:underline"
          >
            Изчисти
          </button>
        )}
        <p className="text-xs text-gray-400 mt-1">
          Ако е зададена и е в бъдещето, тя ще бъде следващата дата на доставка вместо автоматичната.
        </p>
      </div>

      {/* Default order cutoff for new cycles */}
      <div>
        <p className="block text-sm font-semibold text-gray-700 mb-1">
          Краен срок за поръчки (по подразбиране за нови цикли)
        </p>
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label htmlFor="cutoffDaysBefore" className="block text-xs text-gray-600 mb-1">
              Дни преди доставката
            </label>
            <input
              id="cutoffDaysBefore"
              type="number"
              min={0}
              max={14}
              value={cutoffDaysBefore}
              onChange={(e) => setCutoffDaysBefore(parseInt(e.target.value, 10) || 0)}
              className="w-32 border rounded-lg px-3 py-2 text-sm focus:border-[var(--color-brand-orange)] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="cutoffTime" className="block text-xs text-gray-600 mb-1">
              Час
            </label>
            <input
              id="cutoffTime"
              type="time"
              value={cutoffTime}
              onChange={(e) => setCutoffTime(e.target.value)}
              className="w-32 border rounded-lg px-3 py-2 text-sm focus:border-[var(--color-brand-orange)] focus:outline-none"
            />
          </div>
        </div>
        <p className="text-xs text-gray-400 mt-1">
          Попълва се автоматично при създаване на нов цикъл и може да се промени за всеки цикъл. Часът е българско време.
          Не променя вече създадени цикли.
        </p>
      </div>

      {/* Subscription Enabled */}
      <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
        <div>
          <p className="text-sm font-semibold text-gray-700">Абонаментна система</p>
          <p className="text-xs text-gray-500">
            Активира/деактивира абонаментния модул за клиентите.
          </p>
        </div>
        <label className="relative inline-flex items-center cursor-pointer">
          <input
            type="checkbox"
            checked={subscriptionEnabled}
            onChange={(e) => setSubscriptionEnabled(e.target.checked)}
            className="sr-only peer"
          />
          <div className="w-11 h-6 bg-gray-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[var(--color-brand-orange)]" />
        </label>
      </div>

      {/* Revealed Box Enabled */}
      <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
        <div>
          <p className="text-sm font-semibold text-gray-700">Разкрита кутия (еднократна)</p>
          <p className="text-xs text-gray-500">
            Позволява на потребителите да видят съдържанието на текущата кутия.
          </p>
        </div>
        <label className="relative inline-flex items-center cursor-pointer">
          <input
            type="checkbox"
            checked={revealedBoxEnabled}
            onChange={(e) => setRevealedBoxEnabled(e.target.checked)}
            className="sr-only peer"
          />
          <div className="w-11 h-6 bg-gray-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[var(--color-brand-orange)]" />
        </label>
      </div>

      {/* Cutoff Widgets Section */}
      <div className="border-t pt-6 mt-2">
        <h3 className="text-sm font-bold text-gray-800 mb-4">Банер и обратно броене</h3>

        {/* Master toggle */}
        <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg mb-3">
          <div>
            <p className="text-sm font-semibold text-gray-700">Банер и попъп (общ)</p>
            <p className="text-xs text-gray-500">
              Главен превключвател — изключва и двете наведнъж.
            </p>
          </div>
          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              checked={cutoffWidgetsEnabled}
              onChange={(e) => setCutoffWidgetsEnabled(e.target.checked)}
              className="sr-only peer"
            />
            <div className="w-11 h-6 bg-gray-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[var(--color-brand-orange)]" />
          </label>
        </div>

        {/* Individual toggles — visually indented, disabled when master is off */}
        <div className={`ml-4 space-y-3 ${!cutoffWidgetsEnabled ? 'opacity-50 pointer-events-none' : ''}`}>
          {/* Banner toggle */}
          <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
            <div>
              <p className="text-sm font-semibold text-gray-700">Плъзгащ банер</p>
              <p className="text-xs text-gray-500">
                Лентата с текст в горната част на страницата.
              </p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={cutoffBannerEnabled}
                onChange={(e) => setCutoffBannerEnabled(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-gray-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[var(--color-brand-orange)]" />
            </label>
          </div>

          {/* Popup toggle */}
          <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
            <div>
              <p className="text-sm font-semibold text-gray-700">Плаващ попъп</p>
              <p className="text-xs text-gray-500">
                Обратното броене в долната част на началната и поръчковата страница.
              </p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={cutoffPopupEnabled}
                onChange={(e) => setCutoffPopupEnabled(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-gray-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[var(--color-brand-orange)]" />
            </label>
          </div>
        </div>

        {/* Display days */}
        <div className="mt-4">
          <label htmlFor="cutoffDisplayDays" className="block text-sm font-semibold text-gray-700 mb-1">
            Показвай преди (дни)
          </label>
          <input
            id="cutoffDisplayDays"
            type="number"
            min={1}
            max={30}
            value={cutoffDisplayDays}
            onChange={(e) => setCutoffDisplayDays(parseInt(e.target.value, 10) || 5)}
            className="w-32 border rounded-lg px-3 py-2 text-sm focus:border-[var(--color-brand-orange)] focus:outline-none"
          />
          <p className="text-xs text-gray-400 mt-1">
            Колко дни преди крайния срок да се показват банерът и попъпът (1-30).
          </p>
        </div>
      </div>

      {/* Delivery Pricing Section */}
      {pricing && pricing.length > 0 && (
        <div className="border-t pt-6 mt-2">
          <h3 className="text-sm font-bold text-gray-800 mb-4">Цени за доставка</h3>
          <DeliveryPricingEditor initialPricing={pricing} />
        </div>
      )}

      {/* Error / Success */}
      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
          {error}
        </div>
      )}
      {success && (
        <div className="p-3 bg-green-50 border border-green-200 rounded-lg text-sm text-green-700">
          {success}
        </div>
      )}

      {/* Submit */}
      <button
        type="submit"
        disabled={saving || !hasChanges}
        className="bg-[var(--color-brand-orange)] text-white px-6 py-2.5 rounded-lg text-sm font-semibold hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {saving ? 'Запазване...' : 'Запази'}
      </button>
    </form>
  );
}

// ============================================================================
// Delivery Pricing Editor (self-contained sub-component)
// ============================================================================

const METHOD_LABELS: Record<string, string> = {
  speedy_automat: '🔒 Speedy автомат',
  speedy_office: '📦 Speedy офис',
  address: '🏠 До адрес',
};

function DeliveryPricingEditor({ initialPricing }: { initialPricing: DeliveryPricing[] }) {
  const [prices, setPrices] = useState<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const p of initialPricing) {
      map[p.deliveryMethod] = p.priceEur;
    }
    return map;
  });
  const [savedPrices, setSavedPrices] = useState<Record<string, number>>(() => ({ ...prices }));
  const [savingMethod, setSavingMethod] = useState<string | null>(null);
  const [pricingError, setPricingError] = useState<string | null>(null);
  const [pricingSuccess, setPricingSuccess] = useState<string | null>(null);

  const handlePriceChange = (method: string, value: string) => {
    const num = parseFloat(value);
    if (!isNaN(num)) {
      setPrices((prev) => ({ ...prev, [method]: num }));
    }
  };

  const handleSavePrice = async (method: string) => {
    const price = prices[method];
    if (price == null || price < 0 || price > 100) {
      setPricingError('Цената трябва да е между 0 и 100.');
      return;
    }

    setSavingMethod(method);
    setPricingError(null);
    setPricingSuccess(null);

    try {
      const res = await fetch('/api/admin/settings/delivery-pricing', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deliveryMethod: method, priceEur: price }),
      });

      if (!res.ok) {
        const data = await res.json();
        setPricingError(data.error || 'Грешка при запазване.');
      } else {
        setSavedPrices((prev) => ({ ...prev, [method]: price }));
        setPricingSuccess('Цената е обновена.');
        setTimeout(() => setPricingSuccess(null), 3000);
      }
    } catch {
      setPricingError('Грешка при запазване на цената.');
    } finally {
      setSavingMethod(null);
    }
  };

  return (
    <div className="space-y-3">
      {initialPricing.map((p) => {
        const hasChanged = prices[p.deliveryMethod] !== savedPrices[p.deliveryMethod];
        return (
          <div key={p.deliveryMethod} className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
            <span className="text-sm font-semibold text-gray-700 min-w-[140px]">
              {METHOD_LABELS[p.deliveryMethod] || p.labelBg}
            </span>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={100}
                step={0.5}
                value={prices[p.deliveryMethod] ?? 0}
                onChange={(e) => handlePriceChange(p.deliveryMethod, e.target.value)}
                className="w-20 border rounded-lg px-2 py-1.5 text-sm text-right focus:border-[var(--color-brand-orange)] focus:outline-none"
              />
              <span className="text-sm text-gray-500">€</span>
            </div>
            <button
              type="button"
              onClick={() => handleSavePrice(p.deliveryMethod)}
              disabled={!hasChanged || savingMethod === p.deliveryMethod}
              className="text-xs bg-[var(--color-brand-orange)] text-white px-3 py-1.5 rounded-lg font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {savingMethod === p.deliveryMethod ? '...' : 'Запази'}
            </button>
          </div>
        );
      })}
      {pricingError && (
        <div className="p-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
          {pricingError}
        </div>
      )}
      {pricingSuccess && (
        <div className="p-2 bg-green-50 border border-green-200 rounded-lg text-xs text-green-700">
          {pricingSuccess}
        </div>
      )}
      <p className="text-xs text-gray-400">
        Тези цени се показват на клиентите при поръчка и се записват в поръчката.
      </p>
    </div>
  );
}

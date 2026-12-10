'use client';

import { useEffect, useState } from 'react';
import type { AddressRow, ShippingAddressSnapshot } from '@/lib/supabase/types';
import type { SpeedyOfficeSelection } from '@/lib/order';
import { formatAddressOneLine, getAddressDisplayLabel, formatDeliveryMethodLabel, isSpeedyPickup } from '@/lib/order/format';
import { formatPriceEur } from '@/lib/catalog';
import AddressForm from '@/components/account/AddressForm';
import SpeedyOfficeSelector from '@/components/order/SpeedyOfficeSelector';
import type { DeliveryMethodId } from '@/lib/order-edit/types';

interface DeliveryModalProps {
  mode: 'customer' | 'guest';
  current: { method: DeliveryMethodId; addressId: string | null; address: ShippingAddressSnapshot };
  fees: Partial<Record<DeliveryMethodId, number>>;
  /** Previews, confirms and saves; throws with a message on failure. */
  onSave: (values: Record<string, unknown>) => Promise<void>;
  onClose: () => void;
}

const METHODS: DeliveryMethodId[] = ['address', 'speedy_office', 'speedy_automat'];

const inputClass =
  'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-brand-orange)] focus:border-transparent';

function Field({ id, label, value, onChange, type = 'text', maxLength = 100 }: {
  id: string; label: string; value: string; onChange: (v: string) => void; type?: string; maxLength?: number;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 mb-1">{label}</label>
      <input id={id} type={type} className={inputClass} value={value} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function feeLabel(fees: DeliveryModalProps['fees'], method: DeliveryMethodId): string {
  const fee = fees[method];
  return fee == null ? '' : fee > 0 ? ` (${formatPriceEur(fee)})` : ' (безплатна)';
}

export default function DeliveryModal({ mode, current, fees, onSave, onClose }: DeliveryModalProps) {
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deliveryNotes, setDeliveryNotes] = useState(current.address.delivery_notes ?? '');

  // Logged in: saved addresses
  const [addresses, setAddresses] = useState<AddressRow[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(current.addressId);
  const [adding, setAdding] = useState(false);

  // Guest: the snapshot fields
  const a = current.address;
  const [method, setMethod] = useState<DeliveryMethodId>(current.method);
  const [firstName, setFirstName] = useState(a.first_name ?? '');
  const [lastName, setLastName] = useState(a.last_name ?? '');
  const [phone, setPhone] = useState(a.phone ?? '');
  const [city, setCity] = useState(a.city ?? '');
  const [postalCode, setPostalCode] = useState(a.postal_code ?? '');
  const [street, setStreet] = useState(a.street_address ?? '');
  const [entrance, setEntrance] = useState(a.building_entrance ?? '');
  const [floor, setFloor] = useState(a.floor ?? '');
  const [apartment, setApartment] = useState(a.apartment ?? '');
  const [office, setOffice] = useState<SpeedyOfficeSelection | null>(
    a.speedy_office_id && a.speedy_office_name
      ? { id: a.speedy_office_id, name: a.speedy_office_name, address: a.speedy_office_address ?? '' }
      : null,
  );

  useEffect(() => {
    if (mode !== 'customer') return;
    let active = true;
    fetch('/api/address')
      .then((res) => (res.ok ? res.json() : { addresses: [] }))
      .then((data: { addresses?: AddressRow[] }) => {
        if (active) setAddresses(data.addresses ?? []);
      })
      .catch(() => active && setAddresses([]));
    return () => {
      active = false;
    };
  }, [mode]);

  function selectAddress(address: AddressRow) {
    setSelectedId(address.id);
    // The order's own courier notes stay for its current address; others start from the saved ones.
    setDeliveryNotes(address.id === current.addressId ? (current.address.delivery_notes ?? '') : (address.delivery_notes ?? ''));
  }

  function changeMethod(next: DeliveryMethodId) {
    if (next === method) return;
    setMethod(next);
    // An office cannot be used as an automat or the other way round.
    setOffice(null);
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      if (mode === 'customer') {
        if (!selectedId) throw new Error('Избери адрес за доставка.');
        await onSave({ addressId: selectedId, deliveryNotes });
      } else {
        const pickup = isSpeedyPickup(method);
        if (pickup && !office) throw new Error('Избери офис или автомат на Speedy.');
        await onSave({
          deliveryMethod: method,
          firstName, lastName, phone, deliveryNotes,
          ...(pickup
            ? { speedyOfficeId: office!.id, speedyOfficeName: office!.name, speedyOfficeAddress: office!.address }
            : { city, postalCode, streetAddress: street, buildingEntrance: entrance, floor, apartment }),
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Възникна грешка. Моля, опитайте отново.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="delivery-modal-title">
      <div className="fixed inset-0 bg-black/50" onClick={onClose} />
      <div className="relative bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
        <h2 id="delivery-modal-title" className="text-lg font-semibold text-[var(--color-brand-navy)] mb-4">
          Промяна на доставката
        </h2>

        {mode === 'customer' ? (
          adding ? (
            <AddressForm
              mode="create"
              onSuccess={(address) => {
                setAddresses((prev) => [...(prev ?? []), address]);
                selectAddress(address);
                setAdding(false);
              }}
              onCancel={() => setAdding(false)}
            />
          ) : (
            <div className="space-y-2">
              {addresses === null ? (
                <p className="text-sm text-gray-500">Зареждане на адресите...</p>
              ) : addresses.length === 0 ? (
                <p className="text-sm text-gray-500">Нямаш запазени адреси.</p>
              ) : (
                addresses.map((address) => (
                  <label
                    key={address.id}
                    className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                      selectedId === address.id ? 'border-[var(--color-brand-orange)] bg-orange-50' : 'border-gray-200 hover:border-gray-300'
                    }`}
                  >
                    <input
                      type="radio"
                      name="order-address"
                      checked={selectedId === address.id}
                      onChange={() => selectAddress(address)}
                      className="mt-0.5"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-gray-900">
                        {getAddressDisplayLabel(address)}
                        <span className="ml-2 text-xs text-gray-500">
                          {formatDeliveryMethodLabel(address.delivery_method)}{feeLabel(fees, address.delivery_method)}
                        </span>
                      </span>
                      <span className="block text-xs text-gray-500">
                        {address.first_name} {address.last_name}, {formatAddressOneLine(address)}
                      </span>
                    </span>
                  </label>
                ))
              )}
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="text-sm text-[var(--color-brand-orange)] font-semibold hover:underline"
              >
                + Добави нов адрес
              </button>
            </div>
          )
        ) : (
          <div className="space-y-3">
            <div role="radiogroup" aria-label="Начин на доставка" className="flex flex-wrap gap-2">
              {METHODS.map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={method === m}
                  onClick={() => changeMethod(m)}
                  className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${
                    method === m ? 'bg-[var(--color-brand-orange)] text-white border-transparent' : 'bg-white text-gray-700 border-gray-300'
                  }`}
                >
                  {formatDeliveryMethodLabel(m)}{feeLabel(fees, m)}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field id="delivery-first-name" label="Име на получател" value={firstName} onChange={setFirstName} />
              <Field id="delivery-last-name" label="Фамилия на получател" value={lastName} onChange={setLastName} />
            </div>
            <Field id="delivery-phone" label="Телефон на получател" type="tel" value={phone} onChange={setPhone} maxLength={30} />
            {isSpeedyPickup(method) ? (
              <SpeedyOfficeSelector selectedOffice={office} onSelect={setOffice} deliveryMethod={method} />
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <Field id="delivery-city" label="Град" value={city} onChange={setCity} />
                  <Field id="delivery-postal-code" label="Пощенски код" value={postalCode} onChange={setPostalCode} maxLength={4} />
                </div>
                <Field id="delivery-street" label="Адрес (улица, номер)" value={street} onChange={setStreet} maxLength={500} />
                <div className="grid grid-cols-3 gap-3">
                  <Field id="delivery-entrance" label="Вход" value={entrance} onChange={setEntrance} maxLength={50} />
                  <Field id="delivery-floor" label="Етаж" value={floor} onChange={setFloor} maxLength={50} />
                  <Field id="delivery-apartment" label="Апартамент" value={apartment} onChange={setApartment} maxLength={50} />
                </div>
              </>
            )}
          </div>
        )}

        {!adding && (
          <div className="mt-4">
            <label htmlFor="delivery-notes" className="block text-sm font-medium text-gray-700 mb-1">Бележки за куриера</label>
            <textarea
              id="delivery-notes"
              className={`${inputClass} resize-none`}
              rows={2}
              maxLength={500}
              value={deliveryNotes}
              onChange={(e) => setDeliveryNotes(e.target.value)}
            />
          </div>
        )}

        {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2 mt-4">{error}</p>}

        {!adding && (
          <div className="flex gap-3 justify-end mt-6">
            <button type="button" onClick={onClose} disabled={saving} className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 transition-colors disabled:opacity-50">
              Отказ
            </button>
            <button type="button" onClick={handleSave} disabled={saving} className="px-4 py-2 text-sm font-medium text-white bg-[var(--color-brand-orange)] rounded-lg hover:opacity-90 transition-opacity disabled:opacity-50">
              {saving ? 'Запазване...' : 'Запази'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

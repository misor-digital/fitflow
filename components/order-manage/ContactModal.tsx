'use client';

import { useState } from 'react';
import { isValidPhone } from '@/lib/catalog';

interface ContactModalProps {
  initial: { firstName: string; lastName: string; phone: string | null };
  /** Previews, confirms and saves; throws with a message on failure. */
  onSave: (values: { firstName: string; lastName: string; phone: string }) => Promise<void>;
  onClose: () => void;
}

const inputClass =
  'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-brand-orange)] focus:border-transparent';

export default function ContactModal({ initial, onSave, onClose }: ContactModalProps) {
  const [firstName, setFirstName] = useState(initial.firstName);
  const [lastName, setLastName] = useState(initial.lastName);
  const [phone, setPhone] = useState(initial.phone ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    if (!firstName.trim() || !lastName.trim()) {
      setError('Името и фамилията са задължителни.');
      return;
    }
    if (!isValidPhone(phone.trim())) {
      setError('Въведи валиден телефонен номер.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave({ firstName: firstName.trim(), lastName: lastName.trim(), phone: phone.trim() });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Възникна грешка. Моля, опитайте отново.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="contact-modal-title">
      <div className="fixed inset-0 bg-black/50" onClick={onClose} />
      <div className="relative bg-white rounded-xl shadow-xl w-full max-w-md p-6">
        <h2 id="contact-modal-title" className="text-lg font-semibold text-[var(--color-brand-navy)] mb-1">
          Промяна на контакта
        </h2>
        <p className="text-xs text-gray-500 mb-4">Имейлът на поръчката не може да се променя.</p>

        <div className="space-y-3">
          <div>
            <label htmlFor="contact-first-name" className="block text-sm font-medium text-gray-700 mb-1">Име</label>
            <input id="contact-first-name" className={inputClass} value={firstName} maxLength={100} onChange={(e) => setFirstName(e.target.value)} />
          </div>
          <div>
            <label htmlFor="contact-last-name" className="block text-sm font-medium text-gray-700 mb-1">Фамилия</label>
            <input id="contact-last-name" className={inputClass} value={lastName} maxLength={100} onChange={(e) => setLastName(e.target.value)} />
          </div>
          <div>
            <label htmlFor="contact-phone" className="block text-sm font-medium text-gray-700 mb-1">Телефон</label>
            <input id="contact-phone" type="tel" className={inputClass} value={phone} maxLength={30} onChange={(e) => setPhone(e.target.value)} />
          </div>
        </div>

        {error && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2 mt-4">{error}</p>}

        <div className="flex gap-3 justify-end mt-6">
          <button type="button" onClick={onClose} disabled={saving} className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 transition-colors disabled:opacity-50">
            Отказ
          </button>
          <button type="button" onClick={handleSave} disabled={saving} className="px-4 py-2 text-sm font-medium text-white bg-[var(--color-brand-orange)] rounded-lg hover:opacity-90 transition-opacity disabled:opacity-50">
            {saving ? 'Запазване...' : 'Запази'}
          </button>
        </div>
      </div>
    </div>
  );
}

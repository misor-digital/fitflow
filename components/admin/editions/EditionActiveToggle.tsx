'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { sendJson } from '@/components/admin/inventory/shared';

interface EditionActiveToggleProps {
  editionId: string;
  editionName: string;
  isActive: boolean;
}

/** On/off switch of an edition in the list, with the current state written next to it. */
export default function EditionActiveToggle({ editionId, editionName, isActive }: EditionActiveToggleProps) {
  const router = useRouter();
  const [active, setActive] = useState(isActive);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Follow the server value after a refresh (for example when another tab changed it)
  const [seenProp, setSeenProp] = useState(isActive);
  if (seenProp !== isActive) {
    setSeenProp(isActive);
    setActive(isActive);
  }

  async function handleToggle() {
    const next = !active;
    setBusy(true);
    setError(null);

    const result = await sendJson(`/api/admin/editions/${editionId}/active`, 'PATCH', { active: next });
    setBusy(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }

    setActive(next);
    router.refresh();
  }

  return (
    <div className="flex flex-col items-center gap-1">
      <div className="flex items-center gap-2">
        <button
          type="button"
          role="switch"
          aria-checked={active}
          aria-label={`${active ? 'Деактивирай' : 'Активирай'} „${editionName}“`}
          onClick={handleToggle}
          disabled={busy}
          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors disabled:opacity-50 ${
            active ? 'bg-green-500' : 'bg-gray-200'
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
              active ? 'translate-x-4.5' : 'translate-x-0.5'
            }`}
          />
        </button>
        <span
          className={`inline-block px-2.5 py-0.5 text-xs font-medium rounded-full ${
            active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'
          }`}
        >
          {active ? 'Активна' : 'Неактивна'}
        </span>
      </div>
      {error && (
        <p role="alert" className="max-w-[16rem] text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

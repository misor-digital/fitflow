'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { sendJson } from '@/components/admin/inventory/shared';

interface EditionArchiveActionProps {
  editionId: string;
  editionName: string;
  archived: boolean;
  updatedAt: string;
}

export default function EditionArchiveAction({
  editionId,
  editionName,
  archived,
  updatedAt,
}: EditionArchiveActionProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    if (
      !archived &&
      !window.confirm(
        `Архивирането на „${editionName}“ ще спре новите поръчки и ще освободи активните резервации. Продължавате ли?`,
      )
    ) {
      return;
    }

    setBusy(true);
    setError(null);
    const result = await sendJson<{ edition: { archived_at: string | null } }>(
      `/api/admin/editions/${editionId}/archive`,
      'PATCH',
      { archived: !archived, expectedUpdatedAt: updatedAt },
    );
    setBusy(false);

    if (!result.ok) {
      setError(result.error);
      router.refresh();
      return;
    }

    router.refresh();
  }

  return (
    <div className="flex flex-col items-center gap-1">
      <button
        type="button"
        onClick={handleClick}
        disabled={busy}
        className="text-xs text-gray-600 underline hover:text-[var(--color-brand-navy)] disabled:opacity-50"
      >
        {archived ? 'Възстанови' : 'Архивирай'}
      </button>
      {error && (
        <p role="alert" className="max-w-[16rem] text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

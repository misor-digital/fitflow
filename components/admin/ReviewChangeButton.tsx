'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

/** Marks one or more customer changes as reviewed, then reloads the page (and sidebar counters). */
export default function ReviewChangeButton({ ids, label = 'Прегледано' }: { ids: string[]; label?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  async function review() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/order-changes/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? 'Грешка при отбелязване.');
        return;
      }
      startTransition(() => router.refresh());
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={review}
        disabled={busy}
        className="text-sm px-3 py-1.5 rounded-lg bg-[var(--color-brand-navy)] text-white hover:opacity-90 disabled:opacity-50"
      >
        {busy ? 'Запазване...' : label}
      </button>
      {error && <span className="text-xs text-red-600">{error}</span>}
    </span>
  );
}

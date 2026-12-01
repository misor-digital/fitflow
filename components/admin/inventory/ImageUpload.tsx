'use client';

import { useId, useState } from 'react';
import { INPUT_CLASS, LABEL_CLASS } from './shared';

interface ImageUploadProps {
  label: string;
  value: string | null;
  /**
   * Called with the new URL (or null after removal). May return an error
   * message, for example when the change is saved straight away and fails.
   */
  onChange: (url: string | null) => void | string | null | Promise<void | string | null>;
  removeLabel?: string;
}

/** Photo picker: uploads to the inventory image bucket and previews the result. */
export default function ImageUpload({
  label,
  value,
  onChange,
  removeLabel = 'Премахни снимката',
}: ImageUploadProps) {
  const inputId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/admin/inventory/upload', { method: 'POST', body: formData });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.url !== 'string') {
        setError(typeof data.error === 'string' ? data.error : 'Грешка при качване на файла.');
        return;
      }
      const problem = await onChange(data.url);
      if (problem) setError(problem);
    } catch {
      setError('Грешка при качване на файла.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove() {
    setError(null);
    setBusy(true);
    try {
      const problem = await onChange(null);
      if (problem) setError(problem);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <label htmlFor={inputId} className={LABEL_CLASS}>
        {label}
      </label>
      {value && (
        <div className="mb-2 flex items-end gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={value} alt="" className="h-24 w-24 rounded-lg border border-gray-200 object-cover" />
          <button
            type="button"
            onClick={handleRemove}
            disabled={busy}
            className="text-sm text-red-500 hover:text-red-700 disabled:opacity-50"
          >
            {removeLabel}
          </button>
        </div>
      )}
      <input
        id={inputId}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        disabled={busy}
        onChange={(e) => {
          const input = e.currentTarget;
          void handleFile(input.files?.[0]).finally(() => {
            input.value = '';
          });
        }}
        className={INPUT_CLASS}
      />
      {busy && <p className="mt-1 text-xs text-gray-400">Качване…</p>}
      {error && (
        <p role="alert" className="mt-1 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

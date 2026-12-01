'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ImageProcessingError, prepareImageForUpload } from './downscale';
import { INPUT_CLASS, LABEL_CLASS } from './shared';

interface ImageUploadProps {
  label: string;
  value: string | null;
  /**
   * Called with the new URL (or null after removal). May return an error
   * message, for example when the change is saved straight away and fails.
   */
  onChange: (url: string | null) => void | string | null | Promise<void | string | null>;
  /** Called with true while a photo is being processed, uploaded or saved, so the form can hold its own Save. */
  onBusyChange?: (busy: boolean) => void;
  /** Disable the picker, for example while the form itself is saving. */
  disabled?: boolean;
  removeLabel?: string;
}

/** Photo picker: scales the photo down, uploads it to the inventory image bucket and previews the result. */
export default function ImageUpload({
  label,
  value,
  onChange,
  onBusyChange,
  disabled = false,
  removeLabel = 'Премахни снимката',
}: ImageUploadProps) {
  const inputId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Each photo operation gets a number. When the component goes away (for
  // example the editor is closed) the number moves on and the request is
  // aborted, so a finished upload can no longer call `onChange` and save a
  // photo into an editor that is no longer open.
  const operation = useRef(0);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      operation.current += 1;
      controller.current?.abort();
    };
  }, []);

  function setWorking(working: boolean) {
    setBusy(working);
    onBusyChange?.(working);
  }

  async function handleFile(file: File | undefined) {
    if (!file) return;
    const id = ++operation.current;
    const isCurrent = () => operation.current === id;
    const abort = new AbortController();
    controller.current?.abort();
    controller.current = abort;

    setError(null);
    setWorking(true);
    try {
      const prepared = await prepareImageForUpload(file);
      if (!isCurrent()) return;
      const formData = new FormData();
      formData.append('file', prepared);
      const res = await fetch('/api/admin/inventory/upload', {
        method: 'POST',
        body: formData,
        signal: abort.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!isCurrent()) return;
      if (!res.ok || typeof data.url !== 'string') {
        setError(typeof data.error === 'string' ? data.error : 'Грешка при качване на файла.');
        return;
      }
      const problem = await onChange(data.url);
      if (problem && isCurrent()) setError(problem);
    } catch (err) {
      if (!isCurrent()) return;
      setError(err instanceof ImageProcessingError ? err.message : 'Грешка при качване на файла.');
    } finally {
      if (isCurrent()) setWorking(false);
    }
  }

  async function handleRemove() {
    const id = ++operation.current;
    controller.current?.abort();
    controller.current = null;

    setError(null);
    setWorking(true);
    try {
      const problem = await onChange(null);
      if (problem && operation.current === id) setError(problem);
    } finally {
      if (operation.current === id) setWorking(false);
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
            disabled={busy || disabled}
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
        disabled={busy || disabled}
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

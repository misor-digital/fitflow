/** Small helpers and styles shared by the „Склад“ admin pages and components. */

export const INPUT_CLASS =
  'w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--color-brand-orange)]/30 focus:border-[var(--color-brand-orange)] disabled:bg-gray-50 disabled:text-gray-500';

export const LABEL_CLASS = 'block text-sm font-medium text-gray-700 mb-1';

export const PRIMARY_BUTTON_CLASS =
  'inline-flex items-center px-4 py-2 text-sm font-medium text-white bg-[var(--color-brand-orange)] rounded-lg hover:opacity-90 transition-opacity disabled:opacity-50';

export const SECONDARY_BUTTON_CLASS =
  'inline-flex items-center px-4 py-2 text-sm font-medium text-white bg-[var(--color-brand-navy)] rounded-lg hover:opacity-90 transition-opacity disabled:opacity-50';

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MOVEMENT_REASON_LABELS: Record<string, string> = {
  restock: 'Доставка',
  correction: 'Корекция',
  write_off: 'Отписване',
  order: 'Поръчка',
  assignment: 'Подредена кутия',
  cancellation: 'Отказана поръчка',
};

export const GARMENT_PART_LABELS: Record<string, string> = {
  top: 'горна част',
  bottom: 'долна част',
};

/** `+5` / `−2` (with a real minus sign) */
export function formatChange(delta: number): string {
  return delta > 0 ? `+${delta}` : `\u2212${Math.abs(delta)}`;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string };

/** Call an admin API route and return the parsed JSON or a Bulgarian error message. */
export async function sendJson<T = Record<string, unknown>>(
  url: string,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  body?: unknown,
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: typeof data.error === 'string' ? data.error : 'Възникна грешка. Опитайте отново.' };
    }
    return { ok: true, data: data as T };
  } catch {
    return { ok: false, error: 'Няма връзка със сървъра. Опитайте отново.' };
  }
}

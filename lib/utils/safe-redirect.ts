/**
 * A destination given in a link (e.g. `?next=`) is used only when it is a path on this site:
 * it must start with a single "/" and stay on the same origin. Anything else (another
 * site, `//host`, backslashes, control characters, no value) gives the fallback.
 * Client-safe: no server imports.
 */
export function safeRelativePath(value: string | null | undefined, fallback = '/'): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 500) return fallback;
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(value)) return fallback;
  try {
    if (new URL(value, 'http://localhost').origin !== 'http://localhost') return fallback;
  } catch {
    return fallback;
  }
  return value;
}

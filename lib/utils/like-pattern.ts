/**
 * Turn a plain value into an `ILIKE` pattern that matches only that value
 * (ignoring letter case), so customer input can't act as a wildcard.
 *
 * Escapes the backslash first (it is the escape character), then `%` and `_`.
 * PostgREST also turns every `*` in a like/ilike value into `%`, and an
 * escaped `\*` would become a literal `%`, so `*` is replaced with the
 * single-character wildcard `_` instead. That can match a few more rows than
 * the value itself, so callers that must be exact compare the returned row
 * with `equalsIgnoreCase` afterwards.
 */
export function toExactIlikePattern(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_')
    .replace(/\*/g, '_');
}

/** Case-insensitive equality ignoring surrounding whitespace. */
export function equalsIgnoreCase(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

import 'server-only';
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { checkRateLimitStrict } from '@/lib/utils/rateLimit';

/**
 * Helpers shared by the public /api/editions routes.
 */

export const EDITION_NOT_FOUND_MESSAGE = 'Тази кутия не е намерена.';
export const SERVER_ERROR_MESSAGE = 'Нещо се обърка. Моля, опитайте отново.';
export const INVALID_REQUEST_ORIGIN_MESSAGE = 'Невалидна заявка.';

function originOf(value: string | null): string | null {
  if (!value) return null;
  try {
    const { origin } = new URL(value);
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}

/** The origins this app is served from: the configured site URLs, else the request's own origin. */
function ownOrigins(request: Request): Set<string> {
  const configured = [process.env.NEXT_PUBLIC_SITE_URL, process.env.NEXT_PUBLIC_APP_URL]
    .map((value) => originOf(value ?? null))
    .filter((origin): origin is string => origin !== null);
  return new Set(configured.length > 0 ? configured : [new URL(request.url).origin]);
}

/**
 * Reject a state-changing request that does not come from this site: a
 * cross-site page could otherwise make a visitor's browser replace or release
 * their reservation cookie. The `Origin` header (or, when it is missing, the
 * origin of `Referer`) must be this app's own origin; with `requireJson` the
 * body must also be declared as JSON, which a plain cross-site form cannot send.
 * Returns the 403 response, or null when the request is fine.
 */
export function rejectForeignRequest(
  request: Request,
  options: { requireJson?: boolean } = {},
): NextResponse | null {
  const origin = originOf(request.headers.get('origin')) ?? originOf(request.headers.get('referer'));
  const sameSite = origin !== null && ownOrigins(request).has(origin);

  const contentType = request.headers.get('content-type') ?? '';
  const jsonOk = !options.requireJson || /^application\/json\s*(;|$)/i.test(contentType.trim());

  if (sameSite && jsonOk) return null;
  return NextResponse.json({ error: INVALID_REQUEST_ORIGIN_MESSAGE }, { status: 403 });
}

/**
 * Rate limit for reserving and releasing: 30 per hour per IP in production, 300
 * otherwise. The client IP is read like in /api/order (first `x-forwarded-for`
 * entry); without one all requests share the `unknown` bucket. Fails closed: when
 * the counter is unavailable no new hold is admitted.
 * Returns the 429 response when the limit is exceeded, null otherwise.
 */
export async function rateLimitReservations(): Promise<NextResponse | null> {
  const isProd = process.env.NODE_ENV === 'production';
  const ip = (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';

  const withinLimit = await checkRateLimitStrict(`edition_reserve:${ip}`, isProd ? 30 : 300, 3600);
  if (withinLimit) return null;

  return NextResponse.json(
    { error: 'Твърде много заявки. Моля, опитайте по-късно.' },
    { status: 429 },
  );
}

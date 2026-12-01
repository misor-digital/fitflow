import 'server-only';
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { checkRateLimit } from '@/lib/utils/rateLimit';

/**
 * Helpers shared by the public /api/editions routes.
 */

export const EDITION_NOT_FOUND_MESSAGE = 'Тази кутия не е намерена.';
export const SERVER_ERROR_MESSAGE = 'Нещо се обърка. Моля, опитайте отново.';

/**
 * Rate limit for reserving and releasing: 30 per hour per IP in production, 300
 * otherwise. Returns the 429 response when the limit is exceeded, null otherwise.
 */
export async function rateLimitReservations(): Promise<NextResponse | null> {
  const isProd = process.env.NODE_ENV === 'production';
  const ip = (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';

  const withinLimit = await checkRateLimit(`edition_reserve:${ip}`, isProd ? 30 : 300, 3600);
  if (withinLimit) return null;

  return NextResponse.json(
    { error: 'Твърде много заявки. Моля, опитайте по-късно.' },
    { status: 429 },
  );
}

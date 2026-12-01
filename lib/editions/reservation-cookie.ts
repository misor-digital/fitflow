/**
 * The cookie that identifies a visitor's reservation: a random token in an
 * httpOnly cookie, so guests (no account) can reserve too. The token is the
 * only link between the visitor and their reservation.
 */

import 'server-only';
import { randomBytes } from 'crypto';
import { cookies } from 'next/headers';

export const RESERVATION_COOKIE = 'ff_box_reservation';

const ONE_DAY_SECONDS = 60 * 60 * 24;
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

/** The visitor's token, or null when they have none (or the cookie is not one of ours). */
export async function readReservationToken(): Promise<string | null> {
  const value = (await cookies()).get(RESERVATION_COOKIE)?.value;
  return value && TOKEN_PATTERN.test(value) ? value : null;
}

/** The visitor's token, or a new random one (not yet stored: call `setReservationCookie`). */
export async function getOrCreateReservationToken(): Promise<string> {
  return (await readReservationToken()) ?? randomBytes(32).toString('hex');
}

/** Store the token in the response's cookies (httpOnly, 1 day). */
export async function setReservationCookie(token: string): Promise<void> {
  (await cookies()).set(RESERVATION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: ONE_DAY_SECONDS,
  });
}

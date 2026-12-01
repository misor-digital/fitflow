import 'server-only';
import { NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth/dal';
import type { AuthSession } from '@/lib/auth/dal';
import { INVENTORY_MANAGE_ROLES, INVENTORY_VIEW_ROLES } from '@/lib/auth/permissions';
import { InventoryError } from '@/lib/data/inventory';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * Helpers shared by the /api/admin/inventory routes: role checks, body
 * parsing, input validation and mapping of data-layer errors to responses.
 * Every route checks the session and role itself; the UI is never relied on.
 */

export const INVENTORY_BUCKET = 'inventory-images';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MAX_NAME_LENGTH = 200;
export const MAX_DESCRIPTION_LENGTH = 2000;
export const MAX_NOTE_LENGTH = 500;
const MAX_URL_LENGTH = 1000;
const MAX_SORT_ORDER = 1_000_000;
export const MAX_MOVEMENT_DELTA = 1_000_000;

type Authorization =
  | { ok: true; session: AuthSession }
  | { ok: false; response: NextResponse };

/** Check the session is staff with a role in the view or manage set. */
export async function authorizeInventory(kind: 'view' | 'manage'): Promise<Authorization> {
  const session = await verifySession();
  if (!session || session.profile.user_type !== 'staff') {
    return { ok: false, response: NextResponse.json({ error: 'Неоторизиран достъп.' }, { status: 401 }) };
  }

  const roles = kind === 'manage' ? INVENTORY_MANAGE_ROLES : INVENTORY_VIEW_ROLES;
  if (!session.profile.staff_role || !roles.has(session.profile.staff_role)) {
    return { ok: false, response: NextResponse.json({ error: 'Нямате достъп до тази операция.' }, { status: 403 }) };
  }

  return { ok: true, session };
}

export function isUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

export function badRequest(message: string): NextResponse {
  return NextResponse.json({ error: message }, { status: 400 });
}

export function invalidId(): NextResponse {
  return badRequest('Невалиден идентификатор.');
}

/** Parse the JSON body; null when it is missing, malformed or not an object. */
export async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
    return body as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function invalidBody(): NextResponse {
  return badRequest('Невалиден формат на заявката.');
}

// ---------------------------------------------------------------------------
// Field validation. Each returns an error message or null.
// ---------------------------------------------------------------------------

/** Optional text field: absent is fine, otherwise a string within `max` characters. */
export function checkText(
  body: Record<string, unknown>,
  key: string,
  max: number,
  message: string,
  options: { nullable?: boolean } = {},
): string | null {
  const value = body[key];
  if (value === undefined) return null;
  if (value === null) return options.nullable ? null : message;
  if (typeof value !== 'string' || value.length > max) return message;
  return null;
}

export function checkBoolean(body: Record<string, unknown>, key: string, message: string): string | null {
  const value = body[key];
  if (value === undefined || typeof value === 'boolean') return null;
  return message;
}

export function checkSortOrder(body: Record<string, unknown>): string | null {
  const value = body.sort_order;
  if (value === undefined) return null;
  if (!Number.isInteger(value) || Math.abs(value as number) > MAX_SORT_ORDER) {
    return 'Подредбата трябва да е цяло число.';
  }
  return null;
}

/** Property values: an object (the data layer checks the keys and that values are short text). */
export function checkProperties(body: Record<string, unknown>): string | null {
  const value = body.properties;
  if (value === undefined) return null;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return 'Невалидни свойства.';
  }
  return null;
}

const IMAGE_FILE_PATTERN = /^products\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(jpg|png|webp)$/;

/**
 * Image URLs must be exactly what the upload route returns: the public URL of
 * `products/<uuid>.<jpg|png|webp>` in the inventory image bucket. The URL is
 * parsed (no string-prefix check, so `..` segments, encoded slashes, queries,
 * fragments or credentials cannot pass) and rebuilt from the file path.
 *
 * Returns the canonical URL to store (null clears the image; undefined means
 * the field was not sent) or an error message.
 */
export function readImageUrl(
  body: Record<string, unknown>,
): { error: string; url?: never } | { error: null; url: string | null | undefined } {
  const value = body.image_url;
  if (value === undefined) return { error: null, url: undefined };
  if (value === null || value === '') return { error: null, url: null };

  const invalid = { error: 'Невалидна снимка.' } as const;
  if (typeof value !== 'string' || value.length > MAX_URL_LENGTH) return invalid;

  let given: URL;
  let base: URL;
  try {
    given = new URL(value);
    base = new URL(supabaseAdmin.storage.from(INVENTORY_BUCKET).getPublicUrl('x').data.publicUrl);
  } catch {
    return invalid;
  }

  // `base` ends in ".../inventory-images/x"; the directory is everything before the file name.
  const directory = base.pathname.slice(0, base.pathname.length - 1);
  if (
    given.origin !== base.origin ||
    given.username !== '' ||
    given.password !== '' ||
    given.search !== '' ||
    given.hash !== '' ||
    !given.pathname.startsWith(directory)
  ) {
    return invalid;
  }

  const filePath = given.pathname.slice(directory.length);
  if (!IMAGE_FILE_PATTERN.test(filePath)) return invalid;

  // Only the exact URL the upload route returned is accepted, not a variant
  // that merely normalizes to it (empty "?" or "#", dot segments, odd casing).
  const canonical = supabaseAdmin.storage.from(INVENTORY_BUCKET).getPublicUrl(filePath).data.publicUrl;
  if (value !== canonical) return invalid;

  return { error: null, url: canonical };
}


/** Return the first error message, or null. */
export function firstError(...errors: Array<string | null>): string | null {
  return errors.find((e) => e !== null) ?? null;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Map an error thrown by the inventory data layer to a JSON response. */
export function inventoryErrorResponse(err: unknown, context: string): NextResponse {
  if (err instanceof InventoryError) {
    switch (err.code) {
      case 'VALIDATION':
        return NextResponse.json({ error: err.message }, { status: 400 });
      case 'NOT_FOUND':
        return NextResponse.json({ error: err.message }, { status: 404 });
      case 'INSUFFICIENT_STOCK':
        return NextResponse.json({ error: 'Наличността не може да падне под нула.' }, { status: 409 });
      default:
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
  }
  console.error(`${context} error:`, err);
  return NextResponse.json({ error: 'Грешка при работа със склада. Опитайте отново.' }, { status: 500 });
}

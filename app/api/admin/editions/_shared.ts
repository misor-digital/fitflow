import 'server-only';
import { NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth/dal';
import type { AuthSession } from '@/lib/auth/dal';
import { EDITION_MANAGE_ROLES } from '@/lib/auth/permissions';
import { EditionError, type EditionInput, type EditionSlotInput } from '@/lib/data/editions';
import { EDITION_MODES, EDITION_TIERS } from '@/lib/editions/tiers';
import type { EditionMode, EditionTier } from '@/lib/supabase/types';
import {
  checkSortOrder,
  checkText,
  isUuid,
} from '../inventory/_shared';

/**
 * Helpers shared by the /api/admin/editions routes: the role check, reading the
 * request body and mapping data-layer errors to responses. Every route checks
 * the session and role itself; the UI is never relied on.
 */

const MAX_SLOTS = 40;
const MAX_LIMIT_PRODUCTS = 1000;

type Authorization =
  | { ok: true; session: AuthSession }
  | { ok: false; response: NextResponse };

/** Check the session is staff with a role that may manage editions. */
export async function authorizeEditions(): Promise<Authorization> {
  const session = await verifySession();
  if (!session || session.profile.user_type !== 'staff') {
    return { ok: false, response: NextResponse.json({ error: 'Неоторизиран достъп.' }, { status: 401 }) };
  }

  if (!session.profile.staff_role || !EDITION_MANAGE_ROLES.has(session.profile.staff_role)) {
    return { ok: false, response: NextResponse.json({ error: 'Нямате достъп до тази операция.' }, { status: 403 }) };
  }

  return { ok: true, session };
}

type Parsed = { error: string; input?: never } | { error: null; input: Partial<EditionInput> };

const ISO_TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(?:Z|([+-])(\d{2}):(\d{2}))$/;

function daysInMonth(year: number, month: number): number {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/**
 * A timestamp in the form the database returns (ISO 8601 with up to six
 * fraction digits and a zone), and a real one: month 1–12, a day that exists in
 * that month, hour 0–23, minute and second 0–59, zone offset up to 15:59.
 * Checked field by field, so nothing depends on how Date.parse treats edge cases.
 */
export function isValidRevisionTimestamp(value: string): boolean {
  const match = ISO_TIMESTAMP.exec(value);
  if (!match) return false;

  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  if (year < 1 || month < 1 || month > 12) return false;
  if (day < 1 || day > daysInMonth(year, month)) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;

  if (match[7] !== undefined) {
    if (Number(match[8]) > 15 || Number(match[9]) > 59) return false;
  }
  return true;
}

/**
 * The `updated_at` of the edition as the caller last read it. Optional: when
 * sent, the save is refused (409) if the edition has been changed since. The
 * string is passed on unchanged, so its microseconds are kept.
 */
export function readExpectedUpdatedAt(
  body: Record<string, unknown>,
): { error: string; value?: never } | { error: null; value: string | null } {
  const value = body.expectedUpdatedAt;
  if (value === undefined || value === null) return { error: null, value: null };
  if (typeof value !== 'string' || !isValidRevisionTimestamp(value)) {
    return { error: 'Невалидна версия на специалната кутия. Презаредете страницата.' };
  }
  return { error: null, value };
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

/**
 * Check the shape of an edition body (types only; the data layer checks the
 * rules) and return the fields that were sent.
 */
export function parseEditionBody(body: Record<string, unknown>): Parsed {
  const textError =
    checkText(body, 'slug', 200, 'Адресът може да съдържа само малки латински букви, цифри и тирета.') ??
    checkText(body, 'name', 1000, 'Невалидно име.') ??
    checkText(body, 'intro', 100_000, 'Невалидно въведение.', { nullable: true }) ??
    checkText(body, 'preset', 100, 'Невалиден стил.') ??
    checkSortOrder(body);
  if (textError) return { error: textError };

  if (body.slug !== undefined && typeof body.slug !== 'string') {
    return { error: 'Адресът може да съдържа само малки латински букви, цифри и тирета.' };
  }
  if (body.name !== undefined && typeof body.name !== 'string') return { error: 'Въведете име на специалната кутия.' };
  if (body.is_active !== undefined && typeof body.is_active !== 'boolean') {
    return { error: 'Невалидна стойност за активност.' };
  }
  if (body.delivery_working_days !== undefined && typeof body.delivery_working_days !== 'number') {
    return { error: 'Доставката трябва да е между 1 и 15 работни дни.' };
  }

  const input: Partial<EditionInput> = {};
  if (body.slug !== undefined) input.slug = body.slug as string;
  if (body.name !== undefined) input.name = body.name as string;
  if (body.intro !== undefined) input.intro = body.intro as string | null;
  if (body.is_active !== undefined) input.is_active = body.is_active as boolean;
  if (body.delivery_working_days !== undefined) input.delivery_working_days = body.delivery_working_days as number;
  if (body.preset !== undefined) input.preset = body.preset as string;
  if (body.sort_order !== undefined) input.sort_order = body.sort_order as number;

  if (body.modes !== undefined) {
    if (!isStringArray(body.modes) || body.modes.some((m) => !EDITION_MODES.includes(m as EditionMode))) {
      return { error: 'Невалиден начин на поръчка.' };
    }
    input.modes = [...new Set(body.modes)] as EditionMode[];
  }

  if (body.tiers !== undefined) {
    if (!isStringArray(body.tiers) || body.tiers.some((t) => !EDITION_TIERS.includes(t as EditionTier))) {
      return { error: 'Невалиден вид кутия.' };
    }
    input.tiers = [...new Set(body.tiers)] as EditionTier[];
  }

  if (body.slots !== undefined) {
    if (!Array.isArray(body.slots) || body.slots.length > MAX_SLOTS) return { error: 'Невалидно съдържание на кутията.' };
    const slots: EditionSlotInput[] = [];
    for (const raw of body.slots as unknown[]) {
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        return { error: 'Невалидно съдържание на кутията.' };
      }
      const slot = raw as Record<string, unknown>;
      if (typeof slot.tier !== 'string' || !EDITION_TIERS.includes(slot.tier as EditionTier)) {
        return { error: 'Невалиден вид кутия.' };
      }
      if (typeof slot.category_id !== 'string' || !isUuid(slot.category_id)) {
        return { error: 'Изберете категория.' };
      }
      if (typeof slot.quantity !== 'number' || !Number.isInteger(slot.quantity)) {
        return { error: 'Броят трябва да е цяло число от 1 до 20.' };
      }
      slots.push({ tier: slot.tier as EditionTier, category_id: slot.category_id, quantity: slot.quantity });
    }
    input.slots = slots;
  }

  if (body.product_ids !== undefined) {
    if (
      !isStringArray(body.product_ids) ||
      body.product_ids.length > MAX_LIMIT_PRODUCTS ||
      body.product_ids.some((id) => !isUuid(id))
    ) {
      return { error: 'Невалиден идентификатор на продукт.' };
    }
    input.product_ids = body.product_ids;
  }

  return { error: null, input };
}

/** Map an error thrown by the editions data layer to a JSON response. */
export function editionErrorResponse(err: unknown, context: string): NextResponse {
  if (err instanceof EditionError) {
    switch (err.code) {
      case 'VALIDATION':
        return NextResponse.json({ error: err.message }, { status: 400 });
      case 'NOT_FOUND':
        return NextResponse.json({ error: err.message }, { status: 404 });
      case 'CONFLICT':
        return NextResponse.json({ error: err.message }, { status: 409 });
      default:
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
  }
  console.error(`${context} error:`, err);
  return NextResponse.json(
    { error: 'Грешка при работа със специалните кутии. Опитайте отново.' },
    { status: 500 },
  );
}

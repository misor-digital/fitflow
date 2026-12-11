import { type NextRequest, NextResponse } from 'next/server';
import { saveEditionMessages, type EditionMessageInput } from '@/lib/data/editions';
import { EDITION_MODES, EDITION_TIERS } from '@/lib/editions/tiers';
import type { EditionMode, EditionTier } from '@/lib/supabase/types';
import { badRequest, invalidBody, invalidId, isUuid, readJsonObject } from '../../../inventory/_shared';
import { authorizeEditions, editionErrorResponse } from '../../_shared';

const MAX_BODY_LENGTH = 10_000;
const INVALID = 'Невалидни съобщения.';

/** Shape check only; the data layer checks the rules and gives the friendly messages. */
function parseMessages(value: unknown): EditionMessageInput[] | null {
  if (!Array.isArray(value) || value.length > 50) return null;
  const messages: EditionMessageInput[] = [];
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
    const m = raw as Record<string, unknown>;
    if (typeof m.body !== 'string' || m.body.length > MAX_BODY_LENGTH) return null;
    if (!Array.isArray(m.tiers) || m.tiers.some((t) => !EDITION_TIERS.includes(t as EditionTier))) return null;
    if (!Array.isArray(m.modes) || m.modes.some((x) => !EDITION_MODES.includes(x as EditionMode))) return null;
    if (
      typeof m.show_on_page !== 'boolean' ||
      typeof m.show_in_checkout !== 'boolean' ||
      typeof m.show_in_email !== 'boolean'
    ) {
      return null;
    }
    messages.push({
      body: m.body,
      tiers: m.tiers as EditionTier[],
      modes: m.modes as EditionMode[],
      show_on_page: m.show_on_page,
      show_in_checkout: m.show_in_checkout,
      show_in_email: m.show_in_email,
    });
  }
  return messages;
}

// PUT /api/admin/editions/:id/messages - replace the customer messages of an edition (manage roles)
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await authorizeEditions();
    if (!auth.ok) return auth.response;

    const { id } = await params;
    if (!isUuid(id)) return invalidId();

    const body = await readJsonObject(request);
    if (!body) return invalidBody();

    const messages = parseMessages(body.messages);
    if (!messages) return badRequest(INVALID);

    const saved = await saveEditionMessages(id, messages);
    return NextResponse.json({ success: true, messages: saved });
  } catch (err) {
    return editionErrorResponse(err, 'PUT /api/admin/editions/[id]/messages');
  }
}

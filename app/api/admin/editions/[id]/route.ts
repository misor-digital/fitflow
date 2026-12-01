import { type NextRequest, NextResponse } from 'next/server';
import { getEditionById, updateEdition } from '@/lib/data/editions';
import { badRequest, invalidBody, invalidId, isUuid, readJsonObject } from '../../inventory/_shared';
import { authorizeEditions, editionErrorResponse, parseEditionBody, readExpectedUpdatedAt } from '../_shared';

// GET /api/admin/editions/:id - one edition with its slots (manage roles)
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await authorizeEditions();
    if (!auth.ok) return auth.response;

    const { id } = await params;
    if (!isUuid(id)) return invalidId();

    const edition = await getEditionById(id);
    if (!edition) return NextResponse.json({ error: 'Специалната кутия не е намерена.' }, { status: 404 });
    return NextResponse.json({ edition });
  } catch (err) {
    return editionErrorResponse(err, 'GET /api/admin/editions/[id]');
  }
}

// PATCH /api/admin/editions/:id - edit an edition; slots and product_ids, when sent, replace the stored ones (manage roles)
export async function PATCH(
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

    const parsed = parseEditionBody(body);
    if (parsed.error !== null) return badRequest(parsed.error);
    const expected = readExpectedUpdatedAt(body);
    if (expected.error !== null) return badRequest(expected.error);

    const edition = await updateEdition(id, parsed.input, { expectedUpdatedAt: expected.value });
    return NextResponse.json({ success: true, edition });
  } catch (err) {
    return editionErrorResponse(err, 'PATCH /api/admin/editions/[id]');
  }
}

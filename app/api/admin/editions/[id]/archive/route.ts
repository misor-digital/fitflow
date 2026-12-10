import { type NextRequest, NextResponse } from 'next/server';
import { setEditionArchived } from '@/lib/data/editions';
import { badRequest, invalidBody, invalidId, isUuid, readJsonObject } from '../../../inventory/_shared';
import { authorizeEditions, editionErrorResponse, readExpectedUpdatedAt } from '../../_shared';

// PATCH /api/admin/editions/:id/archive - archive or restore an edition (manage roles)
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
    if (typeof body.archived !== 'boolean') {
      return badRequest('Полето „archived“ е задължително и трябва да е булева стойност.');
    }

    const expected = readExpectedUpdatedAt(body);
    if (expected.error !== null) return badRequest(expected.error);

    const edition = await setEditionArchived(id, body.archived, { expectedUpdatedAt: expected.value });
    return NextResponse.json({ success: true, edition });
  } catch (err) {
    return editionErrorResponse(err, 'PATCH /api/admin/editions/[id]/archive');
  }
}

import { type NextRequest, NextResponse } from 'next/server';
import { createEdition, listEditions } from '@/lib/data/editions';
import { badRequest, invalidBody, readJsonObject } from '../inventory/_shared';
import { authorizeEditions, editionErrorResponse, parseEditionBody } from './_shared';

// GET /api/admin/editions - all editions with their slots (manage roles)
export async function GET(): Promise<NextResponse> {
  try {
    const auth = await authorizeEditions();
    if (!auth.ok) return auth.response;

    const editions = await listEditions();
    return NextResponse.json({ editions });
  } catch (err) {
    return editionErrorResponse(err, 'GET /api/admin/editions');
  }
}

// POST /api/admin/editions - create an edition (manage roles)
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authorizeEditions();
    if (!auth.ok) return auth.response;

    const body = await readJsonObject(request);
    if (!body) return invalidBody();

    if (typeof body.slug !== 'string') {
      return badRequest('Адресът може да съдържа само малки латински букви, цифри и тирета.');
    }
    if (typeof body.name !== 'string') return badRequest('Въведете име на специалната кутия.');

    const parsed = parseEditionBody(body);
    if (parsed.error !== null) return badRequest(parsed.error);

    const edition = await createEdition({ ...parsed.input, slug: body.slug, name: body.name });
    return NextResponse.json({ success: true, edition }, { status: 201 });
  } catch (err) {
    return editionErrorResponse(err, 'POST /api/admin/editions');
  }
}

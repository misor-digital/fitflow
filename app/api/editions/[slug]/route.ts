import { type NextRequest, NextResponse } from 'next/server';
import { getEditionStorefront } from '@/lib/data/edition-storefront';
import { readReservationToken } from '@/lib/editions/reservation-cookie';
import { EDITION_NOT_FOUND_MESSAGE, SERVER_ERROR_MESSAGE } from '../_shared';

const NO_STORE = { 'Cache-Control': 'no-store' };

// GET /api/editions/:slug - public storefront data of an active edition
// A visitor's own reserved items count as available to them (their cookie token is ignored).
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
): Promise<NextResponse> {
  try {
    const { slug } = await params;
    const storefront = await getEditionStorefront(slug, { excludeToken: await readReservationToken() });

    if (!storefront) {
      return NextResponse.json({ error: EDITION_NOT_FOUND_MESSAGE }, { status: 404, headers: NO_STORE });
    }
    return NextResponse.json(storefront, { headers: NO_STORE });
  } catch (err) {
    console.error('GET /api/editions/[slug] error:', err);
    return NextResponse.json({ error: SERVER_ERROR_MESSAGE }, { status: 500, headers: NO_STORE });
  }
}

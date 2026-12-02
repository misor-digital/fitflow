import { NextResponse } from 'next/server';
import { listActiveEditions } from '@/lib/data/editions';
import { toActiveEditionCard } from '@/lib/editions/discovery';
import { SERVER_ERROR_MESSAGE } from '../_shared';

// GET /api/editions/active - the active special boxes for the navigation, the homepage and the list page.
// Public. "active" cannot collide with an edition slug (it is a reserved slug).
export async function GET(): Promise<NextResponse> {
  try {
    const editions = await listActiveEditions();
    return NextResponse.json(editions.map(toActiveEditionCard), {
      headers: { 'Cache-Control': 'public, max-age=60' },
    });
  } catch (err) {
    console.error('GET /api/editions/active error:', err);
    return NextResponse.json({ error: SERVER_ERROR_MESSAGE }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}

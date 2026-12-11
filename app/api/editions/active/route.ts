import { NextResponse } from 'next/server';
import { listDiscoverableEditions } from '@/lib/data/edition-storefront';
import { toActiveEditionCard } from '@/lib/editions/discovery';
import { SERVER_ERROR_MESSAGE } from '../_shared';

// GET /api/editions/active - the special boxes for the navigation, the homepage and the list page:
// active editions with a tier a customer can fill (the edition page would answer 404 otherwise).
// Public, but `private`: the proxy also runs on this path and may add a refreshed session cookie,
// which must never be stored in a shared cache. "active" cannot collide with an edition slug (reserved).
export async function GET(): Promise<NextResponse> {
  try {
    const editions = await listDiscoverableEditions();
    return NextResponse.json(editions.map(toActiveEditionCard), {
      headers: { 'Cache-Control': 'private, max-age=60' },
    });
  } catch (err) {
    console.error('GET /api/editions/active error:', err);
    return NextResponse.json({ error: SERVER_ERROR_MESSAGE }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}

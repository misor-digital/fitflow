import { NextResponse, type NextRequest } from 'next/server';
import { verifySession } from '@/lib/auth/dal';
import { ORDER_VIEW_ROLES } from '@/lib/auth/permissions';
import { markOrderChangesReviewed } from '@/lib/data/order-changes';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ============================================================================
// POST /api/admin/order-changes/review - Mark customer changes as reviewed
// Body: { ids: string[] }. Records who reviewed and when; already reviewed
// changes keep their first reviewer.
// ============================================================================

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const session = await verifySession();
    if (!session || session.profile.user_type !== 'staff') {
      return NextResponse.json({ error: 'Неоторизиран достъп.' }, { status: 401 });
    }
    if (!session.profile.staff_role || !ORDER_VIEW_ROLES.has(session.profile.staff_role)) {
      return NextResponse.json({ error: 'Нямате достъп до тази операция.' }, { status: 403 });
    }

    const body = (await request.json().catch(() => null)) as { ids?: unknown } | null;
    const ids = body?.ids;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 200 || !ids.every((id) => typeof id === 'string' && UUID_REGEX.test(id))) {
      return NextResponse.json({ error: 'Невалиден списък с промени.' }, { status: 400 });
    }

    const reviewed = await markOrderChangesReviewed(ids as string[], session.userId);
    return NextResponse.json({ success: true, reviewed });
  } catch (error) {
    console.error('Error marking order changes reviewed:', error);
    return NextResponse.json({ error: 'Грешка при отбелязване на промените.' }, { status: 500 });
  }
}

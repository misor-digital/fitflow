import { type NextRequest, NextResponse } from 'next/server';
import { getOrderByPersonalizationToken } from '@/lib/data/order-personalization';
import {
  orderCustomerAuthor,
  readEditInput,
  saveOrderEdit,
  isEditFailure,
} from '@/lib/order-edit/service';
import { checkRateLimit } from '@/lib/utils/rateLimit';

// ============================================================================
// PATCH /api/order/:id - Post-checkout personalization (token-authorized)
//
// Lets a customer finish box personalization from the thank-you page right
// after checkout. Guest-safe: authorization is by a one-time personalization
// token minted at order creation (no session required). Saved through the
// shared order change handling: recorded in the change history, one email.
// ============================================================================

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const { id } = await params;

    // ------------------------------------------------------------------
    // Parse body
    // ------------------------------------------------------------------
    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'Невалиден формат на заявката.' },
        { status: 400 },
      );
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { error: 'Невалиден формат на заявката.' },
        { status: 400 },
      );
    }

    const action = body.action as string | undefined;
    if (action !== 'update_preferences') {
      return NextResponse.json(
        { error: 'Невалидно действие.' },
        { status: 400 },
      );
    }

    const token = body.token as string | undefined;
    if (!token || typeof token !== 'string') {
      return NextResponse.json(
        { error: 'Липсва или невалиден токен.' },
        { status: 401 },
      );
    }

    // ------------------------------------------------------------------
    // Rate limit (per token)
    // ------------------------------------------------------------------
    const withinLimit = await checkRateLimit(
      `order_personalization:${token}`,
      10,
      60,
    );
    if (!withinLimit) {
      return NextResponse.json(
        { error: 'Твърде много заявки. Моля, опитайте по-късно.' },
        { status: 429 },
      );
    }

    // ------------------------------------------------------------------
    // Token lookup (validates expiry + editable status)
    // ------------------------------------------------------------------
    const order = await getOrderByPersonalizationToken(token);
    if (!order || order.id !== id) {
      return NextResponse.json(
        { error: 'Връзката е невалидна или е изтекла.' },
        { status: 404 },
      );
    }

    // ------------------------------------------------------------------
    // Build + validate preferences (strict, same as subscriptions). Order
    // notes are not part of this update: they are entered on the order page
    // and stay as stored, even when a client sends `additional_notes`.
    // ------------------------------------------------------------------
    const prefs = body.preferences as Record<string, unknown> | undefined;
    if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) {
      return NextResponse.json(
        { error: 'Липсват данни за предпочитания.' },
        { status: 400 },
      );
    }
    const { additional_notes: _ignoredNotes, ...preferences } = prefs;

    const after = await readEditInput('preferences', preferences, order, null);
    if (isEditFailure(after)) {
      return NextResponse.json(
        { error: after.error, errors: after.errors },
        { status: after.status },
      );
    }

    // ------------------------------------------------------------------
    // Persist (uses up the one-time token, checked again in the write)
    // ------------------------------------------------------------------
    const result = await saveOrderEdit({
      order,
      after,
      author: orderCustomerAuthor(order, order.user_id ? 'customer' : 'guest'),
      personalizationToken: token,
    });

    if (!result.ok) {
      // A token used up or expired in the meantime reads like an unknown link.
      const status = result.code === 'not_found' || result.code === 'not_editable' ? 404 : result.status;
      const error = status === 404 ? 'Връзката е невалидна или е изтекла.' : result.error;
      return NextResponse.json({ error }, { status });
    }

    return NextResponse.json({
      success: true,
      message: 'Предпочитанията са запазени.',
    });
  } catch (error) {
    console.error('Error updating order personalization:', error);
    return NextResponse.json(
      { error: 'Възникна грешка. Моля, опитайте отново.' },
      { status: 500 },
    );
  }
}

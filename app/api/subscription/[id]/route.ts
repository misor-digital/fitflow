import { type NextRequest, NextResponse } from 'next/server';
import { verifySession } from '@/lib/auth';
import {
  getSubscriptionById,
  getSubscriptionHistory,
  getOrdersByUser,
  getAddressById,
  getUpcomingCycles,
  getDeliveryCycles,
  pauseSubscription,
  resumeSubscription,
  cancelSubscription,
  updateSubscriptionPreferences,
  updateSubscriptionAddress,
  updateSubscriptionFrequency,
  enrichSubscriptionsWithLastCycle,
} from '@/lib/data';
import {
  canPause,
  canResume,
  canCancel,
  validatePreferenceUpdate,
  validateFrequencyChange,
  validateCancellationReason,
  findNextCycleForSubscription,
} from '@/lib/subscription';
import { deriveWantsPersonalizationSnake } from '@/lib/order';
import { checkRateLimit } from '@/lib/utils/rateLimit';
import {
  sendSubscriptionPausedEmail,
  sendSubscriptionResumedEmail,
  sendSubscriptionCancelledEmail,
  sendSubscriptionFrequencyChangedEmail,
  sendSubscriptionAddressChangedEmail,
  sendSubscriptionPreferencesUpdatedEmail,
  formatAddressForEmail,
} from '@/lib/subscription/notifications';
import { syncSubscriptionChange } from '@/lib/email/contact-sync';
import type { SubscriptionPreferencesUpdate } from '@/lib/subscription';

// ============================================================================
// GET /api/subscription/:id - Subscription detail
// ============================================================================

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    // 1. Auth check
    const session = await verifySession();
    if (!session) {
      return NextResponse.json(
        { error: 'Изисква се вход в акаунта.' },
        { status: 401 },
      );
    }

    // 2. Load subscription with ownership check
    const { id } = await params;
    const subscription = await getSubscriptionById(id, session.userId);
    if (!subscription) {
      return NextResponse.json(
        { error: 'Абонаментът не е намерен.' },
        { status: 404 },
      );
    }

    // 3. Load history + cycles for next delivery
    const [history, allOrders, upcomingCycles, allCycles] = await Promise.all([
      getSubscriptionHistory(id),
      getOrdersByUser(session.userId),
      getUpcomingCycles(),
      getDeliveryCycles(),
    ]);

    // 4. Compute per-subscription next delivery (self-heal last_delivered_cycle_id)
    const allCyclesSorted = [...allCycles].sort(
      (a, b) => a.delivery_date.localeCompare(b.delivery_date),
    );
    const [healedSub] = await enrichSubscriptionsWithLastCycle([subscription]);
    const nextCycle = findNextCycleForSubscription(healedSub, upcomingCycles, allCyclesSorted);

    // 5. Load linked orders for this user (filter by subscription_id client-side)
    const linkedOrders = allOrders.filter(
      (order) => order.subscription_id === id,
    );

    return NextResponse.json({
      subscription: {
        ...subscription,
        nextDeliveryDate: nextCycle?.delivery_date ?? null,
        nextCycleId: nextCycle?.id ?? null,
      },
      history,
      linkedOrders,
    });
  } catch (error) {
    console.error('Error fetching subscription detail:', error);
    return NextResponse.json(
      { error: 'Грешка при зареждане на абонамента.' },
      { status: 500 },
    );
  }
}

// ============================================================================
// PATCH /api/subscription/:id - Subscription lifecycle & updates
// ============================================================================

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    // ------------------------------------------------------------------
    // Auth check
    // ------------------------------------------------------------------
    const session = await verifySession();
    if (!session) {
      return NextResponse.json(
        { error: 'Изисква се вход в акаунта.' },
        { status: 401 },
      );
    }

    // ------------------------------------------------------------------
    // Rate limit (20 per minute per user)
    // ------------------------------------------------------------------
    const withinLimit = await checkRateLimit(
      `subscription_action:${session.userId}`,
      20,
      60,
    );
    if (!withinLimit) {
      return NextResponse.json(
        { error: 'Твърде много заявки. Моля, опитайте по-късно.' },
        { status: 429 },
      );
    }

    // ------------------------------------------------------------------
    // Parse body
    // ------------------------------------------------------------------
    const { id } = await params;
    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'Невалиден формат на заявката.' },
        { status: 400 },
      );
    }

    const action = body.action as string | undefined;
    if (!action) {
      return NextResponse.json(
        { error: 'Липсва действие (action).' },
        { status: 400 },
      );
    }

    // ------------------------------------------------------------------
    // Dispatch by action
    // ------------------------------------------------------------------

    switch (action) {
      // ================================================================
      // PAUSE
      // ================================================================
      case 'pause': {
        const sub = await getSubscriptionById(id, session.userId);
        if (!sub) {
          return NextResponse.json(
            { error: 'Абонаментът не е намерен.' },
            { status: 404 },
          );
        }
        if (!canPause(sub)) {
          return NextResponse.json(
            { error: 'Абонаментът не може да бъде спрян в текущото състояние.' },
            { status: 400 },
          );
        }

        await pauseSubscription(id, session.userId);

        // Fire-and-forget email
        if (session.email) {
          sendSubscriptionPausedEmail(session.email, sub).catch(() => {});
          syncSubscriptionChange({
            email: session.email,
            status: 'paused',
            boxType: sub.box_type,
            frequency: sub.frequency,
          }).catch(console.error);
        }

        return NextResponse.json({
          success: true,
          message: 'Абонаментът е спрян.',
        });
      }

      // ================================================================
      // RESUME
      // ================================================================
      case 'resume': {
        const sub = await getSubscriptionById(id, session.userId);
        if (!sub) {
          return NextResponse.json(
            { error: 'Абонаментът не е намерен.' },
            { status: 404 },
          );
        }
        if (!canResume(sub)) {
          return NextResponse.json(
            { error: 'Абонаментът не може да бъде подновен в текущото състояние.' },
            { status: 400 },
          );
        }

        // Note: Resuming a subscription does NOT retroactively generate orders
        // for cycles that have already been processed. The subscriber will be
        // included starting from the next eligible cycle.
        await resumeSubscription(id, session.userId);

        // Fire-and-forget email
        if (session.email) {
          const { getUpcomingCycles } = await import('@/lib/data');
          const now = new Date();
          const upcomingAll = await getUpcomingCycles();
          const upcoming = upcomingAll.find(c => !c.order_cutoff_at || new Date(c.order_cutoff_at) > now) ?? null;
          sendSubscriptionResumedEmail(
            session.email,
            sub,
            upcoming?.delivery_date ?? '',
          ).catch(() => {});
          syncSubscriptionChange({
            email: session.email,
            status: 'active',
            boxType: sub.box_type,
            frequency: sub.frequency,
          }).catch(console.error);
        }

        return NextResponse.json({
          success: true,
          message: 'Абонаментът е подновен.',
        });
      }

      // ================================================================
      // CANCEL
      // ================================================================
      case 'cancel': {
        const reason = body.reason as string | undefined;
        if (!reason || typeof reason !== 'string') {
          return NextResponse.json(
            { error: 'Причината за отказ е задължителна.' },
            { status: 400 },
          );
        }

        const reasonValid = validateCancellationReason(reason);
        if (!reasonValid) {
          return NextResponse.json(
            { error: 'Причината трябва да е между 1 и 1000 символа.' },
            { status: 400 },
          );
        }

        const sub = await getSubscriptionById(id, session.userId);
        if (!sub) {
          return NextResponse.json(
            { error: 'Абонаментът не е намерен.' },
            { status: 404 },
          );
        }
        if (!canCancel(sub)) {
          return NextResponse.json(
            { error: 'Абонаментът не може да бъде отказан в текущото състояние.' },
            { status: 400 },
          );
        }

        await cancelSubscription(id, session.userId, reason);

        // Fire-and-forget email
        if (session.email) {
          sendSubscriptionCancelledEmail(session.email, sub).catch(() => {});
          syncSubscriptionChange({
            email: session.email,
            status: 'cancelled',
            boxType: sub.box_type,
            frequency: sub.frequency,
          }).catch(console.error);
        }

        return NextResponse.json({
          success: true,
          message: 'Абонаментът е отказан.',
        });
      }

      // ================================================================
      // UPDATE PREFERENCES
      // ================================================================
      case 'update_preferences': {
        const prefs = body.preferences as Record<string, unknown> | undefined;
        if (!prefs || typeof prefs !== 'object') {
          return NextResponse.json(
            { error: 'Липсват данни за предпочитания.' },
            { status: 400 },
          );
        }

        const sub = await getSubscriptionById(id, session.userId);
        if (!sub) {
          return NextResponse.json(
            { error: 'Абонаментът не е намерен.' },
            { status: 404 },
          );
        }

        if (sub.status !== 'active' && sub.status !== 'paused') {
          return NextResponse.json(
            { error: 'Предпочитанията могат да се обновяват само на активни или спрени абонаменти.' },
            { status: 400 },
          );
        }

        // Notes are only changed when the request carries the key (a string
        // sets them, an explicit null clears them). Without it the stored
        // notes stay, e.g. when the thank-you popup saves other preferences.
        const notesUpdate: { additional_notes?: string | null } =
          'additional_notes' in prefs
            ? { additional_notes: typeof prefs.additional_notes === 'string' ? prefs.additional_notes : null }
            : {};

        const prefsUpdate: SubscriptionPreferencesUpdate = {
          wants_personalization: deriveWantsPersonalizationSnake({
            sports: Array.isArray(prefs.sports) ? prefs.sports : null,
            sport_other: typeof prefs.sport_other === 'string' ? prefs.sport_other : null,
            colors: Array.isArray(prefs.colors) ? prefs.colors : null,
            flavors: Array.isArray(prefs.flavors) ? prefs.flavors : null,
            flavor_other: typeof prefs.flavor_other === 'string' ? prefs.flavor_other : null,
          }),
          sports: Array.isArray(prefs.sports) ? prefs.sports : null,
          sport_other: typeof prefs.sport_other === 'string' ? prefs.sport_other : null,
          colors: Array.isArray(prefs.colors) ? prefs.colors : null,
          flavors: Array.isArray(prefs.flavors) ? prefs.flavors : null,
          flavor_other: typeof prefs.flavor_other === 'string' ? prefs.flavor_other : null,
          dietary: Array.isArray(prefs.dietary) ? prefs.dietary : null,
          dietary_other: typeof prefs.dietary_other === 'string' ? prefs.dietary_other : null,
          size_upper: typeof prefs.size_upper === 'string' ? prefs.size_upper : null,
          size_lower: typeof prefs.size_lower === 'string' ? prefs.size_lower : null,
          ...notesUpdate,
        };

        const validation = validatePreferenceUpdate(prefsUpdate, sub.box_type);
        if (!validation.valid) {
          return NextResponse.json(
            { error: validation.errors[0], errors: validation.errors },
            { status: 400 },
          );
        }

        const saved = await updateSubscriptionPreferences(id, session.userId, prefsUpdate);

        // Fire-and-forget email
        if (session.email) {
          const oldPrefs = {
            wants_personalization: sub.wants_personalization,
            sports: sub.sports, colors: sub.colors, flavors: sub.flavors,
            dietary: sub.dietary, size_upper: sub.size_upper, size_lower: sub.size_lower,
            additional_notes: sub.additional_notes,
          };
          // New notes come from the stored row, so an omitted key never shows
          // as a change (or restores an older value) in the email.
          const newPrefs = { ...prefsUpdate, additional_notes: saved.additional_notes };
          sendSubscriptionPreferencesUpdatedEmail(session.email, sub, oldPrefs, newPrefs as unknown as Record<string, unknown>)
            .catch(() => {});
        }

        return NextResponse.json({
          success: true,
          message: 'Предпочитанията са обновени.',
        });
      }

      // ================================================================
      // UPDATE ADDRESS
      // ================================================================
      case 'update_address': {
        const newAddressId = body.addressId as string | undefined;
        if (!newAddressId || typeof newAddressId !== 'string') {
          return NextResponse.json(
            { error: 'Адресът е задължителен.' },
            { status: 400 },
          );
        }

        const sub = await getSubscriptionById(id, session.userId);
        if (!sub) {
          return NextResponse.json(
            { error: 'Абонаментът не е намерен.' },
            { status: 404 },
          );
        }

        // Verify address ownership
        const addressOwned = await getAddressById(newAddressId, session.userId);
        if (!addressOwned) {
          return NextResponse.json(
            { error: 'Избраният адрес не е намерен.' },
            { status: 400 },
          );
        }

        await updateSubscriptionAddress(id, session.userId, newAddressId);

        // Fire-and-forget email
        if (session.email) {
          const oldAddr = sub.default_address_id
            ? await getAddressById(sub.default_address_id, session.userId)
            : null;
          sendSubscriptionAddressChangedEmail(
            session.email, sub,
            formatAddressForEmail(oldAddr),
            formatAddressForEmail(addressOwned),
          ).catch(() => {});
        }

        return NextResponse.json({
          success: true,
          message: 'Адресът е обновен.',
        });
      }

      // ================================================================
      // UPDATE FREQUENCY
      // ================================================================
      case 'update_frequency': {
        const newFrequency = body.frequency as string | undefined;
        if (!newFrequency || typeof newFrequency !== 'string') {
          return NextResponse.json(
            { error: 'Честотата е задължителна.' },
            { status: 400 },
          );
        }

        const sub = await getSubscriptionById(id, session.userId);
        if (!sub) {
          return NextResponse.json(
            { error: 'Абонаментът не е намерен.' },
            { status: 404 },
          );
        }

        const freqValidation = validateFrequencyChange(sub.frequency, newFrequency);
        if (!freqValidation.valid) {
          return NextResponse.json(
            { error: freqValidation.error },
            { status: 400 },
          );
        }

        await updateSubscriptionFrequency(id, session.userId, newFrequency as 'monthly' | 'seasonal');

        // Fire-and-forget email
        if (session.email) {
          sendSubscriptionFrequencyChangedEmail(session.email, sub, sub.frequency, newFrequency)
            .catch(() => {});
        }

        return NextResponse.json({
          success: true,
          message: 'Честотата е обновена.',
        });
      }

      // ================================================================
      // Unknown action
      // ================================================================
      default:
        return NextResponse.json(
          { error: 'Невалидно действие.' },
          { status: 400 },
        );
    }
  } catch (error) {
    console.error('Error processing subscription action:', error);
    return NextResponse.json(
      { error: 'Възникна грешка. Моля, опитайте отново.' },
      { status: 500 },
    );
  }
}

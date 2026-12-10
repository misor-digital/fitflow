import { type NextRequest, NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { verifySession } from '@/lib/auth';
import { isValidPhone } from '@/lib/catalog';
import {
  getSubscriptionsByUser,
  getUpcomingCycles,
  getDeliveryCycles,
  getAddressById,
  calculatePrice,
  createSubscription,
  createAddress,
  validatePromoCode,
  incrementPromoCodeUsage,
  enrichSubscriptionsWithLastCycle,
} from '@/lib/data';
import { validatePreferenceUpdate, findNextCycleForSubscription } from '@/lib/subscription';
import { deriveWantsPersonalizationSnake } from '@/lib/order';
import { checkRateLimit } from '@/lib/utils/rateLimit';
import { trackSubscribeCapi, buildCapiUserData, generateEventId } from '@/lib/analytics';
import { determineFirstCycle } from '@/lib/delivery/assignment';
import { generateSingleOrderForSubscription } from '@/lib/delivery/generate';
import { sendSubscriptionCreatedEmail } from '@/lib/subscription/notifications';
import { syncSubscriptionChange } from '@/lib/email/contact-sync';
import {
  generateSubscriptionConversionEmail,
  SUBSCRIPTION_CONVERSION_SUBJECT,
} from '@/lib/email/order-subscription-conversion-email';
import { resolveEmailLabels, FREQUENCY_LABELS, buildPersonalizationLines } from '@/lib/email/labels';
import { sendTransactionalEmail } from '@/lib/email/brevo/transactional';
import {
  getOrderByConversionToken,
  markOrderConvertedToSubscription,
  findOrCreateCustomerAccount,
} from '@/lib/data/order-subscription-conversion';
import { mapOrderBoxToSubscriptionBox } from '@/lib/subscription/order-conversion';
import { STAFF_MANAGEMENT_ROLES } from '@/lib/auth/permissions';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type { SubscriptionInsert } from '@/lib/supabase/types';
import type { SubscriptionWithDelivery } from '@/lib/subscription';

// ============================================================================
// Valid subscription box types & frequencies
// ============================================================================

const VALID_SUB_BOX_TYPES = new Set(['monthly-standard', 'monthly-premium']);
const VALID_FREQUENCIES = new Set(['monthly', 'seasonal']);

/** Longest order note accepted from the order page (same limit as POST /api/order). */
const MAX_NOTES = 500;

// ============================================================================
// GET /api/subscription - List user's subscriptions
// ============================================================================

export async function GET(): Promise<NextResponse> {
  try {
    // 1. Auth check
    const session = await verifySession();
    if (!session) {
      return NextResponse.json(
        { error: 'Изисква се вход в акаунта.' },
        { status: 401 },
      );
    }

    // 2. Load subscriptions
    const subscriptions = await getSubscriptionsByUser(session.userId);

    // 3. Load upcoming cycles and all cycles for per-subscription matching
    const [upcomingCycles, allCycles] = await Promise.all([
      getUpcomingCycles(),
      getDeliveryCycles(),
    ]);

    // Sort all cycles ascending by date for shouldIncludeInCycle
    const allCyclesSorted = [...allCycles].sort(
      (a, b) => a.delivery_date.localeCompare(b.delivery_date),
    );

    // 4. Enrich with next delivery info (per-subscription cycle matching)
    const healedSubscriptions = await enrichSubscriptionsWithLastCycle(subscriptions);
    const enriched: SubscriptionWithDelivery[] = healedSubscriptions.map((sub) => {
      const nextCycle = findNextCycleForSubscription(sub, upcomingCycles, allCyclesSorted);
      return {
        ...sub,
        nextDeliveryDate: nextCycle?.delivery_date ?? null,
        nextCycleId: nextCycle?.id ?? null,
        nextCycleCutoffAt: nextCycle?.order_cutoff_at ?? null,
      };
    });

    return NextResponse.json({ subscriptions: enriched });
  } catch (error) {
    console.error('Error fetching subscriptions:', error);
    return NextResponse.json(
      { error: 'Грешка при зареждане на абонаментите.' },
      { status: 500 },
    );
  }
}

// ============================================================================
// POST /api/subscription - Create a new subscription
// ============================================================================

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    // ------------------------------------------------------------------
    // Step 1: Parse body (before auth - need conversionToken early)
    // ------------------------------------------------------------------
    let data: Record<string, unknown>;
    try {
      data = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'Невалиден формат на заявката.' },
        { status: 400 },
      );
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return NextResponse.json({ error: 'Невалиден формат на заявката.' }, { status: 400 });
    }

    const {
      boxType,
      frequency,
      preferences,
      sizes,
      addressId,
      promoCode,
      conversionToken,
      onBehalfOfUserId,
      campaignPromoCode,
    } = data as {
      boxType?: string;
      frequency?: string;
      wantsPersonalization?: boolean;
      preferences?: {
        sports?: string[];
        sportOther?: string;
        colors?: string[];
        flavors?: string[];
        flavorOther?: string;
        dietary?: string[];
        dietaryOther?: string;
        additionalNotes?: string;
      };
      sizes?: { upper?: string; lower?: string };
      addressId?: string;
      promoCode?: string | null;
      conversionToken?: string | null;
      onBehalfOfUserId?: string | null;
      campaignPromoCode?: string | null;
      address?: {
        firstName?: string;
        lastName?: string;
        phone?: string;
        city?: string;
        postalCode?: string;
        streetAddress?: string;
        buildingEntrance?: string;
        floor?: string;
        apartment?: string;
        deliveryNotes?: string;
      };
      deliveryMethod?: string;
      speedyOfficeId?: string;
      speedyOfficeName?: string;
      speedyOfficeAddress?: string;
      firstName?: string;
      lastName?: string;
      phone?: string;
    };

    if (preferences?.additionalNotes !== undefined && typeof preferences.additionalNotes !== 'string') {
      return NextResponse.json({ error: 'Невалиден формат на бележките.' }, { status: 400 });
    }
    // Conversions of older records keep notes longer than the order page
    // allows, so the limit applies only without a conversion token.
    if (
      !conversionToken &&
      typeof preferences?.additionalNotes === 'string' &&
      preferences.additionalNotes.length > MAX_NOTES
    ) {
      return NextResponse.json({ error: 'Бележките са прекалено дълги.' }, { status: 400 });
    }

    // Validate phone (required)
    const bodyPhone = (data as Record<string, unknown>).phone as string | undefined;
    const addrPhone = ((data as Record<string, unknown>).address as Record<string, string> | undefined)?.phone;
    const resolvedPhone = addrPhone?.trim() || (bodyPhone as string)?.trim() || '';
    if (resolvedPhone && !isValidPhone(resolvedPhone)) {
      return NextResponse.json({ error: 'Невалиден телефонен номер.' }, { status: 400 });
    }

    // ------------------------------------------------------------------
    // Step 2: Conversion Token Handling (BEFORE auth check)
    // ------------------------------------------------------------------
    let sourceOrder: Awaited<ReturnType<typeof getOrderByConversionToken>> | null = null;

    if (conversionToken) {
      const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!UUID_REGEX.test(conversionToken)) {
        return NextResponse.json(
          { error: 'Невалиден линк за конвертиране.' },
          { status: 400 },
        );
      }

      sourceOrder = await getOrderByConversionToken(conversionToken);
      if (!sourceOrder) {
        return NextResponse.json(
          { error: 'Невалиден или изтекъл линк за конвертиране.' },
          { status: 400 },
        );
      }
    }

    // ------------------------------------------------------------------
    // Step 3: Auth check (modified to allow guest conversion)
    // ------------------------------------------------------------------
    const session = await verifySession();
    let userId: string | null = null;

    if (session) {
      userId = session.userId;
    } else if (sourceOrder) {
      // Guest with valid conversion token - account created below
      userId = null;
    } else {
      return NextResponse.json(
        { error: 'Изисква се вход в акаунта.' },
        { status: 401 },
      );
    }

    // ------------------------------------------------------------------
    // Step 3b: On-Behalf-Of Check (admin placing subscription for customer)
    // ------------------------------------------------------------------
    if (onBehalfOfUserId) {
      if (
        !session ||
        session.profile.user_type !== 'staff' ||
        !session.profile.staff_role ||
        !STAFF_MANAGEMENT_ROLES.has(session.profile.staff_role)
      ) {
        return NextResponse.json(
          { error: 'Нямате право да създавате абонаменти от името на друг потребител.' },
          { status: 403 },
        );
      }

      const { data: targetUser, error: targetError } =
        await supabaseAdmin.auth.admin.getUserById(onBehalfOfUserId);
      if (targetError || !targetUser?.user) {
        return NextResponse.json(
          { error: 'Клиентският акаунт не беше намерен.' },
          { status: 404 },
        );
      }

      console.log('[AdminAudit] On-behalf subscription', {
        action: 'on_behalf_subscription',
        adminId: session.userId,
        customerId: onBehalfOfUserId,
        customerEmail: targetUser.user.email,
        timestamp: new Date().toISOString(),
      });

      userId = onBehalfOfUserId;
    }

    // ------------------------------------------------------------------
    // Step 3c: Guest Auto-Account Creation (conversion flow)
    // ------------------------------------------------------------------
    let accountLoginUrl: string | null = null;
    let isNewAccount = false;

    if (!userId && sourceOrder) {
      const accountResult = await findOrCreateCustomerAccount(
        sourceOrder.customer_email,
        sourceOrder.customer_first_name,
        sourceOrder.customer_last_name,
      );
      userId = accountResult.userId;
      accountLoginUrl = accountResult.loginUrl;
      isNewAccount = accountResult.isNew;
    }

    // At this point, userId MUST be set
    if (!userId) {
      return NextResponse.json(
        { error: 'Не може да се определи потребителският акаунт.' },
        { status: 400 },
      );
    }

    // ------------------------------------------------------------------
    // Step 4: Rate limit (5/hour regular, 50/hour staff, keyed by user or token)
    // ------------------------------------------------------------------
    const isStaff = session?.profile?.user_type === 'staff' && !!session.profile.staff_role;
    const rateLimitKey = session
      ? `subscription_create:${userId}`
      : `subscription_create:token:${conversionToken}`;
    const withinLimit = await checkRateLimit(rateLimitKey, isStaff ? 50 : 5, 3600);
    if (!withinLimit) {
      return NextResponse.json(
        { error: 'Твърде много заявки. Моля, опитайте по-късно.' },
        { status: 429 },
      );
    }

    // ------------------------------------------------------------------
    // Step 5: Validate inputs
    // ------------------------------------------------------------------
    // Determine effective box type (server-authoritative from source order)
    let effectiveBoxType = boxType;
    if (sourceOrder) {
      effectiveBoxType = mapOrderBoxToSubscriptionBox(sourceOrder.box_type);
    }

    if (
      !effectiveBoxType ||
      typeof effectiveBoxType !== 'string' ||
      !VALID_SUB_BOX_TYPES.has(effectiveBoxType)
    ) {
      return NextResponse.json(
        { error: 'Невалиден тип кутия за абонамент.' },
        { status: 400 },
      );
    }

    // Validate frequency
    if (!frequency || typeof frequency !== 'string' || !VALID_FREQUENCIES.has(frequency)) {
      return NextResponse.json(
        { error: 'Невалидна честота на доставка.' },
        { status: 400 },
      );
    }

    const effectivePromoInput = promoCode || campaignPromoCode || null;
    let validatedPromoCode: string | undefined;
    let validatedPromoRow: Awaited<ReturnType<typeof validatePromoCode>> = null;
    if (effectivePromoInput) {
      validatedPromoRow = await validatePromoCode(effectivePromoInput, userId);
      if (!validatedPromoRow) {
        return NextResponse.json(
          { error: 'Промо кодът вече не е валиден. Премахнете го и опитайте отново.' },
          { status: 400 },
        );
      }
      validatedPromoCode = effectivePromoInput;
    }

    // Validate addressId - must be provided and owned by resolved user
    // For conversion flow, create address from inline data if no addressId
    let resolvedAddressId = addressId;

    if (!resolvedAddressId && sourceOrder && userId) {
      const {
        address: inlineAddress,
        deliveryMethod: dm,
        speedyOfficeId: soId,
        speedyOfficeName: soName,
        speedyOfficeAddress: soAddr,
        firstName: bodyFirstName,
        lastName: bodyLastName,
        phone: bodyPhone,
      } = data as Record<string, unknown>;
      const addr = inlineAddress as Record<string, string> | undefined;

      if ((dm === 'speedy_office' || dm === 'speedy_automat') && soId) {
        const created = await createAddress({
          user_id: userId,
          first_name: (addr?.firstName || bodyFirstName as string || sourceOrder.customer_first_name).trim(),
          last_name: (addr?.lastName || bodyLastName as string || sourceOrder.customer_last_name).trim(),
          phone: (addr?.phone || bodyPhone as string || sourceOrder.customer_phone || '').trim() || null,
          city: '',
          postal_code: '',
          street_address: '',
          delivery_method: dm as 'speedy_office' | 'speedy_automat',
          speedy_office_id: soId as string,
          speedy_office_name: (soName as string) || null,
          speedy_office_address: (soAddr as string) || null,
          is_default: true,
        });
        resolvedAddressId = created.id;
      } else if (addr?.city && addr?.streetAddress) {
        const created = await createAddress({
          user_id: userId,
          first_name: (addr.firstName || bodyFirstName as string || sourceOrder.customer_first_name).trim(),
          last_name: (addr.lastName || bodyLastName as string || sourceOrder.customer_last_name).trim(),
          phone: (addr.phone || bodyPhone as string || sourceOrder.customer_phone || '').trim() || null,
          city: addr.city.trim(),
          postal_code: (addr.postalCode || '').trim(),
          street_address: addr.streetAddress.trim(),
          building_entrance: (addr.buildingEntrance || '').trim() || null,
          floor: (addr.floor || '').trim() || null,
          apartment: (addr.apartment || '').trim() || null,
          delivery_notes: (addr.deliveryNotes || '').trim() || null,
          delivery_method: 'address',
          is_default: true,
        });
        resolvedAddressId = created.id;
      }
    }

    if (!resolvedAddressId || typeof resolvedAddressId !== 'string') {
      return NextResponse.json(
        { error: 'Адресът е задължителен.' },
        { status: 400 },
      );
    }

    const savedAddress = await getAddressById(resolvedAddressId, userId);
    if (!savedAddress) {
      return NextResponse.json(
        { error: 'Избраният адрес не е намерен.' },
        { status: 400 },
      );
    }

    // ------------------------------------------------------------------
    // Step 5b: Override personalization from source order (conversion)
    // ------------------------------------------------------------------
    let effectiveSports = preferences?.sports ?? null;
    let effectiveColors = preferences?.colors ?? null;
    let effectiveFlavors = preferences?.flavors ?? null;
    let effectiveDietary = preferences?.dietary ?? null;
    let effectiveSizeUpper = sizes?.upper ?? null;
    let effectiveSizeLower = sizes?.lower ?? null;
    let effectiveSportOther = preferences?.sportOther ?? null;
    let effectiveFlavorOther = preferences?.flavorOther ?? null;
    let effectiveDietaryOther = preferences?.dietaryOther ?? null;
    let effectiveAdditionalNotes = preferences?.additionalNotes ?? null;

    if (sourceOrder) {
      effectiveSports = preferences?.sports ?? sourceOrder.sports;
      effectiveColors = preferences?.colors ?? sourceOrder.colors;
      effectiveFlavors = preferences?.flavors ?? sourceOrder.flavors;
      effectiveDietary = preferences?.dietary ?? sourceOrder.dietary;
      effectiveSizeUpper = sizes?.upper ?? sourceOrder.size_upper;
      effectiveSizeLower = sizes?.lower ?? sourceOrder.size_lower;
      effectiveSportOther = preferences?.sportOther ?? sourceOrder.sport_other;
      effectiveFlavorOther = preferences?.flavorOther ?? sourceOrder.flavor_other;
      effectiveDietaryOther = preferences?.dietaryOther ?? sourceOrder.dietary_other;
      effectiveAdditionalNotes = preferences?.additionalNotes === undefined
        ? sourceOrder.additional_notes
        : preferences.additionalNotes.trim() || null;
    }

    // Personalization is derived from the optional fields, never a client flag.
    const effectiveWantsPersonalization = deriveWantsPersonalizationSnake({
      sports: effectiveSports,
      sport_other: effectiveSportOther,
      colors: effectiveColors,
      flavors: effectiveFlavors,
      flavor_other: effectiveFlavorOther,
    });

    // ------------------------------------------------------------------
    // Step 6: Validate preferences (mandatory dietary/size always enforced)
    // ------------------------------------------------------------------
    {
      const prefsForValidation = {
        wants_personalization: effectiveWantsPersonalization,
        sports: effectiveSports,
        sport_other: effectiveSportOther,
        colors: effectiveColors,
        flavors: effectiveFlavors,
        flavor_other: effectiveFlavorOther,
        dietary: effectiveDietary,
        dietary_other: effectiveDietaryOther,
        size_upper: effectiveSizeUpper,
        size_lower: effectiveSizeLower,
        additional_notes: effectiveAdditionalNotes,
      };

      const validation = validatePreferenceUpdate(prefsForValidation, effectiveBoxType);
      if (!validation.valid) {
        return NextResponse.json(
          { error: validation.errors[0], errors: validation.errors },
          { status: 400 },
        );
      }
    }

    // ------------------------------------------------------------------
    // Step 7: Server-side price calculation (with per-user promo validation)
    // ------------------------------------------------------------------
    const priceInfo = await calculatePrice(effectiveBoxType, validatedPromoCode);

    // ------------------------------------------------------------------
    // Step 8: Determine first cycle (with mid-cycle support)
    // ------------------------------------------------------------------
    let cycleId: string | null = null;
    let needsImmediateOrder = false;

    try {
      const cycleResult = await determineFirstCycle();
      cycleId = cycleResult.cycleId;
      needsImmediateOrder = cycleResult.needsImmediateOrder;
    } catch {
      // No available cycle - subscription picked up when next cycle is created
      const now = new Date();
      const upcomingAll = await getUpcomingCycles();
      const eligible = upcomingAll.find(c => !c.order_cutoff_at || new Date(c.order_cutoff_at) > now);
      cycleId = eligible?.id ?? null;
    }

    // ------------------------------------------------------------------
    // Step 9: Create subscription
    // ------------------------------------------------------------------
    const subscriptionData: SubscriptionInsert = {
      user_id: userId,
      box_type: effectiveBoxType,
      frequency,
      wants_personalization: effectiveWantsPersonalization,
      sports: effectiveSports,
      sport_other: effectiveSportOther,
      colors: effectiveColors,
      flavors: effectiveFlavors,
      flavor_other: effectiveFlavorOther,
      dietary: effectiveDietary,
      dietary_other: effectiveDietaryOther,
      size_upper: effectiveSizeUpper,
      size_lower: effectiveSizeLower,
      additional_notes: effectiveAdditionalNotes,
      promo_code: priceInfo.promoCode ?? null,
      discount_percent: priceInfo.discountPercent ?? null,
      base_price_eur: priceInfo.originalPriceEur ?? priceInfo.finalPriceEur,
      current_price_eur: priceInfo.finalPriceEur,
      promo_max_cycles: validatedPromoRow?.default_max_cycles ?? null,
      promo_cycles_used: 0,
      default_address_id: resolvedAddressId,
      first_cycle_id: cycleId,
    };

    const subscription = await createSubscription(
      subscriptionData,
      userId,
      sourceOrder ? { convertedFromOrderId: sourceOrder.id } : undefined,
    );

    // 9a. Increment promo code usage (with per-user tracking)
    if (priceInfo.promoCode) {
      try {
        await incrementPromoCodeUsage(priceInfo.promoCode, userId);
      } catch (promoError) {
        console.warn('Failed to increment promo code usage:', promoError);
      }
    }

    // 9a-bis. Server-side Meta CAPI event tracking (Subscribe custom event)
    let subscribeCapiEventId: string | undefined;
    try {
      const headersList = await headers();
      const customerEmail = sourceOrder?.customer_email ?? session?.email ?? '';
      const customerFirstName = sourceOrder?.customer_first_name ?? '';
      const customerLastName = sourceOrder?.customer_last_name ?? '';

      const { userData, referer } = await buildCapiUserData({
        headersObj: headersList,
        email: customerEmail || undefined,
        firstName: customerFirstName || undefined,
        lastName: customerLastName || undefined,
        fbc: (data as Record<string, unknown>).fbc as string | undefined,
        fbp: (data as Record<string, unknown>).fbp as string | undefined,
      });

      subscribeCapiEventId = generateEventId();
      const capiResult = await trackSubscribeCapi({
        eventId: subscribeCapiEventId,
        sourceUrl:
          referer ||
          `${process.env.NEXT_PUBLIC_SITE_URL || 'https://fitflow.bg'}/subscription`,
        userData,
        customData: {
          currency: 'EUR',
          value: priceInfo.finalPriceEur,
          content_name: effectiveBoxType,
          content_category: 'subscription',
          content_type: 'product',
        },
      });

      if (!capiResult.success) {
        console.warn('Meta CAPI Subscribe event failed:', capiResult.error);
      }
    } catch (capiError) {
      console.error('Error sending Meta CAPI Subscribe event:', capiError);
    }

    // ------------------------------------------------------------------
    // Step 9b: If subscribing into a cycle that's already processing,
    //          generate their order now (late addition)
    // ------------------------------------------------------------------
    if (needsImmediateOrder && cycleId) {
      try {
        await generateSingleOrderForSubscription(subscription.id, cycleId, 'system');
      } catch (err) {
        console.error('Late-addition order generation failed:', err);
        // Non-fatal - subscription was created, order can be manually added
      }
    }

    // ------------------------------------------------------------------
    // Step 10: Post-creation - mark order converted + send emails
    // ------------------------------------------------------------------
    if (sourceOrder) {
      // Mark the source order as converted
      await markOrderConvertedToSubscription(sourceOrder.id, subscription.id);

      // Send conversion-specific email with setup-password link (fire-and-forget)
      const nowForEmail = new Date();
      const upcomingAllForEmail = await getUpcomingCycles();
      const upcomingForEmail = upcomingAllForEmail.find(c => !c.order_cutoff_at || new Date(c.order_cutoff_at) > nowForEmail) ?? null;
      const nextDate = upcomingForEmail?.delivery_date ?? '';
      const customerEmail = sourceOrder.customer_email;

      (async () => {
        try {
          const labels = await resolveEmailLabels();
          const boxName = labels.boxTypes[effectiveBoxType] ?? effectiveBoxType;
          const frequencyLabel = FREQUENCY_LABELS[frequency] ?? frequency;
          const personalizationLines = buildPersonalizationLines({
            wants_personalization: effectiveWantsPersonalization,
            sports: effectiveSports,
            sport_other: effectiveSportOther,
            colors: effectiveColors,
            flavors: effectiveFlavors,
            flavor_other: effectiveFlavorOther,
            dietary: effectiveDietary,
            dietary_other: effectiveDietaryOther,
            size_upper: effectiveSizeUpper,
            size_lower: effectiveSizeLower,
            additional_notes: effectiveAdditionalNotes,
          }, labels);

          const html = generateSubscriptionConversionEmail({
            firstName: sourceOrder.customer_first_name,
            lastName: sourceOrder.customer_last_name,
            email: customerEmail,
            boxType: effectiveBoxType,
            boxName,
            frequency,
            frequencyLabel,
            basePriceEur: subscription.base_price_eur,
            currentPriceEur: subscription.current_price_eur,
            promoCode: subscription.promo_code,
            discountPercent: subscription.discount_percent,
            nextDeliveryDate: nextDate,
            orderNumber: sourceOrder.order_number,
            subscriptionNumber: subscription.subscription_number,
            isNewAccount,
            loginUrl: accountLoginUrl,
            deliveryFeeEur: sourceOrder.delivery_fee_eur ?? null,
            deliveryCycleName: upcomingForEmail?.title,
            personalizationLines,
            delivery: {
              deliveryMethod: sourceOrder.delivery_method as 'address' | 'speedy_office' | 'speedy_automat' | null,
              speedyOfficeName: sourceOrder.shipping_address?.speedy_office_name ?? null,
              speedyOfficeAddress: sourceOrder.shipping_address?.speedy_office_address ?? null,
              recipientName: `${sourceOrder.customer_first_name} ${sourceOrder.customer_last_name}`.trim(),
              recipientPhone: sourceOrder.customer_phone ?? null,
              shippingAddress: sourceOrder.shipping_address
                ? {
                    firstName: sourceOrder.shipping_address.first_name,
                    lastName: sourceOrder.shipping_address.last_name,
                    phone: sourceOrder.shipping_address.phone ?? null,
                    city: sourceOrder.shipping_address.city ?? null,
                    postalCode: sourceOrder.shipping_address.postal_code ?? null,
                    streetAddress: sourceOrder.shipping_address.street_address ?? null,
                    buildingEntrance: sourceOrder.shipping_address.building_entrance ?? null,
                    floor: sourceOrder.shipping_address.floor ?? null,
                    apartment: sourceOrder.shipping_address.apartment ?? null,
                    deliveryNotes: sourceOrder.shipping_address.delivery_notes ?? null,
                  }
                : null,
            },
          });

          await sendTransactionalEmail({
            to: { email: customerEmail, name: `${sourceOrder.customer_first_name} ${sourceOrder.customer_last_name}`.trim() },
            subject: SUBSCRIPTION_CONVERSION_SUBJECT,
            htmlContent: html,
            tags: ['subscription', 'conversion'],
            category: 'sub-conversion',
            relatedEntityType: 'subscription',
            relatedEntityId: subscription.id,
          });
        } catch (err) {
          console.error('[EMAIL] subscription-conversion failed:', err);
        }
      })();

      // Brevo sync - subscription activation
      syncSubscriptionChange({
        email: customerEmail,
        status: 'active',
        boxType: effectiveBoxType,
        frequency,
      }).catch(console.error);
    } else {
      // Regular flow - send confirmation email
      const nowForRegEmail = new Date();
      const upcomingAllForRegEmail = await getUpcomingCycles();
      const upcomingForEmail = upcomingAllForRegEmail.find(c => !c.order_cutoff_at || new Date(c.order_cutoff_at) > nowForRegEmail) ?? null;
      const nextDate = upcomingForEmail?.delivery_date ?? '';
      const emailAddr = session?.email ?? '';

      if (emailAddr) {
        sendSubscriptionCreatedEmail(emailAddr, subscription, nextDate, upcomingForEmail?.title, savedAddress).catch(() => {});

        // Sync subscription to Brevo contacts (fire-and-forget)
        syncSubscriptionChange({
          email: emailAddr,
          status: 'active',
          boxType: effectiveBoxType,
          frequency,
        }).catch(console.error);
      }
    }

    // ------------------------------------------------------------------
    // Step 11: Return response
    // ------------------------------------------------------------------
    const responsePayload: Record<string, unknown> = {
      success: true,
      subscription,
      capiEventId: subscribeCapiEventId ?? null,
    };

    if (accountLoginUrl) {
      responsePayload.accountLoginUrl = accountLoginUrl;
    }
    if (isNewAccount) {
      responsePayload.isNewAccount = isNewAccount;
    }

    return NextResponse.json(responsePayload, { status: 201 });
  } catch (error) {
    console.error('Error creating subscription:', error);
    return NextResponse.json(
      { error: 'Възникна грешка при създаване на абонамент.' },
      { status: 500 },
    );
  }
}

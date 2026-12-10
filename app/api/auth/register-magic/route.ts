/**
 * Public API - Magic-Link Registration
 *
 * POST /api/auth/register-magic
 *
 * Creates a new user account without a password and sends
 * a magic link to activate the account and optionally set a password.
 * Rate-limited to 5 requests/minute per IP.
 */

import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isValidEmail } from '@/lib/catalog';
import { sanitizeInput } from '@/lib/utils/sanitize';
import { checkRateLimit } from '@/lib/utils/rateLimit';
import { sendEmail } from '@/lib/email/emailService';
import { generateMagicLinkLoginEmail, generateMagicRegistrationEmail } from '@/lib/email/templates';
import { syncNewUser } from '@/lib/email/contact-sync';
import { getUserByEmail } from '@/lib/auth/get-user-by-email';

const SUCCESS_RESPONSE = {
  success: true,
  message: 'Проверете имейла си за линк за активация.',
};

export async function POST(request: Request): Promise<NextResponse> {
  try {
    // ---- Rate limiting ---------------------------------------------------
    const ip = request.headers.get('x-forwarded-for') ?? 'unknown';
    const withinLimit = await checkRateLimit('register_magic:' + ip, 5, 60);
    if (!withinLimit) {
      return NextResponse.json(
        { error: 'Твърде много опити. Моля, опитайте по-късно.' },
        { status: 429 },
      );
    }

    // ---- Parse & validate body -------------------------------------------
    const body = await request.json();
    const { email, firstName, lastName, wantsPromos } = body as {
      email?: string;
      firstName?: string;
      lastName?: string;
      wantsPromos?: boolean;
    };

    if (!email || typeof email !== 'string') {
      return NextResponse.json(
        { error: 'Полето email е задължително.' },
        { status: 400 },
      );
    }

    const normalizedEmail = email.trim().toLowerCase();

    if (!isValidEmail(normalizedEmail)) {
      return NextResponse.json(
        { error: 'Невалиден email адрес.' },
        { status: 400 },
      );
    }

    if (!firstName || typeof firstName !== 'string' || !firstName.trim() ||
        !lastName || typeof lastName !== 'string' || !lastName.trim()) {
      return NextResponse.json(
        { error: 'Полето за име е задължително.' },
        { status: 400 },
      );
    }

    const sanitizedFirst = sanitizeInput(firstName, 50);
    const sanitizedLast = sanitizeInput(lastName, 50);

    if (!sanitizedFirst || !sanitizedLast) {
      return NextResponse.json(
        { error: 'Полето за име е задължително.' },
        { status: 400 },
      );
    }

    const isSubscriber = Boolean(wantsPromos);

    // ---- Find or create the account --------------------------------------
    let isNewUser = !(await getUserByEmail(normalizedEmail));

    if (isNewUser) {
      const { error: createError } = await supabaseAdmin.auth.admin.createUser({
        email: normalizedEmail,
        email_confirm: false,
        user_metadata: {
          full_name: `${sanitizedFirst} ${sanitizedLast}`,
          is_subscriber: isSubscriber,
          has_password: false,
        },
      });

      if (createError) {
        // Another request may have created the account since the lookup.
        if (createError.message?.includes('already registered')) {
          isNewUser = false;
        } else {
          console.error('[register-magic] createUser failed:', createError);
          return NextResponse.json(
            { error: 'Възникна грешка. Моля, опитайте по-късно.' },
            { status: 500 },
          );
        }
      }
    }

    // ---- Generate magic link ---------------------------------------------
    const { data: linkData, error: linkError } =
      await supabaseAdmin.auth.admin.generateLink({
        type: 'magiclink',
        email: normalizedEmail,
      });

    if (linkError || !linkData?.properties?.hashed_token) {
      console.error('[register-magic] generateLink failed:', linkError);
      return NextResponse.json(
        { error: 'Възникна грешка. Моля, опитайте по-късно.' },
        { status: 500 },
      );
    }

    // Build a direct callback URL with the hashed token (bypasses PKCE mismatch).
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://fitflow.bg';
    const callbackUrl = new URL('/auth/callback', siteUrl);
    callbackUrl.searchParams.set('token_hash', linkData.properties.hashed_token);
    callbackUrl.searchParams.set('type', 'magiclink');
    if (isNewUser) callbackUrl.searchParams.set('next', '/setup-password');
    const linkUrl = callbackUrl.toString();

    const sanitizedDisplayName = `${sanitizedFirst} ${sanitizedLast}`;

    // ---- Send email ------------------------------------------------------
    const emailResult = await sendEmail({
      to: isNewUser ? { email: normalizedEmail, name: sanitizedDisplayName } : { email: normalizedEmail },
      subject: isNewUser ? 'Активирай акаунта си във FitFlow' : 'Вход във FitFlow',
      htmlContent: isNewUser
        ? generateMagicRegistrationEmail(sanitizedDisplayName, linkUrl)
        : generateMagicLinkLoginEmail(linkUrl),
      tags: [isNewUser ? 'magic-registration' : 'magic-link-login'],
    });
    if (!emailResult.success) {
      return NextResponse.json(
        { error: 'Не успяхме да изпратим линка. Моля, опитайте отново.' },
        { status: 500 },
      );
    }

    // ---- Brevo contact sync (fire-and-forget) ----------------------------
    if (isNewUser) {
      syncNewUser({ email: normalizedEmail, firstName: sanitizedFirst, lastName: sanitizedLast }).catch(
        (err) => {
          console.warn('[register-magic] syncNewUser failed:', err);
        },
      );
    }

    // ---- Success ---------------------------------------------------------
    return NextResponse.json(SUCCESS_RESPONSE);
  } catch (error) {
    console.error('[register-magic] Unexpected error:', error);
    return NextResponse.json(
      { error: 'Възникна грешка. Моля, опитайте по-късно.' },
      { status: 500 },
    );
  }
}

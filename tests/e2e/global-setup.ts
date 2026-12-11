import { execSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { APP_URL, localSupabase } from './env';
import { PASSWORD, accounts } from './test-data';

/**
 * Runs once before the tests: rebuilds the local database from the migrations
 * and supabase/seed.sql, creates the test accounts, and visits every page and
 * API route of the app once, one at a time, so that the dev server has compiled
 * them before the parallel tests start.
 *
 * Set E2E_SKIP_DB_RESET=1 to keep the current local database, for example
 * while writing a test. The accounts are then created only if missing.
 */
export default async function globalSetup() {
  const supabase = localSupabase();

  if (!process.env.E2E_SKIP_DB_RESET) {
    execSync('pnpm exec supabase db reset', { stdio: ['ignore', 'ignore', 'inherit'] });
    rmSync(path.resolve('.next-e2e', 'dev', 'cache', 'fetch-cache'), { recursive: true, force: true });
    rmSync(path.resolve('.next-e2e', 'cache', 'fetch-cache'), { recursive: true, force: true });
  }

  const admin = createClient(supabase.url, supabase.secretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  await waitUntilReady(admin);

  for (const account of accounts) {
    const { error } = await admin.auth.admin.createUser({
      email: account.email,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: account.fullName },
    });
    if (error && error.code !== 'email_exists') {
      throw new Error(`Could not create test account ${account.email}: ${error.message}`);
    }
  }

  const { data: users, error: listError } = await admin.auth.admin.listUsers({ perPage: 1000 });
  if (listError) throw listError;

  // The profile row is created by a database trigger; add what it does not set.
  for (const account of accounts) {
    if (!account.phone && !account.staffRole) continue;

    const user = users.users.find((u) => u.email === account.email);
    if (!user) throw new Error(`Test account ${account.email} was not created.`);

    const { error } = await admin
      .from('user_profiles')
      .update({
        ...(account.phone ? { phone: account.phone } : {}),
        ...(account.staffRole ? { user_type: 'staff', staff_role: account.staffRole } : {}),
      })
      .eq('id', user.id);
    if (error) throw new Error(`Could not update the profile of ${account.email}: ${error.message}`);
  }

  await warmUpRoutes();
}

/**
 * The app runs in dev mode and compiles a route the first time it is asked for it.
 * With a cold build folder (.next-e2e) four workers then compile many routes at the
 * same time, and on Windows the dev server sometimes fails to replace its manifest
 * files while another request reads them ("EPERM: operation not permitted, rename").
 * After that a page can answer 404 or 500 for the rest of the run. Visiting the routes
 * once, one request at a time, compiles them before any test runs.
 *
 * Only GET requests, no cookies, and every response is read to the end before the next
 * request starts. Nothing here may change data or use up a quota, so:
 *
 * - PAGES: all of them are visited. A page is rendered without cookies and does no write;
 *   the pages that call the rate-limited API do it from the browser, which is not run here.
 * - API routes: only the explicit list below.
 *
 * HOW TO MAINTAIN THE API LIST. Add a route only if one of these holds, and say which:
 *  (a) it does not export GET, so the request is answered 405 before any of its code runs
 *      (the compile still happens: it is per file, not per method);
 *  (b) it exports GET, the handler first rejects a visitor without a session (or only reads
 *      public data), and it neither calls checkRateLimit/checkRateLimitStrict nor an outside
 *      service (Speedy, Brevo) nor writes.
 * Never add a route that rate-limits (e.g. /api/address, /api/order/track, /api/promo/validate,
 * /api/subscription) or the cron, webhook and auth-callback routes: a request here would use
 * up the per-IP quota that tests rely on. Such a route is compiled by the first test that
 * needs it. `[x]` stands for any dynamic segment.
 */
const WARM_UP_API_ROUTES = [
  // (a) no GET export
  '/api/order',
  '/api/order/[x]/confirm-delivery',
  '/api/editions/[x]/reservation',
  '/api/admin/order/[x]/items',
  '/api/admin/order/bulk-status',
  '/api/admin/speedy/shipment',
  '/api/admin/speedy/shipment/bulk',
  '/api/admin/editions/[x]/active',
  '/api/admin/inventory/upload',
  '/api/admin/inventory/categories/[x]/properties',
  // (b) GET: public data, or session checked first
  '/api/catalog',
  '/api/delivery/current',
  '/api/delivery/upcoming',
  '/api/editions/active',
  '/api/editions/[x]',
  '/api/auth/profile',
  '/api/admin/editions',
  '/api/admin/editions/[x]',
  '/api/admin/inventory/categories',
  '/api/admin/inventory/products',
  '/api/admin/inventory/products/[x]',
  '/api/admin/inventory/variants/[x]/movements',
  '/api/admin/order/[x]/assignable',
  '/api/admin/order/[x]/status',
  '/api/admin/speedy/dispatch',
  '/api/admin/emails',
  '/api/admin/campaigns',
  '/api/admin/feedback',
];

async function warmUpRoutes() {
  const appDir = path.join(process.cwd(), 'app');
  const placeholder = '00000000-0000-0000-0000-000000000000';
  const urls: string[] = [];

  const walk = (dir: string, segments: string[]) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        // Route groups add no segment; private folders (_x) are not routes; API routes are listed above
        if (entry.name.startsWith('_') || (segments.length === 0 && entry.name === 'api')) continue;
        const group = /^\(.*\)$/.test(entry.name);
        walk(path.join(dir, entry.name), group ? segments : [...segments, entry.name]);
      } else if (entry.name === 'page.tsx') {
        urls.push('/' + segments.map((s) => (s.startsWith('[') ? placeholder : s)).join('/'));
      }
    }
  };
  walk(appDir, []);
  urls.sort();
  for (const route of WARM_UP_API_ROUTES) urls.push(route.replaceAll('[x]', placeholder));

  for (const url of urls) {
    try {
      const response = await fetch(`${APP_URL}${url}`, { redirect: 'manual', signal: AbortSignal.timeout(120_000) });
      // Read it to the end: Next may still be streaming the page when the headers arrive
      await response.arrayBuffer();
      // Redirects, 401/403/404/405 and 400 are normal here (no cookies, placeholder values)
      if (response.status >= 500 || response.status === 429) {
        console.warn(`[warm-up] ${url} answered ${response.status}`);
      }
    } catch (error) {
      // The route is then compiled by the test that needs it
      console.warn(`[warm-up] ${url} could not be fetched: ${error instanceof Error ? error.message : error}`);
    }
  }
}

/** The API needs a moment after a reset before it answers. */
async function waitUntilReady(admin: SupabaseClient) {
  const deadline = Date.now() + 60_000;
  let lastError = '';
  while (Date.now() < deadline) {
    const { error } = await admin.from('box_types').select('id').limit(1);
    if (!error) {
      const { error: authError } = await admin.auth.admin.listUsers({ page: 1, perPage: 1 });
      if (!authError) return;
      lastError = authError.message;
    } else {
      lastError = error.message;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`The local database did not become ready after the reset: ${lastError}`);
}

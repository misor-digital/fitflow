import { execSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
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
 * After that a page can answer 404 or 500 for the rest of the run. Visiting every route
 * once, one request at a time, compiles them all before any test runs.
 *
 * Only GET requests, no cookies: pages redirect to the login or refuse, API routes
 * answer 401/403/405 or an error for the placeholder values; none changes data. The
 * cron and webhook routes are left out, they are not part of any journey.
 */
async function warmUpRoutes() {
  const appDir = path.join(process.cwd(), 'app');
  const placeholder = '00000000-0000-0000-0000-000000000000';
  const urls: string[] = [];

  const walk = (dir: string, segments: string[]) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        // Route groups add no segment; private folders (_x) are not routes
        if (entry.name.startsWith('_')) continue;
        const group = /^\(.*\)$/.test(entry.name);
        walk(path.join(dir, entry.name), group ? segments : [...segments, entry.name]);
      } else if (entry.name === 'page.tsx' || entry.name === 'route.ts') {
        const url = '/' + segments.map((s) => (s.startsWith('[') ? placeholder : s)).join('/');
        if (entry.name === 'route.ts' && /^\/(api\/(cron|webhooks)|auth)(\/|$)/.test(url)) continue;
        urls.push(url);
      }
    }
  };
  walk(appDir, []);

  for (const url of urls.sort()) {
    try {
      await fetch(`${APP_URL}${url}`, { redirect: 'manual', signal: AbortSignal.timeout(120_000) });
    } catch {
      // A route that cannot be warmed is simply compiled by the test that needs it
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

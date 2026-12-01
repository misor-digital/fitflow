import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { localSupabase } from './env';
import { PASSWORD, accounts } from './test-data';

/**
 * Runs once before the tests: rebuilds the local database from the migrations
 * and supabase/seed.sql, then creates the test accounts.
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

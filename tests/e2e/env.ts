import { execSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { applySlotEnvironment, localSupabaseStatus } from '../../scripts/worktree-slot.cjs';

/**
 * Environment for the app when it runs under the end-to-end tests.
 *
 * Next.js always loads `.env`, which may hold the keys of a database with
 * real customers and of the real email and delivery accounts. A variable that
 * is already set in the process environment wins over `.env`. So every
 * variable that lets the app reach an outside service is set here: the
 * Supabase ones point at the local stack, the rest get a placeholder.
 *
 * The placeholder must not be an empty string. On Windows an empty variable
 * does not reach the child process, and the real value from `.env` would be
 * loaded instead.
 *
 * Placeholders alone would still let the app call those services and be
 * turned away. block-outbound.mjs is loaded into the app's process as well:
 * it checks these values at startup and makes every connection to a host
 * other than this machine fail.
 *
 * When the app starts reading a new variable that reaches an outside service,
 * add it to `blockedServices` below.
 *
 * Each worktree has a slot (scripts/worktree-slot.cjs): its own Supabase stack
 * and its own test port, so worktrees can run the tests at the same time.
 * Slot 0, the main checkout, keeps the original stack and port 3100. A linked
 * worktree without a slot is refused here, before anything is reset.
 */

// Also points every `pnpm exec supabase ...` call below, in global-setup.ts and
// in the workers at this slot's stack, through environment variables.
const slot = applySlotEnvironment();

export const APP_PORT = slot.testPort;
export const APP_URL = `http://localhost:${APP_PORT}`;

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

/** Must match PLACEHOLDER in block-outbound.mjs. */
const PLACEHOLDER = 'e2e-disabled';

interface LocalSupabase {
  url: string;
  publishableKey: string;
  secretKey: string;
  /** Mailpit catches the emails the local auth service would send. */
  mailpitUrl: string;
}

function readLocalSupabase(): LocalSupabase {
  if (slot.slot > 0) return localSupabaseStatus(slot);
  let raw: string;
  try {
    raw = execSync('pnpm exec supabase status -o json', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    throw new Error(
      'The local Supabase stack is not running. Start it with `pnpm db:start` and run the tests again.',
    );
  }

  const status = JSON.parse(raw.slice(raw.indexOf('{'))) as Record<string, string>;
  const local = {
    url: status.API_URL,
    publishableKey: status.PUBLISHABLE_KEY,
    secretKey: status.SECRET_KEY,
    mailpitUrl: status.MAILPIT_URL ?? status.INBUCKET_URL,
  };

  if (!local.url || !local.publishableKey || !local.secretKey || !local.mailpitUrl) {
    throw new Error('Could not read the local Supabase URL and keys from `supabase status`.');
  }
  if (!LOCAL_HOSTS.has(new URL(local.url).hostname)) {
    throw new Error(`Refusing to run: Supabase URL ${local.url} is not a local address.`);
  }
  return local;
}

/** Local Supabase details, read once and shared with the worker processes. */
export function localSupabase(): LocalSupabase {
  if (slot.slot > 0 && process.env.E2E_SUPABASE_URL) {
    const matches = (value: string | undefined, expected: string) => {
      try { return new URL(value ?? '').origin === expected; } catch { return false; }
    };
    if (!matches(process.env.E2E_SUPABASE_URL, slot.urls.api) ||
        !matches(process.env.E2E_MAILPIT_URL, slot.urls.mailpit) ||
        !process.env.E2E_SUPABASE_PUBLISHABLE_KEY || !process.env.E2E_SUPABASE_SECRET_KEY) {
      delete process.env.E2E_SUPABASE_URL;
    }
  }
  if (!process.env.E2E_SUPABASE_URL) {
    const local = readLocalSupabase();
    process.env.E2E_SUPABASE_URL = local.url;
    process.env.E2E_SUPABASE_PUBLISHABLE_KEY = local.publishableKey;
    process.env.E2E_SUPABASE_SECRET_KEY = local.secretKey;
    process.env.E2E_MAILPIT_URL = local.mailpitUrl;
  }
  return {
    url: process.env.E2E_SUPABASE_URL!,
    publishableKey: process.env.E2E_SUPABASE_PUBLISHABLE_KEY!,
    secretKey: process.env.E2E_SUPABASE_SECRET_KEY!,
    mailpitUrl: process.env.E2E_MAILPIT_URL!,
  };
}

/** Variables that would let the app reach a real outside service. */
const blockedServices = [
  // Brevo (email and contact lists)
  'BREVO_API_KEY',
  'BREVO_SENDER_EMAIL',
  'BREVO_SENDER_NAME',
  'BREVO_CUSTOMERS_LIST_ID',
  'BREVO_NEWSLETTER_LIST_ID',
  'BREVO_PREORDER_LIST_ID',
  'BREVO_PREORDERS_LIST_ID',
  'BREVO_SUBSCRIBERS_LIST_ID',
  'BREVO_TEMPLATE_PREORDER_CONVERSION',
  'BREVO_CRON_SUCCESS_TEMPLATE_ID',
  'BREVO_CRON_ERRORS_TEMPLATE_ID',
  'BREVO_CRON_FAILURE_TEMPLATE_ID',
  // Speedy (waybills, courier requests, tracking)
  'SPEEDY_USERNAME',
  'SPEEDY_PASSWORD',
  'SPEEDY_CLIENT_ID',
  'SPEEDY_DROPOFF_OFFICE_ID',
  // Meta and Google (analytics)
  'META_CAPI_ACCESS_TOKEN',
  'META_PIXEL_ID',
  'NEXT_PUBLIC_META_PIXEL_ID',
  'NEXT_PUBLIC_GA_ID',
  'NEXT_PUBLIC_GOOGLE_ADS_ID',
];

export function appEnv(): Record<string, string> {
  const supabase = localSupabase();

  const env: Record<string, string> = {
    NEXT_DIST_DIR: '.next-e2e',
    // See the comment on `images.unoptimized` in next.config.ts.
    E2E_UNOPTIMIZED_IMAGES: '1',
    NEXT_PUBLIC_SUPABASE_URL: supabase.url,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY: supabase.publishableKey,
    SUPABASE_SECRET_KEY: supabase.secretKey,
    NEXT_PUBLIC_SITE_URL: APP_URL,
    NEXT_PUBLIC_APP_URL: APP_URL,
    ADMIN_EMAIL: 'admin@fitflow.test',
    CRON_SECRET: 'e2e-cron-secret',
    DELIVERY_CONFIRM_SECRET: 'e2e-delivery-confirm-secret',
    BREVO_WEBHOOK_SECRET: 'e2e-brevo-webhook-secret',
  };
  for (const name of blockedServices) {
    env[name] = PLACEHOLDER;
  }

  const preload = pathToFileURL(path.resolve(__dirname, 'block-outbound.mjs')).href;
  env.NODE_OPTIONS = [process.env.NODE_OPTIONS, `--import ${preload}`].filter(Boolean).join(' ');

  return env;
}

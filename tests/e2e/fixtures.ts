import { createHash } from 'node:crypto';
import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import {
  CONSENT_STORAGE_KEY,
  CONSENT_VERSION,
  DEFAULT_PREFERENCES,
  type ConsentRecord,
} from '../../lib/consent/types';

/**
 * Every test runs behind a network guard.
 *
 * The app under test runs against the local Supabase stack, with the email,
 * delivery and analytics credentials replaced and outgoing connections
 * blocked (see env.ts). The guard is the matching protection in the browser:
 * a page may only talk to the app itself and to the local Supabase stack.
 * Requests to any other host, such as analytics, pixels or a hosted Supabase
 * project, are aborted.
 *
 * Every page also starts as a visitor who has already chosen "only necessary
 * cookies". Otherwise the cookie banner covers buttons at the bottom of the
 * page, and analytics stay off either way.
 *
 * Import `test` and `expect` from this file, never from '@playwright/test',
 * so that no test can run without the guard. For a second visitor in the same
 * test, use the `secondPage` fixture; a context made with
 * `browser.newContext()` would not be guarded.
 */
async function guard(context: BrowserContext, baseURL: string) {
  const allowedHosts = new Set([
    new URL(baseURL).host,
    new URL(process.env.E2E_SUPABASE_URL!).host,
  ]);

  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const isHttp = url.protocol === 'http:' || url.protocol === 'https:';

    if (isHttp && !allowedHosts.has(url.host)) {
      return route.abort();
    }
    return route.continue();
  });

  const consent: ConsentRecord = {
    preferences: DEFAULT_PREFERENCES,
    timestamp: new Date().toISOString(),
    version: CONSENT_VERSION,
  };
  await context.addInitScript(
    ([key, value]) => {
      if (!window.localStorage.getItem(key)) window.localStorage.setItem(key, value);
    },
    [CONSENT_STORAGE_KEY, JSON.stringify(consent)] as const,
  );
}

export const test = base.extend<{ networkGuard: void; secondPage: Page }>({
  serviceWorkers: 'block',

  extraHTTPHeaders: async ({ baseURL }, provide, testInfo) => {
    const visitor = createHash('sha256').update(`${baseURL}:${testInfo.testId}`).digest('hex').slice(0, 24);
    await provide({ 'x-forwarded-for': `2001:db8:${visitor.match(/.{4}/g)!.join(':')}` });
  },
  networkGuard: [
    async ({ context, baseURL }, provide) => {
      await guard(context, baseURL!);
      await provide();
    },
    { auto: true },
  ],

  /** A page in a separate, guarded browser session: a second visitor with their own login. */
  secondPage: async ({ browser, baseURL, extraHTTPHeaders }, provide) => {
    const context = await browser.newContext({ baseURL, extraHTTPHeaders, serviceWorkers: 'block' });
    await guard(context, baseURL!);
    await provide(await context.newPage());
    await context.close();
  },
});

export { expect };

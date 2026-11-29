import { test as base, expect } from '@playwright/test';

/**
 * Every test runs behind a read-only network guard.
 *
 * The app under test may be connected to a database with real customer data,
 * and some pages send analytics events as soon as they open. Until a separate
 * test database exists, the browser may only read from the app itself:
 * - any request that is not GET or HEAD is aborted
 * - any request to another host (analytics, pixels, Supabase) is aborted
 *
 * Import `test` and `expect` from this file, never from '@playwright/test',
 * so that no test can run without the guard.
 */
export const test = base.extend<{ readOnlyNetwork: void }>({
  readOnlyNetwork: [
    async ({ context, baseURL }, use) => {
      const appHost = new URL(baseURL!).host;

      await context.route('**/*', (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const isHttp = url.protocol === 'http:' || url.protocol === 'https:';
        const isRead = request.method() === 'GET' || request.method() === 'HEAD';

        if (isHttp && (!isRead || url.host !== appHost)) {
          return route.abort();
        }
        return route.continue();
      });

      await use();
    },
    { auto: true },
  ],
});

export { expect };

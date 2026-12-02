import { defineConfig, devices } from '@playwright/test';
import { APP_PORT, APP_URL, appEnv } from './tests/e2e/env';

/**
 * The tests always start their own copy of the app, on its own port and with
 * its own build folder, connected to the local Supabase stack. They never
 * attach to a dev server that is already running, because that one may be
 * connected to a database with real customer data.
 */
export default defineConfig({
  testDir: './tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: true,
  // One dev server compiles pages for every worker, so more workers make each test slower.
  workers: 4,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // The app runs in dev mode, so the first visit to each page includes compiling it.
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: APP_URL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      // Runs on its own, after everything else (see below)
      testIgnore: /edition-discovery\.spec\.ts/,
    },
    {
      // Whether the navigation shows one special box or a list depends on how many editions
      // are active in the whole database, and other tests create active editions while they
      // run in parallel. So this file starts only when the main project is done, and it
      // switches every other edition off while it runs.
      name: 'edition-discovery',
      use: { ...devices['Desktop Chrome'] },
      testMatch: /edition-discovery\.spec\.ts/,
      dependencies: ['chromium'],
    },
  ],
  webServer: {
    command: `pnpm exec next dev --port ${APP_PORT}`,
    url: APP_URL,
    env: appEnv(),
    reuseExistingServer: false,
    timeout: 120_000,
  },
});

import { defineConfig, devices } from '@playwright/test';
import { APP_URL, appEnv } from './tests/e2e/env';

/**
 * The tests always start their own copy of the app, on its own port and with
 * its own build folder, connected to the local Supabase stack. They never
 * attach to a dev server that is already running, because that one may be
 * connected to a database with real customer data.
 */
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: APP_URL,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: {
    command: 'pnpm exec tsx tests/e2e/start-server.ts',
    url: APP_URL,
    env: appEnv(),
    reuseExistingServer: false,
    timeout: 300_000,
  },
});

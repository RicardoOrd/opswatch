import { defineConfig, devices } from '@playwright/test';
import { APP_URL, NG_SERVE_URL, PROXY_URL } from './support/env';
import { runsNgServe, webServers } from './support/servers';

const NG_SERVE_SPECS = /ng-serve\.spec\.ts$/;

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // A test that fails sometimes is fixed, not retried
  retries: 0,
  workers: process.env.CI ? 2 : undefined,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  globalSetup: './support/global-setup.ts',
  use: {
    trace: 'retain-on-failure',
  },
  projects: [
    {
      // The application over http, as `java -jar` serves it
      name: 'chromium',
      testIgnore: NG_SERVE_SPECS,
      use: { ...devices['Desktop Chrome'], baseURL: APP_URL, viewport: { width: 1440, height: 900 } },
    },
    {
      // WebKit through the HTTPS proxy: it drops Secure cookies over http. ignoreHTTPSErrors only here
      name: 'webkit-iphone',
      testIgnore: NG_SERVE_SPECS,
      use: { ...devices['iPhone 15'], baseURL: PROXY_URL, ignoreHTTPSErrors: true },
    },
    {
      // `ng serve` at :4200 with its proxy: refresh and logout from the origin 4200 (CSRF, TrustedOrigins)
      name: 'chromium-ng-serve',
      testMatch: NG_SERVE_SPECS,
      use: { ...devices['Desktop Chrome'], baseURL: NG_SERVE_URL },
    },
  ],
  webServer: webServers({ ngServe: runsNgServe }),
});

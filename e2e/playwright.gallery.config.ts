import { defineConfig, devices } from '@playwright/test';
import { APP_URL, PROXY_URL } from './support/env';
import { webServers } from './support/servers';

// The gallery of captures for the visual review (`npm run gallery`, outside the CI): login, register, the pages of the
// emails and the shell, light and dark, on the desktop and on an iPhone 15. They go to e2e/gallery/, which git ignores.
export default defineConfig({
  testDir: './capture',
  fullyParallel: true,
  retries: 0,
  workers: 2,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  outputDir: './test-results/gallery',
  globalSetup: './support/global-setup.ts',
  use: { strictDiagnostics: false },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], baseURL: APP_URL, viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'iphone',
      use: { ...devices['iPhone 15'], baseURL: PROXY_URL, ignoreHTTPSErrors: true },
    },
  ],
  webServer: webServers({ ngServe: false }),
});

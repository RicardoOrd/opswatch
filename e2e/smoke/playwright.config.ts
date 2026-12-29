import { defineConfig, devices } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BROWSER_CHANNEL, IGNORE_TLS, RESOLVE_IP, SMOKE_HOST, SMOKE_URL, STAGING_KEY } from './env';

// `npm run smoke`: what must hold on a deployed environment, through its public URL, with reads only. Apart from
// ../playwright.config.ts: it starts no servers and uses no Mailpit. The browser is the Google Chrome of the runner, or
// Playwright's Chromium with SMOKE_BROWSER=chromium (the arm64 runners have no Chrome).
// Nothing is recorded (no trace, screenshot, video or HTML report): the repository is public, and a trace would carry
// the password and the staging key.
export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  forbidOnly: true,
  // One retry, unlike the E2E suite (which never retries): this smoke goes over the internet and a failure rolls production
  // back, so a network cut of a second must not take down a good version. A real failure fails twice
  retries: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  outputDir: join(tmpdir(), `opswatch-smoke-${process.pid}`),
  use: {
    ...devices['Desktop Chrome'],
    channel: BROWSER_CHANNEL,
    baseURL: SMOKE_URL,
    ignoreHTTPSErrors: IGNORE_TLS,
    extraHTTPHeaders: STAGING_KEY === undefined ? {} : { 'X-Staging-Key': STAGING_KEY },
    launchOptions: {
      args: RESOLVE_IP === undefined ? [] : [`--host-resolver-rules=MAP ${SMOKE_HOST} ${RESOLVE_IP}`],
    },
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
});

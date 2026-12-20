import type { PlaywrightTestConfig } from '@playwright/test';
import { APP_URL, HTTPS_PORT, NG_SERVE_URL, PROXY_URL, TARGET_PORT, TARGET_URL } from './env';

type WebServer = Extract<NonNullable<PlaywrightTestConfig['webServer']>, readonly unknown[]>[number];

/**
 * The application is not started by Playwright: it is the jar, started with e2e/scripts/start-app.sh (the job `e2e` of
 * the CI does it, and the README of the strategy explains it for a local run). What Playwright does start is the HTTPS
 * proxy of WebKit, the test target of the monitors and, when the run includes the project `chromium-ng-serve`,
 * `ng serve`.
 */
export function webServers(options: { ngServe: boolean }): WebServer[] {
  const servers: WebServer[] = [
    {
      command: 'node scripts/https-proxy.mjs',
      url: `${PROXY_URL}/__proxy_health`,
      ignoreHTTPSErrors: true,
      reuseExistingServer: !process.env.CI,
      env: { E2E_APP_URL: APP_URL, E2E_HTTPS_PORT: String(HTTPS_PORT) },
      timeout: 30_000,
    },
    {
      // What the engine of the application watches: /ok, /slow and /fail on 127.0.0.1
      command: 'node scripts/target-server.mjs',
      url: `${TARGET_URL}/__health`,
      reuseExistingServer: !process.env.CI,
      env: { E2E_TARGET_PORT: String(TARGET_PORT) },
      timeout: 30_000,
    },
  ];
  if (options.ngServe) {
    servers.push({
      command: `npx ng serve --port ${new URL(NG_SERVE_URL).port} --proxy-config ../e2e/support/ng-serve-proxy.conf.cjs`,
      cwd: '../frontend',
      url: NG_SERVE_URL,
      reuseExistingServer: !process.env.CI,
      env: { E2E_APP_URL: APP_URL, NG_CLI_ANALYTICS: 'false' },
      timeout: 240_000,
    });
  }
  return servers;
}

/** `ng serve` is only needed when the run includes its project (the other two never touch the port 4200). */
export const runsNgServe =
  process.env.E2E_NG_SERVE === '1' || process.argv.some((argument) => argument.includes('ng-serve'));

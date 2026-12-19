import { APP_URL, MAILPIT_URL } from './env';

/** Fails fast, with what to do, when the application or Mailpit are not there. */
export default async function globalSetup(): Promise<void> {
  const checks: Array<[string, string, string]> = [
    [
      `the application at ${APP_URL}`,
      `${APP_URL}/`,
      'start it with `bash e2e/scripts/start-app.sh` (see docs/testing/testing-strategy.md)',
    ],
    [
      `Mailpit at ${MAILPIT_URL}`,
      `${MAILPIT_URL}/api/v1/info`,
      'start it with `docker compose --profile mail up -d mailpit`',
    ],
  ];
  for (const [what, url, hint] of checks) {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
    } catch (error) {
      throw new Error(`Cannot reach ${what} (${(error as Error).message}): ${hint}`);
    }
  }
}

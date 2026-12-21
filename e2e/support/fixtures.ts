import AxeBuilder from '@axe-core/playwright';
import { APIRequestContext, BrowserContext, ConsoleMessage, Page, expect, test as base } from '@playwright/test';
import { newApi } from './api';

/**
 * CSP violations and console errors seen by every page of the context. `securitypolicyviolation` is reported by an
 * init script, so it also covers pages the test opens and every navigation.
 *
 * WebKit trap: `page.screenshot()` injects a stylesheet that the CSP blocks, a violation that is not the
 * application's. Tests do not take screenshots, so the check at the end of each test is exact; the gallery (which
 * does) turns the final check off and calls `assertClean()` before every capture.
 */
export class Diagnostics {
  readonly cspViolations: string[] = [];
  readonly consoleErrors: string[] = [];

  /** Throws if any page violated the CSP or logged an error since the start (or since the last `reset`). */
  assertClean(): void {
    expect(this.cspViolations, 'CSP violations').toEqual([]);
    expect(this.consoleErrors, 'console and page errors').toEqual([]);
  }

  reset(): void {
    this.cspViolations.length = 0;
    this.consoleErrors.length = 0;
  }

  recordConsole(message: ConsoleMessage): void {
    if (message.type() !== 'error') {
      return;
    }
    const { url } = message.location();
    // "Failed to load resource: ... 401" of an API call is not a script error: the sessions restore with a refresh that
    // answers 401 when there is no cookie, and the failure tests provoke 401, 403 and 429 on purpose. What the user
    // sees about them is asserted by each test. Everything else that is logged as an error does count.
    if (/Failed to load resource/.test(message.text()) && url.includes('/api/')) {
      return;
    }
    this.consoleErrors.push(`${message.text()} (${url})`);
  }
}

interface Fixtures {
  diagnostics: Diagnostics;
  /** Final check of the diagnostics at the end of each test; the gallery sets it to false. */
  strictDiagnostics: boolean;
  /** The application's own http port, for setup, whatever the project's base URL. */
  api: APIRequestContext;
}

/**
 * Starts watching a context: every page it opens reports its CSP violations and console errors to the returned
 * diagnostics. The `diagnostics` fixture does it for the test's own context; a test that opens another one (a visitor
 * without a session) calls it for that one.
 */
export async function watchContext(context: BrowserContext): Promise<Diagnostics> {
  const diagnostics = new Diagnostics();
  await context.exposeBinding('__owReportCsp', (_source, violation: string) => {
    diagnostics.cspViolations.push(violation);
  });
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      const report = (window as unknown as { __owReportCsp(violation: string): void }).__owReportCsp;
      report(`${event.violatedDirective} blocked ${event.blockedURI} (${event.sourceFile}:${event.lineNumber})`);
    });
  });
  const watch = (page: Page) => {
    page.on('console', (message) => diagnostics.recordConsole(message));
    page.on('pageerror', (error) => diagnostics.consoleErrors.push(`uncaught: ${error.message}`));
  };
  context.pages().forEach(watch);
  context.on('page', watch);
  return diagnostics;
}

export const test = base.extend<Fixtures>({
  strictDiagnostics: [true, { option: true }],
  diagnostics: [
    async ({ context, strictDiagnostics }, use) => {
      const diagnostics = await watchContext(context);
      await use(diagnostics);
      if (strictDiagnostics) {
        diagnostics.assertClean();
      }
    },
    { auto: true },
  ],
  api: async ({}, use) => {
    const api = await newApi();
    await use(api);
    await api.dispose();
  },
});

export { expect };

/**
 * axe, with the `serious` and `critical` impacts as failures; the lesser ones are left to the design review.
 *
 * axe reads the colours as they are painted: a page, a notice or a theme still fading in gives a false contrast
 * failure (1.06 on a heading at the start of the page transition, in WebKit on the CI). So it waits for the requests
 * that may still add content and for every finite animation; the infinite ones (the pulse of `Down`, the shimmer of
 * the skeletons) never end and are left out.
 */
export async function expectNoSeriousViolations(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map(
      (violation) =>
        `${violation.id} (${violation.impact}): ${violation.help}\n` +
        violation.nodes.map((node) => `    ${node.target.join(' ')}: ${node.failureSummary ?? ''}`).join('\n'),
    );
  expect(serious, 'axe violations (serious, critical)').toEqual([]);
}

/** The tests of the pages of OW-052 (account, session, shell), written against the contract of accessible names of the plan. */
export const flow = test;

/** The h1 of the page, by its exact name. */
export function heading(page: Page, name: string) {
  return page.getByRole('heading', { level: 1, name, exact: true });
}

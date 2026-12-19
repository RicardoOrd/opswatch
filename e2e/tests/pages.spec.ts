import { createWorkspace } from '../support/api';
import { expect, expectNoSeriousViolations, flow, heading, test } from '../support/fixtures';
import { expectSignedIn, signIn } from '../support/ui';

// Every page, with the CSP fixture watching: any CSP violation or console error fails the test at its end.
const publicPages: Array<{ path: string; h1: string }> = [
  { path: '/login', h1: 'Sign in' },
  { path: '/register', h1: 'Create your account' },
  { path: '/forgot-password', h1: 'Reset your password' },
  { path: '/verify-email#token=not-a-real-token', h1: 'This link is not valid' },
  { path: '/reset-password#token=not-a-real-token', h1: 'Choose a new password' },
];

test.describe('public pages', () => {
  for (const { path, h1 } of publicPages) {
    flow(`${path} loads with no CSP violations or console errors`, async ({ page }) => {
      await page.goto(path);
      await expect(heading(page, h1)).toBeVisible();
    });
  }

  for (const colorScheme of ['light', 'dark'] as const) {
    for (const { path, h1 } of publicPages.slice(0, 2)) {
      flow(`${path} has no serious axe violations (${colorScheme})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await page.goto(path);
        await expect(heading(page, h1)).toBeVisible();
        await expectNoSeriousViolations(page);
      });
    }
  }
});

test.describe('shell', () => {
  for (const colorScheme of ['light', 'dark'] as const) {
    flow(`has no CSP violations and no serious axe violations (${colorScheme})`, async ({ api, page }) => {
      const { account } = await createWorkspace(api, { label: 'axe' });
      await page.emulateMedia({ colorScheme });
      await signIn(page, account);
      await expectSignedIn(page);
      await expectNoSeriousViolations(page);
    });
  }
});

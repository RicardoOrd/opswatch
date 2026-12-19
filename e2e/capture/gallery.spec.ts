import type { Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createOrganization,
  createUnverifiedAccount,
  createVerifiedAccount,
  createWorkspace,
  login,
  newAccount,
} from '../support/api';
import { Diagnostics, expect, heading, test } from '../support/fixtures';
import { RESET_SUBJECT, VERIFY_SUBJECT, tokenOf, waitForEmail } from '../support/mailpit';
import { expectSignedIn, signIn } from '../support/ui';

// Captures for the visual review (npm run gallery). Not part of the CI. They go to e2e/gallery/<project>/<page>-<theme>.png.
//
// WebKit trap: page.screenshot() injects a stylesheet that the CSP blocks, a violation that is not the application's.
// The gallery turns the check of the end of the test off (strictDiagnostics) and asserts that nothing was wrong right
// before each capture, which is the only moment it can tell.
const themes = ['light', 'dark'] as const;

async function capture(page: Page, diagnostics: Diagnostics, project: string, name: string, theme: string) {
  // Loaded for good: a navigation that cancels a load in progress makes WebKit log the module script as failed
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  diagnostics.assertClean();
  const directory = resolve('gallery', project);
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: resolve(directory, `${name}-${theme}.png`), fullPage: true });
  // The violation that the capture itself causes in WebKit is reported through a binding: one round trip to the page
  // makes sure it has arrived, and it is dropped, so the next capture only sees what the page did
  await page.evaluate(() => 0);
  diagnostics.reset();
}

for (const theme of themes) {
  test.describe(`gallery, ${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    });

    test('login', async ({ page, diagnostics }, testInfo) => {
      await page.goto('/login');
      await expect(heading(page, 'Sign in')).toBeVisible();
      await capture(page, diagnostics, testInfo.project.name, 'login', theme);
    });

    test('register and check your email', async ({ page, diagnostics }, testInfo) => {
      const account = newAccount('gallery');
      await page.goto('/register');
      await expect(heading(page, 'Create your account')).toBeVisible();
      await capture(page, diagnostics, testInfo.project.name, 'register', theme);

      await page.getByLabel('Name', { exact: true }).fill(account.displayName);
      await page.getByLabel('Email', { exact: true }).fill(account.email);
      await page.getByLabel('Password', { exact: true }).fill(account.password);
      await page.getByRole('button', { name: 'Create account', exact: true }).click();
      await expect(heading(page, 'Check your email')).toBeVisible();
      await capture(page, diagnostics, testInfo.project.name, 'register-check-email', theme);
    });

    test('verify email', async ({ api, page, diagnostics }, testInfo) => {
      const account = await createUnverifiedAccount(api, 'gallery-verify');
      const token = tokenOf(await waitForEmail(account.email, VERIFY_SUBJECT));
      await page.goto(`/verify-email#token=${token}`);
      await expect(heading(page, 'Email verified')).toBeVisible();
      await capture(page, diagnostics, testInfo.project.name, 'verify-email', theme);

      // Another token in the same page is only a change of fragment: it is loaded again from another one
      await page.goto('/login');
      await expect(heading(page, 'Sign in')).toBeVisible();
      await page.waitForLoadState('networkidle');
      await page.goto('/verify-email#token=not-a-real-token');
      await expect(heading(page, 'This link is not valid')).toBeVisible();
      await capture(page, diagnostics, testInfo.project.name, 'verify-email-invalid', theme);
    });

    test('reset password', async ({ api, page, diagnostics }, testInfo) => {
      const account = await createVerifiedAccount(api, 'gallery-reset');
      await page.goto('/forgot-password');
      await expect(heading(page, 'Reset your password')).toBeVisible();
      await capture(page, diagnostics, testInfo.project.name, 'forgot-password', theme);
      await page.getByLabel('Email', { exact: true }).fill(account.email);
      await page.getByRole('button', { name: 'Send reset link', exact: true }).click();
      await expect(heading(page, 'Check your email')).toBeVisible();
      await capture(page, diagnostics, testInfo.project.name, 'forgot-password-check-email', theme);

      const token = tokenOf(await waitForEmail(account.email, RESET_SUBJECT));
      await page.goto(`/reset-password#token=${token}`);
      await expect(heading(page, 'Choose a new password')).toBeVisible();
      await capture(page, diagnostics, testInfo.project.name, 'reset-password', theme);
      await page.getByLabel('New password', { exact: true }).fill(newAccount().password);
      await page.getByRole('button', { name: 'Set new password', exact: true }).click();
      await expect(heading(page, 'Password updated')).toBeVisible();
      await capture(page, diagnostics, testInfo.project.name, 'reset-password-done', theme);
    });

    test('shell with data', async ({ api, page, diagnostics }, testInfo) => {
      const { account } = await createWorkspace(api, { label: 'gallery-shell' });
      await signIn(page, account);
      await expectSignedIn(page);
      await capture(page, diagnostics, testInfo.project.name, 'shell', theme);
    });

    test('shell without organizations', async ({ api, page, diagnostics }, testInfo) => {
      const account = await createVerifiedAccount(api, 'gallery-noorg');
      await signIn(page, account);
      await expect(heading(page, 'No organizations yet')).toBeVisible();
      await capture(page, diagnostics, testInfo.project.name, 'shell-no-organizations', theme);
    });

    test('shell without projects', async ({ api, page, diagnostics }, testInfo) => {
      const account = await createVerifiedAccount(api, 'gallery-noproject');
      await createOrganization(api, await login(api, account), 'Acme Corp');
      await signIn(page, account);
      await expect(heading(page, 'No projects yet')).toBeVisible();
      await capture(page, diagnostics, testInfo.project.name, 'shell-no-projects', theme);
    });
  });
}

import type { Page } from '@playwright/test';
import { createVerifiedAccount, createWorkspace, loginWithRefresh, newAccount, refreshWith, uniqueName } from '../support/api';
import { expect, flow, heading } from '../support/fixtures';
import { expectSignedIn, fillLogin, membersPath, memberRow, openAccountMenu, signIn, toast } from '../support/ui';

// The page of the account of OW-055 against the real application: the profile and the password. Changing the password
// ends every session of the account, which the API is asked about directly: the refresh token that was valid before
// must answer 401 after.

/** Opens `/account` from the account menu of the shell, as a person does. */
async function openAccountPage(page: Page): Promise<void> {
  await openAccountMenu(page);
  await page.getByRole('menuitem', { name: 'Account settings', exact: true }).click();
  await expect(heading(page, 'Account')).toBeVisible();
}

flow.describe('account page', () => {
  flow('changes the display name and the menu of the shell shows it without a reload', async ({ api, page }) => {
    const { account, organization } = await createWorkspace(api, { label: 'profile', displayName: uniqueName('Pat') });
    const renamed = uniqueName('Renamed');

    await signIn(page, account);
    await expectSignedIn(page);
    await expect(page.getByRole('banner').getByRole('button', { name: `${account.displayName}, account menu`, exact: true })).toBeVisible();
    await openAccountPage(page);

    // The email is shown and cannot be edited; the name starts as the account's
    await expect(page.getByRole('heading', { level: 2, name: 'Profile', exact: true })).toBeVisible();
    await expect(page.getByText(account.email, { exact: true })).toBeVisible();
    await expect(page.getByText(/Your email address can.t be changed\./)).toBeVisible();
    const field = page.getByLabel('Display name', { exact: true });
    await expect(field).toHaveValue(account.displayName);

    await field.fill(renamed);
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(toast(page, 'Profile saved')).toBeVisible();
    await expect(page.getByRole('banner').getByRole('button', { name: `${renamed}, account menu`, exact: true })).toBeVisible();

    // It was saved: a reload and the list of members, which the server answers, have it
    await page.reload();
    await expect(heading(page, 'Account')).toBeVisible();
    await expect(page.getByLabel('Display name', { exact: true })).toHaveValue(renamed);
    await page.goto(membersPath(organization.id));
    await expect(memberRow(page, renamed)).toContainText('(you)');
  });

  flow('changing the password signs out every session, and only the new password works', async ({ api, page, context }) => {
    flow.setTimeout(90_000);
    const account = await createVerifiedAccount(api, 'password');
    const newPassword = newAccount('password').password;

    // A session of the account that is not in the browser: the refresh works now (and rotates its token)
    const { refreshToken } = await loginWithRefresh(api, account);
    const rotated = await refreshWith(refreshToken);
    expect(rotated.status, 'the refresh before the change').toBe(200);

    await signIn(page, account);
    await expectSignedIn(page);
    const otherTab = await context.newPage();
    await otherTab.goto('/');
    await expectSignedIn(otherTab);
    await openAccountPage(page);
    await expect(page.getByRole('heading', { level: 2, name: 'Password', exact: true })).toBeVisible();
    await expect(page.getByText('Changing it signs you out everywhere, this browser included.')).toBeVisible();

    // A wrong current password is an error of its field, and nothing changes
    const current = page.getByLabel('Current password', { exact: true });
    await current.fill(`${account.password}-wrong`);
    await page.getByLabel('New password', { exact: true }).fill(newPassword);
    await page.getByRole('button', { name: 'Change password', exact: true }).click();
    await expect(page.getByText(/That isn.t your current password\./)).toBeVisible();
    await expect(current).toHaveAttribute('aria-invalid', 'true');
    await expect(heading(page, 'Account')).toBeVisible();
    expect((await api.post('/api/v1/auth/login', { data: { email: account.email, password: account.password } })).status()).toBe(200);

    // The right one ends the session and leads to the login page with the notice
    await current.fill(account.password);
    await page.getByLabel('New password', { exact: true }).fill(newPassword);
    await page.getByRole('button', { name: 'Change password', exact: true }).click();
    await expect(page).toHaveURL(/\/login\?reason=password-changed$/);
    await expect(heading(page, 'Sign in')).toBeVisible();
    await expect(
      page.getByRole('status').filter({ hasText: 'Your password was changed. Sign in with the new one.' }),
    ).toBeVisible();

    // The other tab of the browser has no session any more; the session outside the browser neither
    await otherTab.reload();
    await expect(heading(otherTab, 'Sign in')).toBeVisible();
    expect((await refreshWith(rotated.refreshToken as string)).status, 'the refresh after the change').toBe(401);

    // The old password no longer enters, the new one does
    const old = await api.post('/api/v1/auth/login', { data: { email: account.email, password: account.password } });
    expect(old.status(), 'login with the old password').toBe(401);
    await fillLogin(page, { email: account.email, password: newPassword });
    await expectSignedIn(page);
  });
});

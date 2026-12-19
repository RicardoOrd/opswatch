import { createUnverifiedAccount, createVerifiedAccount, createWorkspace, newAccount } from '../support/api';
import { expect, flow, heading, test } from '../support/fixtures';
import { RESET_SUBJECT, VERIFY_SUBJECT, countEmails, tokenOf, waitForEmail } from '../support/mailpit';
import { expectSignedIn, fillLogin, fragmentOf, signIn, signOut } from '../support/ui';

test.describe('account pages', () => {
  flow('registers, verifies the email, signs in, keeps the session on reload and signs out', async ({
    page,
    context,
  }) => {
    const account = newAccount('journey');

    await page.goto('/register');
    await expect(heading(page, 'Create your account')).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill(account.displayName);
    await page.getByLabel('Email', { exact: true }).fill(account.email);
    await page.getByLabel('Password', { exact: true }).fill(account.password);
    await page.getByRole('button', { name: 'Create account', exact: true }).click();
    await expect(heading(page, 'Check your email')).toBeVisible();

    // The link of the email carries the token in the fragment, which never reaches the server
    const token = tokenOf(await waitForEmail(account.email, VERIFY_SUBJECT));
    await page.goto(`/verify-email#token=${token}`);
    await expect(heading(page, 'Email verified')).toBeVisible();
    expect(fragmentOf(page), 'the token is gone from the URL').toBe('');

    await page.getByRole('link', { name: 'Sign in', exact: true }).click();
    await fillLogin(page, account);
    // A new account has no organization yet
    await expect(heading(page, 'No organizations yet')).toBeVisible();
    await expectSignedIn(page);

    await page.reload();
    await expect(heading(page, 'No organizations yet')).toBeVisible();
    await expectSignedIn(page);

    await signOut(page);
    expect((await context.cookies()).find((cookie) => cookie.name === 'opswatch_refresh')).toBeUndefined();
    await page.reload();
    await expect(heading(page, 'Sign in')).toBeVisible();
    await page.goto('/');
    await expect(heading(page, 'Sign in')).toBeVisible();
  });

  flow('registering an email that already has an account shows the same page', async ({ api, page }) => {
    const existing = await createVerifiedAccount(api, 'existing');
    await page.goto('/register');
    await page.getByLabel('Name', { exact: true }).fill('Someone Else');
    await page.getByLabel('Email', { exact: true }).fill(existing.email);
    await page.getByLabel('Password', { exact: true }).fill(newAccount().password);
    await page.getByRole('button', { name: 'Create account', exact: true }).click();
    await expect(heading(page, 'Check your email')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  flow('a link that is not valid says so and leaves no fragment', async ({ page }) => {
    await page.goto('/verify-email#token=not-a-real-token');
    await expect(heading(page, 'This link is not valid')).toBeVisible();
    expect(fragmentOf(page)).toBe('');
  });

  flow('a wrong password shows an error and stays on the login page', async ({ api, page }) => {
    const account = await createVerifiedAccount(api, 'wrong');
    await page.goto('/login');
    await fillLogin(page, { email: account.email, password: `${account.password}-wrong` });
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(heading(page, 'Sign in')).toBeVisible();
  });

  flow('an account that is not verified is told so and can ask for the email again', async ({ api, page }) => {
    const account = await createUnverifiedAccount(api, 'unverified');
    const before = await countEmails(account.email, VERIFY_SUBJECT);

    await page.goto('/login');
    await fillLogin(page, account);
    await expect(page.getByRole('alert')).toBeVisible();
    await page.getByRole('button', { name: 'Resend verification email', exact: true }).click();
    const token = tokenOf(await waitForEmail(account.email, VERIFY_SUBJECT, { alreadySeen: before }));

    await page.goto(`/verify-email#token=${token}`);
    await expect(heading(page, 'Email verified')).toBeVisible();
    await page.getByRole('link', { name: 'Sign in', exact: true }).click();
    await fillLogin(page, account);
    await expectSignedIn(page);
  });

  flow('resets the password end to end, and the old one stops working', async ({ api, page }) => {
    const account = await createVerifiedAccount(api, 'reset');
    const newPassword = newAccount().password;

    await page.goto('/forgot-password');
    await expect(heading(page, 'Reset your password')).toBeVisible();
    await page.getByLabel('Email', { exact: true }).fill(account.email);
    await page.getByRole('button', { name: 'Send reset link', exact: true }).click();
    await expect(heading(page, 'Check your email')).toBeVisible();

    const token = tokenOf(await waitForEmail(account.email, RESET_SUBJECT));
    await page.goto(`/reset-password#token=${token}`);
    await expect(heading(page, 'Choose a new password')).toBeVisible();
    await page.getByLabel('New password', { exact: true }).fill(newPassword);
    await page.getByRole('button', { name: 'Set new password', exact: true }).click();
    await expect(heading(page, 'Password updated')).toBeVisible();
    expect(fragmentOf(page), 'the token is gone from the URL').toBe('');

    const oldPassword = await api.post('/api/v1/auth/login', {
      data: { email: account.email, password: account.password },
    });
    expect(oldPassword.status()).toBe(401);
    await signIn(page, { email: account.email, password: newPassword });
    await expectSignedIn(page);
  });

  flow('asking for a reset does not tell whether the email has an account', async ({ page }) => {
    await page.goto('/forgot-password');
    await page.getByLabel('Email', { exact: true }).fill(newAccount('nobody').email);
    await page.getByRole('button', { name: 'Send reset link', exact: true }).click();
    await expect(heading(page, 'Check your email')).toBeVisible();
  });
});

test.describe('returnUrl after signing in', () => {
  for (const returnUrl of ['//evil.com', 'https://evil.com/phish', '/\\evil.com', 'javascript:alert(1)']) {
    flow(`${returnUrl} ends on a page of the application`, async ({ api, page }, testInfo) => {
      // Whatever the browser tried to follow outside would go nowhere
      await page.route(/evil\.com/, (route) => route.abort());
      const { account, organization, project } = await createWorkspace(api, { label: 'redirect' });

      await signIn(page, account, returnUrl);
      await expectSignedIn(page);
      const landed = new URL(page.url());
      expect(landed.origin).toBe(new URL(testInfo.project.use.baseURL ?? '').origin);
      expect(landed.pathname).toBe(`/orgs/${organization.id}/projects/${project.id}/monitors`);
    });
  }

  flow('an internal path is followed', async ({ api, page }) => {
    const { account, organization, project } = await createWorkspace(api, { label: 'return' });
    const target = `/orgs/${organization.id}/projects/${project.id}/incidents`;
    await signIn(page, account, target);
    await expectSignedIn(page);
    await expect(page).toHaveURL(new RegExp(`${target}$`));
  });

  flow('a deep link without a session goes to the login page and remembers where it was going', async ({
    api,
    page,
  }) => {
    const { organization, project } = await createWorkspace(api, { label: 'guard' });
    const deepLink = `/orgs/${organization.id}/projects/${project.id}/monitors`;
    await page.goto(deepLink);
    await expect(heading(page, 'Sign in')).toBeVisible();
    expect(new URL(page.url()).searchParams.get('returnUrl')).toBe(deepLink);
  });
});

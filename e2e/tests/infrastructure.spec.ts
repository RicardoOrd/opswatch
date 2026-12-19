import {
  createOrganization,
  createProject,
  createUnverifiedAccount,
  createVerifiedAccount,
  login,
  newAccount,
} from '../support/api';
import { VERIFY_SUBJECT, countEmails, tokenOf, waitForEmail } from '../support/mailpit';
import { expect, test } from '../support/fixtures';

// The helpers the other tests stand on, against the real application and Mailpit. Not about the browser: one project
// is enough.
test.describe('test infrastructure', () => {
  test.skip(({ isMobile }) => isMobile, 'API and Mailpit only: the desktop project is enough');

  test('registers, reads the verification email in Mailpit, verifies and signs in', async ({ api }) => {
    const account = await createVerifiedAccount(api, 'infra');
    const accessToken = await login(api, account);
    expect(accessToken.split('.')).toHaveLength(3);
  });

  test('an account that is not verified cannot sign in, and a resend sends a new email', async ({ api }) => {
    const account = await createUnverifiedAccount(api, 'unverified');
    const denied = await api.post('/api/v1/auth/login', { data: { email: account.email, password: account.password } });
    expect(denied.status()).toBe(403);

    const before = await countEmails(account.email, VERIFY_SUBJECT);
    const resend = await api.post('/api/v1/auth/verify-email/resend', { data: { email: account.email } });
    expect(resend.status()).toBe(202);
    const email = await waitForEmail(account.email, VERIFY_SUBJECT, { alreadySeen: before });
    expect(tokenOf(email)).not.toBe('');
  });

  test('creates an organization and a project with the access token', async ({ api }) => {
    const account = await createVerifiedAccount(api, 'workspace');
    const accessToken = await login(api, account);
    const organization = await createOrganization(api, accessToken, 'Acme Corp');
    const project = await createProject(api, accessToken, organization.id, 'Website');
    expect(organization.id).toBeTruthy();
    expect(project.id).toBeTruthy();
  });

  test('the emails are unique per account', () => {
    expect(newAccount('same').email).not.toBe(newAccount('same').email);
  });

  test('the link of the verification email is the page of the interface, with the token in the fragment', async ({
    api,
  }) => {
    const account = newAccount('link');
    const response = await api.post('/api/v1/auth/register', {
      data: { displayName: account.displayName, email: account.email, password: account.password },
    });
    expect(response.status()).toBe(202);
    const email = await waitForEmail(account.email, VERIFY_SUBJECT);
    expect(email).toMatch(/\/verify-email#token=[^\s]+/);
  });
});

// What the browser projects stand on: the cookie of the session reaches the refresh endpoint from each project's
// origin (the http origin of the jar; the https one of the proxy, where WebKit keeps Secure cookies).
test.describe('session cookie in each project', () => {
  test('the refresh cookie is set and accepted by refresh from the origin of the project', async ({
    api,
    context,
    page,
  }, testInfo) => {
    const account = await createVerifiedAccount(api, 'cookie');
    const origin = new URL(testInfo.project.use.baseURL ?? '').origin;
    const headers = { Origin: origin, 'Content-Type': 'application/json' };

    const signedIn = await page.request.post('/api/v1/auth/login', {
      data: { email: account.email, password: account.password },
      headers,
    });
    expect(signedIn.status()).toBe(200);

    const cookie = (await context.cookies()).find((candidate) => candidate.name === 'opswatch_refresh');
    expect(cookie, 'the refresh cookie').toBeDefined();
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict', path: '/api/v1/auth' });

    const refreshed = await page.request.post('/api/v1/auth/refresh', { data: {}, headers });
    expect(refreshed.status()).toBe(200);
  });

  test('refresh refuses an origin that is not on the list', async ({ api, page }) => {
    const account = await createVerifiedAccount(api, 'origin');
    await page.request.post('/api/v1/auth/login', {
      data: { email: account.email, password: account.password },
      headers: { 'Content-Type': 'application/json' },
    });
    const refused = await page.request.post('/api/v1/auth/refresh', {
      data: {},
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
    });
    expect(refused.status()).toBe(403);
  });
});

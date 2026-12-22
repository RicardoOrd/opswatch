import { expect, test } from '../support/fixtures';
import { expectSignedIn, signIn, signOut } from '../support/ui';
import { SMOKE_ACCOUNT, SMOKE_HOST, SMOKE_URL, STAGING_KEY } from './env';
import { get, header } from './http';

// What must hold on a deployed environment (OW-059): the interface works for a person, the proxy sends the security
// headers and the management endpoints do not leave the server. Reads only: signing in and out creates nothing but a
// session. The `diagnostics` fixture fails any test that sees a CSP violation or a console error.

test.describe('the deployed environment', () => {
  test('loads the interface with no CSP violations and no console errors', async ({ page }) => {
    const response = await page.goto('/');
    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
  });

  test('signs in through the interface, reads an organization and signs out', async ({ page }) => {
    await signIn(page, SMOKE_ACCOUNT);
    await expectSignedIn(page);
    await expect(page.getByRole('banner').getByRole('button', { name: /^Organization: ?\S/ })).toBeVisible();
    await signOut(page);
  });

  test('sends HSTS and a CSP with a nonce', async () => {
    const reply = await get(`${SMOKE_URL}/`);
    expect(reply.status).toBe(200);
    expect(header(reply, 'strict-transport-security')).toBe('max-age=31536000; includeSubDomains');
    const csp = header(reply, 'content-security-policy');
    expect(csp).toMatch(/style-src 'self' 'nonce-[A-Za-z0-9+/=]+'/);
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).toContain("frame-ancestors 'none'");
  });

  test('redirects http to https', async () => {
    // Same host and port as SMOKE_URL, over http (the key must not go along: `get` leaves it out)
    const reply = await get(`${SMOKE_URL.replace(/^https:/, 'http:')}/`);
    expect([301, 302, 307, 308]).toContain(reply.status);
    expect(header(reply, 'location')).toMatch(new RegExp(`^https://${SMOKE_HOST.replaceAll('.', '\\.')}(:\\d+)?/`));
  });

  test('keeps management closed to the outside and only the readiness open', async () => {
    for (const path of ['/actuator/info', '/actuator/prometheus', '/actuator/health']) {
      const reply = await get(`${SMOKE_URL}${path}`);
      expect(reply.status, `GET ${path}`).toBe(404);
    }
    const readiness = await get(`${SMOKE_URL}/actuator/health/readiness`);
    expect(readiness.status).toBe(200);
    expect(JSON.parse(readiness.body)).toMatchObject({ status: 'UP' });
  });
});

// Staging is closed with a key. Only when this run has it (it is the secret of the staging environment).
test.describe('staging, behind its key', () => {
  test.skip(STAGING_KEY === undefined, 'STAGING_KEY is not set: this is not staging');

  test('answers 403 without the key, and noindex either way', async () => {
    const without = await get(`${SMOKE_URL}/`, { withKey: false });
    expect(without.status).toBe(403);
    expect(header(without, 'x-robots-tag')).toContain('noindex');
    const withKey = await get(`${SMOKE_URL}/`);
    expect(withKey.status).toBe(200);
    expect(header(withKey, 'x-robots-tag')).toContain('noindex');
  });

  test('keeps the readiness open without the key, which the deploy needs', async () => {
    const reply = await get(`${SMOKE_URL}/actuator/health/readiness`, { withKey: false });
    expect(reply.status).toBe(200);
  });
});

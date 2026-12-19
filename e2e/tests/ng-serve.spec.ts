import { NG_SERVE_URL } from '../support/env';
import { createWorkspace } from '../support/api';
import { expect, flow, heading, test } from '../support/fixtures';
import { expectSignedIn, signIn } from '../support/ui';

// Only the project `chromium-ng-serve` runs this: the interface at http://localhost:4200, with its proxy of /api. The
// browser sends `Origin: http://localhost:4200` on refresh and logout, so the origin has to be on
// opswatch.security.cors.allowed-origins (TrustedOrigins), which e2e/scripts/start-app.sh does.
test.describe('from the origin of ng serve', () => {
  flow('signs in, restores the session on reload through refresh, and signs out through logout', async ({
    api,
    page,
  }) => {
    const { account } = await createWorkspace(api, { label: 'ngserve' });
    await signIn(page, account);
    await expectSignedIn(page);

    // From here on, every refresh has a cookie to use: the 401 of the login page, before signing in, does not count
    const refreshes: number[] = [];
    page.on('response', (response) => {
      if (response.url().endsWith('/api/v1/auth/refresh') && response.request().method() === 'POST') {
        refreshes.push(response.status());
      }
    });

    // After the reload, the access token is gone and only the cookie can bring the session back
    const refreshed = page.waitForResponse((response) => response.url().endsWith('/api/v1/auth/refresh'));
    await page.reload();
    const refresh = await refreshed;
    expect((await refresh.request().allHeaders())['origin']).toBe(new URL(NG_SERVE_URL).origin);
    expect(refresh.status()).toBe(200);
    await expectSignedIn(page);

    const loggedOut = page.waitForResponse((response) => response.url().endsWith('/api/v1/auth/logout'));
    await page.getByRole('button', { name: /account menu$/i }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    const logout = await loggedOut;
    expect((await logout.request().allHeaders())['origin']).toBe(new URL(NG_SERVE_URL).origin);
    expect(logout.status()).toBeLessThan(300);
    await expect(heading(page, 'Sign in')).toBeVisible();
    expect(refreshes.filter((status) => status !== 200)).toEqual([]);
  });
});

test.describe('ng serve is up', () => {
  test('serves the interface and proxies the API', async ({ page, request }) => {
    const response = await page.goto('/');
    expect(response?.status()).toBe(200);
    const health = await request.post('/api/v1/auth/refresh', {
      data: {},
      headers: { Origin: new URL(NG_SERVE_URL).origin, 'Content-Type': 'application/json' },
    });
    // 401 (no cookie) and not 403: the origin is trusted
    expect(health.status()).toBe(401);
  });
});

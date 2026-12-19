import { createWorkspace } from '../support/api';
import { expect, flow, heading, test } from '../support/fixtures';
import { browserStorage, expectSignedIn, signIn } from '../support/ui';

test.describe('session', () => {
  flow('after signing in, the browser keeps nothing but the theme, and the refresh cookie is HttpOnly', async ({
    api,
    context,
    page,
  }) => {
    const { account } = await createWorkspace(api, { label: 'storage' });
    await signIn(page, account);
    await expectSignedIn(page);

    const storage = await browserStorage(page);
    expect(storage.local.filter((key) => key !== 'ow-theme')).toEqual([]);
    expect(storage.session).toEqual([]);

    const cookie = (await context.cookies()).find((candidate) => candidate.name === 'opswatch_refresh');
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict', path: '/api/v1/auth' });
    // Not readable from the page either
    expect(await page.evaluate(() => document.cookie)).not.toContain('opswatch_refresh');
  });

  flow('reloading keeps the session', async ({ api, page }) => {
    const { account, organization, project } = await createWorkspace(api, { label: 'reload' });
    await signIn(page, account);
    await expectSignedIn(page);
    const url = `/orgs/${organization.id}/projects/${project.id}/monitors`;
    await expect(page).toHaveURL(new RegExp(`${url}$`));

    await page.reload();
    await expectSignedIn(page);
    await expect(page).toHaveURL(new RegExp(`${url}$`));
  });

  flow('two tabs reloading at the same time both keep the session', async ({ api, context, page }) => {
    const { account } = await createWorkspace(api, { label: 'tabs' });
    await signIn(page, account);
    await expectSignedIn(page);
    const other = await context.newPage();
    await other.goto('/');
    await expectSignedIn(other);

    // Each tab loses its token on reload and refreshes with the same cookie: without a lock between tabs, the second
    // refresh reuses a rotated token and the server closes the whole family (ADR-004)
    const refreshes: number[] = [];
    for (const tab of [page, other]) {
      tab.on('response', (response) => {
        if (response.url().endsWith('/api/v1/auth/refresh')) {
          refreshes.push(response.status());
        }
      });
    }
    for (let round = 0; round < 3; round++) {
      // A reload that interrupts the load of the previous one cancels its module script, and WebKit logs that as an error:
      // the pages are let to finish loading first, so what is under test is the session and not the aborted loads
      await Promise.all([page.waitForLoadState('networkidle'), other.waitForLoadState('networkidle')]);
      await Promise.all([page.reload(), other.reload()]);
      await expectSignedIn(page);
      await expectSignedIn(other);
    }
    expect(refreshes.filter((status) => status !== 200), 'refresh answers').toEqual([]);

    // The session is still there for a tab that opens afterwards
    const third = await context.newPage();
    await third.goto('/');
    await expectSignedIn(third);
  });

  flow('signing out in one tab ends the session in a reload of the other', async ({ api, context, page }) => {
    const { account } = await createWorkspace(api, { label: 'signout' });
    await signIn(page, account);
    await expectSignedIn(page);
    const other = await context.newPage();
    await other.goto('/');
    await expectSignedIn(other);

    await page.getByRole('button', { name: /account menu$/i }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(heading(page, 'Sign in')).toBeVisible();

    await other.reload();
    await expect(heading(other, 'Sign in')).toBeVisible();
  });
});

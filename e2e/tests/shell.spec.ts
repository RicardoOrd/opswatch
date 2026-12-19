import { createOrganization, createProject, createVerifiedAccount, createWorkspace, login } from '../support/api';
import { expect, flow, heading, test } from '../support/fixtures';
import { browserStorage, escapeRegExp, expectSignedIn, openAccountMenu, openNavigation, signIn } from '../support/ui';
import type { Page } from '@playwright/test';

async function chooseTheme(page: Page, name: 'System' | 'Light' | 'Dark') {
  const item = page.getByRole('menuitemradio', { name, exact: true });
  if (!(await item.isVisible())) {
    await openAccountMenu(page);
  }
  await item.click();
}

const storedTheme = (page: Page) => page.evaluate(() => localStorage.getItem('ow-theme'));

test.describe('shell', () => {
  flow('/ goes to the monitors of the organization and the project, which the selectors name', async ({
    api,
    page,
  }) => {
    const { account, organization, project } = await createWorkspace(api, {
      label: 'shell',
      organizationName: 'Acme Corp',
      projectName: 'Website',
    });
    await signIn(page, account);
    await expectSignedIn(page);
    await expect(page).toHaveURL(new RegExp(`/orgs/${organization.id}/projects/${project.id}/monitors$`));

    const banner = page.getByRole('banner');
    await expect(banner.getByRole('button', { name: /^Organization:.*Acme Corp/ })).toBeVisible();
    await expect(banner.getByRole('button', { name: /^Project:.*Website/ })).toBeVisible();

    await openNavigation(page);
    const navigation = page.getByRole('navigation', { name: 'Main' });
    for (const name of ['Monitors', 'Incidents', 'Notification channels', 'Members', 'Audit log']) {
      await expect(navigation.getByRole('link', { name })).toBeVisible();
    }
  });

  flow('an account without organizations sees the empty state', async ({ api, page }) => {
    const account = await createVerifiedAccount(api, 'noorg');
    await signIn(page, account);
    await expect(heading(page, 'No organizations yet')).toBeVisible();
    await expectSignedIn(page);
  });

  flow('an organization without projects sees the empty state', async ({ api, page }) => {
    const account = await createVerifiedAccount(api, 'noproject');
    await createOrganization(api, await login(api, account), 'Empty Org');
    await signIn(page, account);
    await expect(heading(page, 'No projects yet')).toBeVisible();
    await expect(page.getByRole('banner').getByRole('button', { name: /^Organization:.*Empty Org/ })).toBeVisible();
  });

  flow('with two organizations, the selector names the active one', async ({ api, page }) => {
    const account = await createVerifiedAccount(api, 'two');
    const accessToken = await login(api, account);
    const first = await createOrganization(api, accessToken, 'First Org');
    await createProject(api, accessToken, first.id, 'First Project');
    const second = await createOrganization(api, accessToken, 'Second Org');
    await createProject(api, accessToken, second.id, 'Second Project');

    await signIn(page, account);
    await expectSignedIn(page);
    const selector = page.getByRole('banner').getByRole('button', { name: /^Organization:/ });
    await expect(selector).toHaveAccessibleName(/First Org|Second Org/);
  });

  flow('System, Light and Dark apply and persist across reloads', async ({ api, page }) => {
    const { account } = await createWorkspace(api, { label: 'theme' });
    await signIn(page, account);
    await expectSignedIn(page);
    const html = page.locator('html');

    await chooseTheme(page, 'Dark');
    await expect(html).toHaveAttribute('data-theme', 'dark');
    expect(await storedTheme(page)).toBe('dark');
    await page.reload();
    await expectSignedIn(page);
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await openAccountMenu(page);
    await expect(page.getByRole('menuitemradio', { name: 'Dark', exact: true })).toBeChecked();
    await page.keyboard.press('Escape');

    await chooseTheme(page, 'Light');
    await expect(html).toHaveAttribute('data-theme', 'light');
    expect(await storedTheme(page)).toBe('light');
    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'light');

    await chooseTheme(page, 'System');
    await expect(html).not.toHaveAttribute('data-theme', /.+/);
    expect(await storedTheme(page)).toBeNull();
    await page.reload();
    await expectSignedIn(page);
    await expect(html).not.toHaveAttribute('data-theme', /.+/);

    // Whatever the theme, the theme is the only thing in the browser
    await chooseTheme(page, 'Dark');
    const storage = await browserStorage(page);
    expect(storage.local).toEqual(['ow-theme']);
    expect(storage.session).toEqual([]);
  });

  flow('the name of an organization is shown as text and runs nothing', async ({ api, page }) => {
    const hostile = '<img src=x onerror=alert(1)>';
    const account = await createVerifiedAccount(api, 'xss');
    const accessToken = await login(api, account);
    const organization = await createOrganization(api, accessToken, hostile);
    await createProject(api, accessToken, organization.id, '<script>alert(2)</script>');

    const dialogs: string[] = [];
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });
    await signIn(page, account);
    await expectSignedIn(page);

    const banner = page.getByRole('banner');
    await expect(banner.getByRole('button', { name: new RegExp(`^Organization:.*${escapeRegExp(hostile)}`) })).toBeVisible();
    await expect(banner.getByRole('button', { name: /^Project:.*<script>alert\(2\)<\/script>/ })).toBeVisible();
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    await expect(page.locator('script', { hasText: 'alert(2)' })).toHaveCount(0);
    expect(dialogs).toEqual([]);
    // The CSP fixture also fails the test if an inline handler had been tried
  });
});

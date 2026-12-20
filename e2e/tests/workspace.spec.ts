import {
  createOrganization,
  createProject,
  createVerifiedAccount,
  createWorkspace,
  login,
  organizationStatus,
  projectStatus,
  uniqueName,
} from '../support/api';
import { expect, flow, heading } from '../support/fixtures';
import { expectSignedIn, openShellMenu, signIn, toast } from '../support/ui';

// Organizations and projects from the interface (OW-053), against the contract of routes, texts and accessible names.
// The state it checks outside the page (the API) is read straight from the application, not through the browser.

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

flow.describe('organizations and projects', () => {
  flow('creates an organization and then a project from the empty states', async ({ api, page }) => {
    const account = await createVerifiedAccount(api, 'create');
    const organizationName = uniqueName('Acme');
    const projectName = uniqueName('Core');

    await signIn(page, account);
    await expect(heading(page, 'No organizations yet')).toBeVisible();
    await page.getByRole('link', { name: 'New organization', exact: true }).first().click();
    await expect(heading(page, 'New organization')).toBeVisible();

    await page.getByLabel('Name', { exact: true }).fill(organizationName);
    await page.getByRole('button', { name: 'Create organization', exact: true }).click();
    await expect(toast(page, 'Organization created')).toBeVisible();
    // The new organization has no projects: it goes straight to the form of the first one
    await expect(page).toHaveURL(new RegExp(`/orgs/${UUID}/projects/new$`));
    await expect(heading(page, 'New project')).toBeVisible();
    await expect(page.getByRole('banner').getByRole('button', { name: new RegExp(`^Organization:.*${organizationName}`) })).toBeVisible();

    await page.getByLabel('Name', { exact: true }).fill(projectName);
    await page.getByLabel('Description').fill('Customer-facing services');
    await page.getByRole('button', { name: 'Create project', exact: true }).click();
    await expect(toast(page, 'Project created')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/orgs/${UUID}/projects/${UUID}/monitors$`));
    await expect(heading(page, 'Monitors')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'No monitors yet' })).toBeVisible();
    await expect(page.getByRole('banner').getByRole('button', { name: new RegExp(`^Project:.*${projectName}`) })).toBeVisible();

    // Whoever creates an organization is its OWNER
    const response = await api.get('/api/v1/organizations', {
      headers: { Authorization: `Bearer ${await login(api, account)}` },
    });
    const { items } = (await response.json()) as { items: Array<{ name: string; myRole: string }> };
    expect(items.filter((item) => item.name === organizationName).map((item) => item.myRole)).toEqual(['OWNER']);
  });

  flow('the list of organizations shows the name and the role of each one and opens its projects', async ({
    api,
    page,
  }) => {
    const account = await createVerifiedAccount(api, 'orglist');
    const accessToken = await login(api, account);
    const first = await createOrganization(api, accessToken, uniqueName('First'));
    await createProject(api, accessToken, first.id, 'Website');
    const second = await createOrganization(api, accessToken, uniqueName('Second'));
    await createProject(api, accessToken, second.id, 'Website');

    await signIn(page, account);
    await expectSignedIn(page);
    await openShellMenu(page, 'Organization');
    await page.getByRole('menuitem', { name: 'All organizations', exact: true }).click();
    await expect(page).toHaveURL(/\/orgs$/);
    await expect(heading(page, 'Organizations')).toBeVisible();

    const table = page.getByRole('table', { name: 'Organizations', exact: true });
    for (const name of [first.name, second.name]) {
      const row = table.getByRole('row').filter({ hasText: name });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(/owner/i);
    }
    await expect(page.getByRole('link', { name: 'New organization', exact: true }).first()).toBeVisible();

    await table.getByRole('link', { name: second.name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/orgs/${second.id}`));
    await expect(page.getByRole('banner').getByRole('button', { name: new RegExp(`^Organization:.*${second.name}`) })).toBeVisible();
  });

  flow('renames the organization from its settings and the shell shows the new name', async ({ api, page }) => {
    const { account, organization } = await createWorkspace(api, {
      label: 'orgrename',
      organizationName: uniqueName('Before'),
    });
    const newName = uniqueName('After');

    await signIn(page, account);
    await expectSignedIn(page);
    await openShellMenu(page, 'Organization');
    await page.getByRole('menuitem', { name: 'Organization settings', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/orgs/${organization.id}/settings$`));
    await expect(heading(page, 'Organization settings')).toBeVisible();

    await expect(page.getByLabel('Name', { exact: true })).toHaveValue(organization.name);
    await page.getByLabel('Name', { exact: true }).fill(newName);
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(toast(page, 'Organization saved')).toBeVisible();
    await expect(page.getByRole('banner').getByRole('button', { name: new RegExp(`^Organization:.*${newName}`) })).toBeVisible();

    const response = await api.get(`/api/v1/organizations/${organization.id}`, {
      headers: { Authorization: `Bearer ${await login(api, account)}` },
    });
    expect(((await response.json()) as { name: string }).name).toBe(newName);
  });

  flow('deleting the organization asks for its name and leaves the account without it', async ({ api, page }) => {
    const { account, organization } = await createWorkspace(api, {
      label: 'orgdelete',
      organizationName: uniqueName('Doomed'),
    });

    await signIn(page, account);
    await expectSignedIn(page);
    await page.goto(`/orgs/${organization.id}/settings`);
    await expect(heading(page, 'Organization settings')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Delete organization' })).toBeVisible();

    // The dialog does nothing until the exact name is typed, and Cancel leaves everything as it was
    await page.getByRole('button', { name: 'Delete organization', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete organization?' });
    await expect(dialog).toBeVisible();
    const confirm = dialog.getByRole('button', { name: 'Delete organization', exact: true });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel('Organization name', { exact: true }).fill('not the name');
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden();
    const accessToken = await login(api, account);
    expect(await organizationStatus(api, accessToken, organization.id)).toBe(200);

    await page.getByRole('button', { name: 'Delete organization', exact: true }).click();
    await dialog.getByLabel('Organization name', { exact: true }).fill(organization.name);
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(toast(page, 'Organization deleted')).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    await expect(heading(page, 'No organizations yet')).toBeVisible();
    expect(await organizationStatus(api, accessToken, organization.id)).toBe(404);
  });

  flow('lists the projects, creates another one and switches to it', async ({ api, page }) => {
    const { account, organization, project } = await createWorkspace(api, {
      label: 'projects',
      projectName: uniqueName('Website'),
    });
    const secondName = uniqueName('Backoffice');

    await signIn(page, account);
    await expectSignedIn(page);
    await openShellMenu(page, 'Project');
    await page.getByRole('menuitem', { name: 'All projects', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/orgs/${organization.id}/projects$`));
    await expect(heading(page, 'Projects')).toBeVisible();
    const table = page.getByRole('table', { name: 'Projects', exact: true });
    await expect(table.getByRole('row').filter({ hasText: project.name })).toHaveCount(1);

    await page.getByRole('link', { name: 'New project', exact: true }).first().click();
    await expect(heading(page, 'New project')).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill(secondName);
    await page.getByRole('button', { name: 'Create project', exact: true }).click();
    await expect(toast(page, 'Project created')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/orgs/${organization.id}/projects/${UUID}/monitors$`));
    await expect(page.getByRole('banner').getByRole('button', { name: new RegExp(`^Project:.*${secondName}`) })).toBeVisible();

    await openShellMenu(page, 'Project');
    await page.getByRole('menuitem', { name: 'All projects', exact: true }).click();
    await expect(table.getByRole('row').filter({ hasText: project.name })).toHaveCount(1);
    await expect(table.getByRole('row').filter({ hasText: secondName })).toHaveCount(1);
    // The name of a project goes to its monitors
    await table.getByRole('link', { name: project.name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/orgs/${organization.id}/projects/${project.id}/monitors$`));
  });

  flow('edits the project from its settings and the shell shows the new name', async ({ api, page }) => {
    const { account, organization, project } = await createWorkspace(api, {
      label: 'projrename',
      projectName: uniqueName('Before'),
    });
    const newName = uniqueName('After');

    await signIn(page, account);
    await expectSignedIn(page);
    await openShellMenu(page, 'Project');
    await page.getByRole('menuitem', { name: 'Project settings', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/orgs/${organization.id}/projects/${project.id}/settings$`));
    await expect(heading(page, 'Project settings')).toBeVisible();

    await expect(page.getByLabel('Name', { exact: true })).toHaveValue(project.name);
    await page.getByLabel('Name', { exact: true }).fill(newName);
    await page.getByLabel('Description').fill('Public website and its API');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(toast(page, 'Project saved')).toBeVisible();
    await expect(page.getByRole('banner').getByRole('button', { name: new RegExp(`^Project:.*${newName}`) })).toBeVisible();

    const response = await api.get(`/api/v1/projects/${project.id}`, {
      headers: { Authorization: `Bearer ${await login(api, account)}` },
    });
    expect(await response.json()).toMatchObject({ name: newName, description: 'Public website and its API' });
  });

  flow('deleting the project asks for confirmation and goes back to the organization', async ({ api, page }) => {
    const { account, organization, project } = await createWorkspace(api, {
      label: 'projdelete',
      projectName: uniqueName('Doomed'),
    });

    await signIn(page, account);
    await expectSignedIn(page);
    await page.goto(`/orgs/${organization.id}/projects/${project.id}/settings`);
    await expect(heading(page, 'Project settings')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Delete project' })).toBeVisible();

    await page.getByRole('button', { name: 'Delete project', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete project?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden();
    const accessToken = await login(api, account);
    expect(await projectStatus(api, accessToken, project.id)).toBe(200);

    await page.getByRole('button', { name: 'Delete project', exact: true }).click();
    await dialog.getByRole('button', { name: 'Delete project', exact: true }).click();
    await expect(toast(page, 'Project deleted')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/orgs/${organization.id}$`));
    await expect(heading(page, 'No projects yet')).toBeVisible();
    expect(await projectStatus(api, accessToken, project.id)).toBe(404);
  });

  flow('the names of an organization and a project are shown as text on their pages', async ({ api, page }) => {
    const hostile = '<img src=x onerror=alert(1)>';
    const account = await createVerifiedAccount(api, 'xsspages');
    const accessToken = await login(api, account);
    const organization = await createOrganization(api, accessToken, hostile);
    const project = await createProject(api, accessToken, organization.id, '<b>bold</b>');

    const dialogs: string[] = [];
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });
    await signIn(page, account);
    await expectSignedIn(page);
    for (const path of [
      '/orgs',
      `/orgs/${organization.id}/projects`,
      `/orgs/${organization.id}/settings`,
      `/orgs/${organization.id}/projects/${project.id}/settings`,
    ]) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.waitForLoadState('networkidle');
      await expect(page.locator('img[src="x"]')).toHaveCount(0);
      await expect(page.locator('main b')).toHaveCount(0);
    }
    expect(dialogs).toEqual([]);
  });
});

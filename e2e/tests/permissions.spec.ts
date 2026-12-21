import type { Locator } from '@playwright/test';
import {
  addMember,
  createMonitor,
  createOrganization,
  createProject,
  createVerifiedAccount,
  createWorkspace,
  login,
  uniqueName,
} from '../support/api';
import type { Role } from '../support/api';
import { TARGET_URL } from '../support/env';
import { expect, flow, heading } from '../support/fixtures';
import { expectSignedIn, openShellMenu, signIn } from '../support/ui';

// What each role sees (contract of the F3: `Role.java` copied to the interface). An action that the API would answer
// with 403 is not shown, not even disabled, and the API keeps refusing it: the interface does not replace it.

interface Allowed {
  monitorWrite: boolean;
  projectWrite: boolean;
  organizationUpdate: boolean;
  organizationDelete: boolean;
}

const ROLES: Array<[Exclude<Role, 'OWNER'>, Allowed]> = [
  ['VIEWER', { monitorWrite: false, projectWrite: false, organizationUpdate: false, organizationDelete: false }],
  ['MEMBER', { monitorWrite: true, projectWrite: false, organizationUpdate: false, organizationDelete: false }],
  ['ADMIN', { monitorWrite: true, projectWrite: true, organizationUpdate: true, organizationDelete: false }],
];

flow.describe('permissions by role', () => {
  for (const [role, allowed] of ROLES) {
    flow(`a ${role} sees only the actions of its role`, async ({ api, page }) => {
      const owner = await createWorkspace(api, {
        label: `owner-${role.toLowerCase()}`,
        organizationName: uniqueName('Roles'),
        projectName: uniqueName('Full'),
      });
      const ownerToken = await login(api, owner.account);
      const emptyProject = await createProject(api, ownerToken, owner.organization.id, uniqueName('Empty'));
      const monitor = await createMonitor(api, ownerToken, owner.project.id, {
        name: uniqueName('Watched'),
        url: `${TARGET_URL}/ok`,
      });
      const member = await addMember(api, ownerToken, owner.organization.id, role);
      const memberToken = await login(api, member);
      const organizationPath = `/orgs/${owner.organization.id}`;
      const projectPath = `${organizationPath}/projects/${owner.project.id}`;

      const visibility = async (locator: Locator, shown: boolean) => {
        if (shown) {
          await expect(locator.first()).toBeVisible();
        } else {
          await expect(locator).toHaveCount(0);
        }
      };

      await signIn(page, member);
      await expectSignedIn(page);

      // The monitors of a project with one, and of a project with none
      await page.goto(`${projectPath}/monitors`);
      await expect(heading(page, 'Monitors')).toBeVisible();
      await expect(page.getByRole('table', { name: 'Monitors', exact: true })).toBeVisible();
      await visibility(page.getByRole('link', { name: 'New monitor', exact: true }), allowed.monitorWrite);

      await page.goto(`${organizationPath}/projects/${emptyProject.id}/monitors`);
      await expect(page.getByRole('heading', { level: 2, name: 'No monitors yet' })).toBeVisible();
      await visibility(page.getByRole('link', { name: 'New monitor', exact: true }), allowed.monitorWrite);

      // The detail of a monitor
      await page.goto(`${projectPath}/monitors/${monitor.id}`);
      await expect(heading(page, monitor.name)).toBeVisible();
      await expect(page.getByRole('heading', { level: 2, name: 'Recent checks', exact: true })).toBeVisible();
      await visibility(page.getByRole('button', { name: 'Pause', exact: true }), allowed.monitorWrite);
      await visibility(page.getByRole('link', { name: 'Edit', exact: true }), allowed.monitorWrite);
      await visibility(page.getByRole('button', { name: 'Delete', exact: true }), allowed.monitorWrite);
      await expect(page.getByRole('button', { name: 'Resume', exact: true })).toHaveCount(0);

      // The projects, in the page and in the menu of the shell
      await page.goto(`${organizationPath}/projects`);
      await expect(heading(page, 'Projects')).toBeVisible();
      await visibility(page.getByRole('link', { name: 'New project', exact: true }), allowed.projectWrite);
      // The selector of the project is there when the page has an active project (here, the monitors of one)
      await page.goto(`${projectPath}/monitors`);
      await expect(heading(page, 'Monitors')).toBeVisible();
      await openShellMenu(page, 'Project');
      await expect(page.getByRole('menuitem', { name: 'All projects', exact: true })).toBeVisible();
      await visibility(page.getByRole('menuitem', { name: 'New project', exact: true }), allowed.projectWrite);
      await page.keyboard.press('Escape');

      // The settings of the project
      await page.goto(`${projectPath}/settings`);
      await expect(heading(page, 'Project settings')).toBeVisible();
      await visibility(page.getByRole('button', { name: 'Save changes', exact: true }), allowed.projectWrite);
      await visibility(page.getByRole('heading', { level: 2, name: 'Delete project' }), allowed.projectWrite);
      await visibility(page.getByRole('button', { name: 'Delete project', exact: true }), allowed.projectWrite);

      // The settings of the organization: the name is text when it cannot be renamed
      await page.goto(`${organizationPath}/settings`);
      await expect(heading(page, 'Organization settings')).toBeVisible();
      await visibility(page.getByRole('button', { name: 'Save changes', exact: true }), allowed.organizationUpdate);
      await visibility(page.getByRole('textbox', { name: 'Name', exact: true }), allowed.organizationUpdate);
      if (!allowed.organizationUpdate) {
        await expect(page.getByText(owner.organization.name, { exact: true }).first()).toBeVisible();
      }
      await visibility(page.getByRole('heading', { level: 2, name: 'Delete organization' }), allowed.organizationDelete);
      await visibility(page.getByRole('button', { name: 'Delete organization', exact: true }), allowed.organizationDelete);

      // Anyone can create an organization of their own
      await openShellMenu(page, 'Organization');
      await expect(page.getByRole('menuitem', { name: 'New organization', exact: true })).toBeVisible();
      await page.keyboard.press('Escape');

      // The API keeps saying no to what the interface does not show
      const headers = { Authorization: `Bearer ${memberToken}` };
      const createdMonitor = await api.post(`/api/v1/projects/${owner.project.id}/monitors`, {
        data: { name: uniqueName('Denied'), url: `${TARGET_URL}/ok` },
        headers,
      });
      expect(createdMonitor.status(), 'create monitor').toBe(allowed.monitorWrite ? 201 : 403);
      const createdProject = await api.post(`/api/v1/organizations/${owner.organization.id}/projects`, {
        data: { name: uniqueName('Denied') },
        headers,
      });
      expect(createdProject.status(), 'create project').toBe(allowed.projectWrite ? 201 : 403);
      const deleted = await api.delete(`/api/v1/organizations/${owner.organization.id}`, { headers });
      expect(deleted.status(), 'delete organization').toBe(403);
    });
  }

  flow('the owner sees every action', async ({ api, page }) => {
    const { account, organization, project } = await createWorkspace(api, {
      label: 'owner-all',
      projectName: uniqueName('Full'),
    });
    const accessToken = await login(api, account);
    const monitor = await createMonitor(api, accessToken, project.id, {
      name: uniqueName('Watched'),
      url: `${TARGET_URL}/ok`,
    });

    await signIn(page, account);
    await expectSignedIn(page);
    await page.goto(`/orgs/${organization.id}/projects/${project.id}/monitors`);
    await expect(page.getByRole('link', { name: 'New monitor', exact: true }).first()).toBeVisible();
    await page.goto(`/orgs/${organization.id}/projects/${project.id}/monitors/${monitor.id}`);
    for (const name of ['Pause', 'Delete']) {
      await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
    }
    await expect(page.getByRole('link', { name: 'Edit', exact: true })).toBeVisible();
    await page.goto(`/orgs/${organization.id}/settings`);
    await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Delete organization', exact: true })).toBeVisible();
    await page.goto(`/orgs/${organization.id}/projects`);
    await expect(page.getByRole('link', { name: 'New project', exact: true }).first()).toBeVisible();
  });

  flow('an organization that is not yours is not found', async ({ api, page }) => {
    const stranger = await createVerifiedAccount(api, 'stranger');
    const owner = await createWorkspace(api, { label: 'private' });
    const ownerToken = await login(api, owner.account);
    const other = await createOrganization(api, ownerToken, uniqueName('Hidden'));

    await signIn(page, stranger);
    await expect(heading(page, 'No organizations yet')).toBeVisible();
    for (const path of [
      `/orgs/${other.id}/projects`,
      `/orgs/${other.id}/settings`,
      `/orgs/${owner.organization.id}/projects/${owner.project.id}/monitors`,
    ]) {
      await page.goto(path);
      await expect(page.getByText(/(Organization|Project|Monitor) not found/)).toBeVisible();
    }
    // Nothing of the owner's leaks into the page of the stranger
    await expect(page.getByText(owner.organization.name)).toHaveCount(0);
  });
});

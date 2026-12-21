import type { APIRequestContext, Page } from '@playwright/test';
import { createOrganization, createProject, createVerifiedAccount, login } from '../support/api';
import { capture } from '../support/capture';
import { DEMO_PAYMENTS_ID, routeDemoMonitors } from '../support/demo';
import { expect, heading, test } from '../support/fixtures';
import { expectSignedIn, signIn } from '../support/ui';

// Captures of OW-053 for the visual review against the mockups of docs/design/references (npm run gallery). Not part of
// the CI. They go to e2e/gallery/<project>/<page>-<theme>.png, in light and dark, on the desktop (1440x900) and on an
// iPhone 15 (project `iphone`).
//
// Real data (the real API) in all of them except two kinds: the list of monitors and the detail and edit form of
// Payments API answer with the demonstration data of support/demo.ts through page.route, because the real engine would
// need minutes to give the five states and 200 checks. The test specs of tests/ never do this.
//
// The check of CSP violations and console errors runs right before each capture (see support/capture.ts).
const themes = ['light', 'dark'] as const;

/** CharityLink and its Donations platform, as in the mockups, with a few more projects and a second organization. */
async function charityLink(api: APIRequestContext) {
  const account = await createVerifiedAccount(api, 'gallery-workspace');
  const accessToken = await login(api, account);
  const organization = await createOrganization(api, accessToken, 'CharityLink');
  const project = await createProject(api, accessToken, organization.id, 'Donations platform');
  for (const name of ['Volunteer portal', 'Marketing site', 'Internal tools']) {
    await createProject(api, accessToken, organization.id, name);
  }
  await createOrganization(api, accessToken, 'Acme Corp');
  return { account, organization, project };
}

async function open(page: Page, path: string, heading1: string): Promise<void> {
  await page.goto(path);
  await expect(heading(page, heading1)).toBeVisible();
}

for (const theme of themes) {
  test.describe(`gallery of the workspace, ${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    });

    test('organizations and projects', async ({ api, page, diagnostics }, testInfo) => {
      const { account, organization } = await charityLink(api);
      await signIn(page, account);
      await expectSignedIn(page);

      await open(page, '/orgs', 'Organizations');
      await expect(page.getByRole('table', { name: 'Organizations', exact: true })).toBeVisible();
      await capture(page, diagnostics, testInfo.project.name, 'organizations', theme);

      await open(page, '/orgs/new', 'New organization');
      await capture(page, diagnostics, testInfo.project.name, 'organization-new', theme);

      await open(page, `/orgs/${organization.id}/projects`, 'Projects');
      await expect(page.getByRole('table', { name: 'Projects', exact: true })).toBeVisible();
      await capture(page, diagnostics, testInfo.project.name, 'projects', theme);

      await open(page, `/orgs/${organization.id}/projects/new`, 'New project');
      await capture(page, diagnostics, testInfo.project.name, 'project-new', theme);
    });

    test('settings with the dialog of the deletion', async ({ api, page, diagnostics }, testInfo) => {
      const { account, organization, project } = await charityLink(api);
      await signIn(page, account);
      await expectSignedIn(page);

      await open(page, `/orgs/${organization.id}/settings`, 'Organization settings');
      await capture(page, diagnostics, testInfo.project.name, 'organization-settings', theme);
      await page.getByRole('button', { name: 'Delete organization', exact: true }).click();
      const organizationDialog = page.getByRole('dialog', { name: 'Delete organization?' });
      await expect(organizationDialog).toBeVisible();
      await organizationDialog.getByLabel('Organization name', { exact: true }).fill('CharityLink');
      await capture(page, diagnostics, testInfo.project.name, 'organization-delete-dialog', theme);
      await organizationDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(organizationDialog).toBeHidden();

      await open(page, `/orgs/${organization.id}/projects/${project.id}/settings`, 'Project settings');
      await capture(page, diagnostics, testInfo.project.name, 'project-settings', theme);
      await page.getByRole('button', { name: 'Delete project', exact: true }).click();
      await expect(page.getByRole('dialog', { name: 'Delete project?' })).toBeVisible();
      await capture(page, diagnostics, testInfo.project.name, 'project-delete-dialog', theme);
    });

    test('monitors: the list with the five states, the detail, the form and the edit', async ({
      api,
      page,
      diagnostics,
    }, testInfo) => {
      const { account, organization, project } = await charityLink(api);
      await routeDemoMonitors(page, { organizationId: organization.id, projectId: project.id });
      await signIn(page, account);
      await expectSignedIn(page);
      const base = `/orgs/${organization.id}/projects/${project.id}/monitors`;

      await open(page, base, 'Monitors');
      await expect(page.getByRole('table', { name: 'Monitors', exact: true }).getByRole('row')).toHaveCount(7);
      await capture(page, diagnostics, testInfo.project.name, 'monitors', theme);

      await open(page, `${base}?status=DOWN`, 'Monitors');
      await expect(page.getByRole('button', { name: /Down$/ }).first()).toHaveAttribute('aria-pressed', 'true');
      await capture(page, diagnostics, testInfo.project.name, 'monitors-filtered', theme);

      await open(page, `${base}/${DEMO_PAYMENTS_ID}`, 'Payments API');
      await expect(page.getByRole('img', { name: /^Response time of the latest/ })).toBeVisible();
      await expect(page.getByRole('table', { name: 'Recent checks', exact: true })).toBeVisible();
      await capture(page, diagnostics, testInfo.project.name, 'monitor-detail', theme);

      await open(page, `${base}/${DEMO_PAYMENTS_ID}/edit`, 'Edit monitor');
      await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Payments API');
      await capture(page, diagnostics, testInfo.project.name, 'monitor-edit', theme);
    });

    test('monitors: the form with the 422 of an address that is not allowed', async ({
      api,
      page,
      diagnostics,
    }, testInfo) => {
      const { account, organization, project } = await charityLink(api);
      await signIn(page, account);
      await expectSignedIn(page);

      await open(page, `/orgs/${organization.id}/projects/${project.id}/monitors/new`, 'New monitor');
      await capture(page, diagnostics, testInfo.project.name, 'monitor-new', theme);

      await page.getByLabel('Name', { exact: true }).fill('Metadata service');
      const url = page.getByLabel('URL', { exact: true });
      await url.fill('http://169.254.169.254/latest/meta-data/');
      await page.getByRole('button', { name: 'Create monitor', exact: true }).click();
      await expect(page.getByRole('alert').filter({ hasText: 'target-not-allowed' })).toBeVisible();
      await expect(url).toHaveAttribute('aria-invalid', 'true');
      await capture(page, diagnostics, testInfo.project.name, 'monitor-new-rejected', theme);
    });

    test('monitors: a project without monitors', async ({ api, page, diagnostics }, testInfo) => {
      const { account, organization, project } = await charityLink(api);
      await signIn(page, account);
      await expectSignedIn(page);

      await open(page, `/orgs/${organization.id}/projects/${project.id}/monitors`, 'Monitors');
      await expect(page.getByRole('heading', { level: 2, name: 'No monitors yet' })).toBeVisible();
      await capture(page, diagnostics, testInfo.project.name, 'monitors-empty', theme);
    });
  });
}

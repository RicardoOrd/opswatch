import type { APIRequestContext, Page } from '@playwright/test';
import { createMonitor, createWorkspace, login, uniqueName, waitForChecks } from '../support/api';
import { TARGET_URL } from '../support/env';
import { expect, expectNoSeriousViolations, flow, heading } from '../support/fixtures';
import { chooseTheme, expectNoHorizontalOverflow, expectSignedIn, signIn } from '../support/ui';

// The pages of OW-053 as a whole: no CSP violation or console error (the fixture fails the test at its end), axe without
// serious or critical violations in both themes, the chart in both themes, and no sideways scroll on the iPhone 15.
// They need a monitor with two checks (the chart is drawn from two answers), so they wait for the engine: the first one
// comes under 30 s after the creation and the second one an interval (30 s) later.

/** An account with an organization, a project and a monitor that already has two checks, signed in. */
async function workspaceWithChecks({ api, page }: { api: APIRequestContext; page: Page }) {
  const workspace = await createWorkspace(api, { label: 'quality', projectName: uniqueName('Project') });
  const accessToken = await login(api, workspace.account);
  const monitor = await createMonitor(api, accessToken, workspace.project.id, {
    name: uniqueName('Quality'),
    url: `${TARGET_URL}/ok`,
  });
  await waitForChecks(api, accessToken, monitor.id, 2, 120_000);
  await signIn(page, workspace.account);
  await expectSignedIn(page);
  return { ...workspace, monitor };
}

/** axe on the page; what it finds is added to `failures` so that the rest of the test still runs. */
async function collectAxe(page: Page, label: string, failures: string[]): Promise<void> {
  try {
    await expectNoSeriousViolations(page);
  } catch (error) {
    failures.push(`${label}: ${(error as Error).message.split('\n').slice(0, 14).join('\n')}`);
  }
}

flow.describe('pages of organizations, projects and monitors', () => {
  flow('every page has no serious axe violations in light and dark', async ({ api, page }) => {
    flow.setTimeout(180_000);
    const { organization, project, monitor } = await workspaceWithChecks({ api, page });
    const organizationPath = `/orgs/${organization.id}`;
    const projectPath = `${organizationPath}/projects/${project.id}`;
    const pages: Array<{ path: string; h1: string }> = [
      { path: '/orgs', h1: 'Organizations' },
      { path: '/orgs/new', h1: 'New organization' },
      { path: `${organizationPath}/settings`, h1: 'Organization settings' },
      { path: `${organizationPath}/projects`, h1: 'Projects' },
      { path: `${organizationPath}/projects/new`, h1: 'New project' },
      { path: `${projectPath}/settings`, h1: 'Project settings' },
      { path: `${projectPath}/monitors`, h1: 'Monitors' },
      { path: `${projectPath}/monitors/new`, h1: 'New monitor' },
      { path: `${projectPath}/monitors/${monitor.id}`, h1: monitor.name },
      { path: `${projectPath}/monitors/${monitor.id}/edit`, h1: 'Edit monitor' },
    ];

    // Every page is checked and the violations are reported together, not only those of the first page that has any
    const failures: string[] = [];
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      for (const { path, h1 } of pages) {
        await page.goto(path);
        await expect(heading(page, h1)).toBeVisible();
        await page.waitForLoadState('networkidle');
        await collectAxe(
          page,
          `${path.replace(organization.id, ':orgId').replace(project.id, ':projectId').replace(monitor.id, ':monitorId')} (${colorScheme})`,
          failures,
        );
      }
    }
    expect(failures, 'pages with serious or critical axe violations').toEqual([]);
  });

  flow('the dialogs of the deletions have no serious axe violations in light and dark', async ({ api, page }) => {
    const { account, organization, project } = await createWorkspace(api, {
      label: 'dialogs',
      projectName: uniqueName('Project'),
    });
    const accessToken = await login(api, account);
    const monitor = await createMonitor(api, accessToken, project.id, {
      name: uniqueName('Dialog'),
      url: `${TARGET_URL}/ok`,
    });
    const projectPath = `/orgs/${organization.id}/projects/${project.id}`;
    const dialogs = [
      { path: `/orgs/${organization.id}/settings`, open: 'Delete organization', dialog: 'Delete organization?' },
      { path: `${projectPath}/settings`, open: 'Delete project', dialog: 'Delete project?' },
      { path: `${projectPath}/monitors/${monitor.id}`, open: 'Delete', dialog: 'Delete monitor?' },
    ];

    await signIn(page, account);
    await expectSignedIn(page);
    const failures: string[] = [];
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      for (const { path, open, dialog } of dialogs) {
        await page.goto(path);
        await page.getByRole('button', { name: open, exact: true }).click();
        await expect(page.getByRole('dialog', { name: dialog })).toBeVisible();
        // The dialog opens with a transition: axe reads the colors once it has finished, not halfway
        await page.evaluate(() =>
          Promise.all(
            document
              .getAnimations()
              .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
              .map((animation) => animation.finished.catch(() => undefined)),
          ),
        );
        await collectAxe(page, `${dialog} (${colorScheme})`, failures);
        await page.getByRole('dialog', { name: dialog }).getByRole('button', { name: 'Cancel', exact: true }).click();
        await expect(page.getByRole('dialog', { name: dialog })).toBeHidden();
      }
    }
    expect(failures, 'dialogs with serious or critical axe violations').toEqual([]);
  });

  flow('the detail of a monitor, with its chart, holds in light and dark and does not scroll sideways', async ({
    api,
    page,
  }) => {
    flow.setTimeout(180_000);
    const { organization, project, monitor } = await workspaceWithChecks({ api, page });
    const listPath = `/orgs/${organization.id}/projects/${project.id}/monitors`;
    const failures: string[] = [];

    for (const theme of ['Dark', 'Light'] as const) {
      await page.goto(`${listPath}/${monitor.id}`);
      await expect(heading(page, monitor.name)).toBeVisible();
      await chooseTheme(page, theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme.toLowerCase());
      await page.waitForLoadState('networkidle');

      const chart = page.getByRole('img', { name: /^Response time of the latest/ });
      await expect(chart).toBeVisible();
      const box = await chart.boundingBox();
      expect(box?.width ?? 0, `chart width in ${theme}`).toBeGreaterThan(100);
      expect(box?.height ?? 0, `chart height in ${theme}`).toBeGreaterThan(40);
      await expect(page.getByRole('table', { name: 'Statistics', exact: true })).toBeVisible();
      await expect(page.getByRole('table', { name: 'Recent checks', exact: true })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await collectAxe(page, `detail (${theme})`, failures);

      // The list too, in the same theme
      await page.goto(listPath);
      await expect(heading(page, 'Monitors')).toBeVisible();
      await expect(page.getByRole('table', { name: 'Monitors', exact: true })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme.toLowerCase());
      await expectNoHorizontalOverflow(page);
      await collectAxe(page, `list (${theme})`, failures);
    }
    expect(failures, 'pages with serious or critical axe violations').toEqual([]);
  });
});

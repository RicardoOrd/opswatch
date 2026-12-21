import type { APIRequestContext, Page } from '@playwright/test';
import {
  createMonitor,
  createWorkspace,
  getMonitor,
  listMonitors,
  login,
  pauseMonitor,
  uniqueName,
  waitForStatus,
} from '../support/api';
import { TARGET_URL } from '../support/env';
import { expect, flow, heading } from '../support/fixtures';
import { expectSignedIn, fillField, monitorRow, signIn, statusBadge, toast } from '../support/ui';

// Monitors from the interface (OW-053) against the real application and a real target (scripts/target-server.mjs):
// the engine of the application takes the checks, nothing is mocked. The first check of a new monitor comes after an
// initial jitter of less than 30 s and the pass of the engine, and the pages reload themselves every 30 s: what waits
// for a check gets up to 90 s.

const CHECK_TIMEOUT = 100_000;
const MONITORS_PATH = (organizationId: string, projectId: string) => `/orgs/${organizationId}/projects/${projectId}/monitors`;

/** A workspace with an account signed in on the page, already on the monitors of its project. */
async function signedInWorkspace(
  { api, page }: { api: APIRequestContext; page: Page },
  label: string,
) {
  const workspace = await createWorkspace(api, { label, projectName: uniqueName('Project') });
  await signIn(page, workspace.account);
  await expectSignedIn(page);
  await page.goto(MONITORS_PATH(workspace.organization.id, workspace.project.id));
  await expect(heading(page, 'Monitors')).toBeVisible();
  return { ...workspace, accessToken: await login(api, workspace.account) };
}

flow.describe('monitors', () => {
  flow('creates a monitor from the interface and the checks reach its detail', async ({ api, page }) => {
    flow.setTimeout(180_000);
    const { organization, project } = await signedInWorkspace({ api, page }, 'journey');
    const name = uniqueName('Journey');

    await expect(page.getByRole('heading', { level: 2, name: 'No monitors yet' })).toBeVisible();
    await page.getByRole('link', { name: 'New monitor', exact: true }).first().click();
    await expect(heading(page, 'New monitor')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${MONITORS_PATH(organization.id, project.id)}/new$`));

    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.getByLabel('URL', { exact: true }).fill(`${TARGET_URL}/ok`);
    await fillField(page, 'Interval', '30');
    await page.getByRole('button', { name: 'Create monitor', exact: true }).click();
    await expect(toast(page, 'Monitor created')).toBeVisible();

    await expect(page).toHaveURL(new RegExp(`${MONITORS_PATH(organization.id, project.id)}/[0-9a-f-]{36}$`));
    await expect(heading(page, name)).toBeVisible();
    for (const section of ['Response time', 'Statistics', 'Configuration', 'Recent checks']) {
      await expect(page.getByRole('heading', { level: 2, name: section, exact: true })).toBeVisible();
    }
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Monitors' })).toBeVisible();

    // The engine takes its first check and the page reloads itself: no click, no reload by the test
    const checks = page.getByRole('table', { name: 'Recent checks', exact: true }).getByRole('row');
    await expect.poll(() => checks.count(), { timeout: CHECK_TIMEOUT, intervals: [1000] }).toBeGreaterThan(1);
    await expect(page.getByText('No checks yet.')).toBeHidden();
    // The chart needs two checks that got an answer: the second one comes one interval (30 s) after the first
    await expect.poll(() => checks.count(), { timeout: CHECK_TIMEOUT, intervals: [1000] }).toBeGreaterThan(2);
    await expect(page.getByRole('img', { name: /^Response time of the latest/ })).toBeVisible({ timeout: 40_000 });

    // And the list shows the same monitor with the answer of the target
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Monitors' }).click();
    const row = monitorRow(page, name);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(`${TARGET_URL}/ok`);
    await expect(row).toContainText('200');
  });

  flow('a URL that the SSRF policy rejects is reported on the URL field', async ({ api, page }) => {
    const { organization, project, accessToken } = await signedInWorkspace({ api, page }, 'ssrf');

    await page.getByRole('link', { name: 'New monitor', exact: true }).first().click();
    await expect(heading(page, 'New monitor')).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill(uniqueName('Metadata'));
    const url = page.getByLabel('URL', { exact: true });
    await url.fill('http://169.254.169.254/latest/meta-data/');
    await page.getByRole('button', { name: 'Create monitor', exact: true }).click();

    const alert = page.getByRole('alert').filter({ hasText: 'target-not-allowed' });
    await expect(alert).toBeVisible();
    await expect(url).toHaveAttribute('aria-invalid', 'true');
    await expect(url).toHaveAttribute('aria-describedby', /.+/);
    await expect(page).toHaveURL(new RegExp(`${MONITORS_PATH(organization.id, project.id)}/new$`));
    await expect(toast(page, 'Monitor created')).toHaveCount(0);

    // The server did not create anything
    expect(await listMonitors(api, accessToken, project.id)).toEqual([]);
  });

  flow('a timeout that the interval does not allow is reported on its field', async ({ api, page }) => {
    const { project, accessToken } = await signedInWorkspace({ api, page }, 'invalid');

    await page.getByRole('link', { name: 'New monitor', exact: true }).first().click();
    await expect(heading(page, 'New monitor')).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill(uniqueName('Invalid'));
    await page.getByLabel('URL', { exact: true }).fill(`${TARGET_URL}/ok`);
    // Whatever the unit of the field, 40 is not a valid timeout below an interval of 30
    await fillField(page, 'Interval', '30');
    await fillField(page, 'Timeout', '40');
    await page.getByRole('button', { name: 'Create monitor', exact: true }).click();

    await expect(page.getByLabel('Timeout', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByLabel('Name', { exact: true })).not.toHaveAttribute('aria-invalid', 'true');
    expect(await listMonitors(api, accessToken, project.id)).toEqual([]);
  });

  flow('creates a monitor with HEAD and a header, and the edit form keeps the header hidden', async ({ api, page }) => {
    const { project, accessToken } = await signedInWorkspace({ api, page }, 'form');
    const name = uniqueName('Head');

    await page.getByRole('link', { name: 'New monitor', exact: true }).first().click();
    await expect(heading(page, 'New monitor')).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.getByLabel('URL', { exact: true }).fill(`${TARGET_URL}/ok`);
    // The radio itself is visually hidden: the user clicks its label
    const method = page.getByRole('group', { name: 'Method' });
    await method.getByText('HEAD', { exact: true }).click();
    await expect(method.getByRole('radio', { name: 'HEAD', exact: true })).toBeChecked();
    await page.getByRole('button', { name: 'Add header', exact: true }).click();
    await page.getByLabel('Header 1 name', { exact: true }).fill('X-E2E');
    await page.getByLabel('Header 1 value', { exact: true }).fill('first-value');
    await page.getByRole('button', { name: 'Add header', exact: true }).click();
    await page.getByLabel('Header 2 name', { exact: true }).fill('X-Other');
    await page.getByLabel('Header 2 value', { exact: true }).fill('second-value');
    await page.getByRole('button', { name: 'Remove header 2', exact: true }).click();
    await expect(page.getByLabel('Header 2 name', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Create monitor', exact: true }).click();
    await expect(toast(page, 'Monitor created')).toBeVisible();
    await expect(heading(page, name)).toBeVisible();

    const [created] = await listMonitors(api, accessToken, project.id);
    expect(created).toMatchObject({ name, url: `${TARGET_URL}/ok` });
    const monitor = (await getMonitor(api, accessToken, created.id)) as unknown as {
      httpMethod: string;
      headers: Array<{ name: string; value: string | null; hasValue: boolean }>;
    };
    expect(monitor.httpMethod).toBe('HEAD');
    // Write-only: the name and the fact that it has a value, never the value
    expect(monitor.headers).toEqual([{ name: 'X-E2E', value: null, hasValue: true }]);

    // The edit form shows the header by name, with its value hidden, until the headers are replaced
    await page.getByRole('link', { name: 'Edit', exact: true }).click();
    await expect(heading(page, 'Edit monitor')).toBeVisible();
    await expect(page.getByText('X-E2E')).toBeVisible();
    await expect(page.getByText('value set, hidden')).toBeVisible();
    await expect(page.getByText('first-value')).toHaveCount(0);
    await page.getByRole('button', { name: 'Replace headers', exact: true }).click();
    await expect(page.getByLabel('Header 1 name', { exact: true })).toHaveValue('X-E2E');
    await expect(page.getByLabel('Header 1 value', { exact: true })).toHaveValue('');
  });

  flow('edits the name and the interval and the detail and the list show them', async ({ api, page }) => {
    const { organization, project, accessToken } = await signedInWorkspace({ api, page }, 'edit');
    const oldName = uniqueName('Before');
    const newName = uniqueName('After');
    const monitor = await createMonitor(api, accessToken, project.id, { name: oldName, url: `${TARGET_URL}/ok` });

    await page.goto(`${MONITORS_PATH(organization.id, project.id)}/${monitor.id}`);
    await expect(heading(page, oldName)).toBeVisible();
    await page.getByRole('link', { name: 'Edit', exact: true }).click();
    await expect(heading(page, 'Edit monitor')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/monitors/${monitor.id}/edit$`));
    // The form starts from what is saved
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue(oldName);
    await expect(page.getByLabel('URL', { exact: true })).toHaveValue(`${TARGET_URL}/ok`);

    await page.getByLabel('Name', { exact: true }).fill(newName);
    await fillField(page, 'Interval', '120');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(toast(page, 'Monitor saved')).toBeVisible();

    await expect(page).toHaveURL(new RegExp(`/monitors/${monitor.id}$`));
    await expect(heading(page, newName)).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Configuration', exact: true })).toBeVisible();
    const saved = await getMonitor(api, accessToken, monitor.id);
    expect(saved).toMatchObject({ name: newName, intervalSeconds: 120 });

    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Monitors' }).click();
    await expect(monitorRow(page, newName)).toHaveCount(1);
    await expect(monitorRow(page, oldName)).toHaveCount(0);
  });

  flow('pauses and resumes a monitor and the list follows', async ({ api, page }) => {
    const { organization, project, accessToken } = await signedInWorkspace({ api, page }, 'pause');
    const name = uniqueName('Pausable');
    const monitor = await createMonitor(api, accessToken, project.id, { name, url: `${TARGET_URL}/ok` });
    const detailPath = `${MONITORS_PATH(organization.id, project.id)}/${monitor.id}`;
    const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });

    await page.goto(detailPath);
    await expect(heading(page, name)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(toast(page, 'Monitor paused')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toHaveCount(0);
    await expect(statusBadge(page, 'Paused')).toBeVisible();
    expect((await getMonitor(api, accessToken, monitor.id)).state.status).toBe('PAUSED');

    await breadcrumb.getByRole('link', { name: 'Monitors' }).click();
    await expect(monitorRow(page, name)).toContainText('Paused');
    const filter = page.getByRole('group', { name: 'Filter by status' });
    await expect(filter.getByRole('button', { name: /^1 Paused$/ })).toBeVisible();

    await monitorRow(page, name).getByRole('link', { name, exact: true }).click();
    await expect(heading(page, name)).toBeVisible();
    await page.getByRole('button', { name: 'Resume', exact: true }).click();
    await expect(toast(page, 'Monitor resumed')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Resume', exact: true })).toHaveCount(0);
    expect((await getMonitor(api, accessToken, monitor.id)).state.status).not.toBe('PAUSED');

    await breadcrumb.getByRole('link', { name: 'Monitors' }).click();
    await expect(monitorRow(page, name)).toHaveCount(1);
    await expect(monitorRow(page, name)).not.toContainText('Paused');
    await expect(filter.getByRole('button', { name: /^0 Paused$/ })).toBeVisible();
  });

  flow('deleting a monitor asks for confirmation and removes it from the list', async ({ api, page }) => {
    const { organization, project, accessToken } = await signedInWorkspace({ api, page }, 'delete');
    const name = uniqueName('Doomed');
    const monitor = await createMonitor(api, accessToken, project.id, { name, url: `${TARGET_URL}/ok` });

    await page.goto(`${MONITORS_PATH(organization.id, project.id)}/${monitor.id}`);
    await expect(heading(page, name)).toBeVisible();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete monitor?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(heading(page, name)).toBeVisible();
    expect(await listMonitors(api, accessToken, project.id)).toHaveLength(1);

    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await dialog.getByRole('button', { name: 'Delete monitor', exact: true }).click();
    await expect(toast(page, 'Monitor deleted')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${MONITORS_PATH(organization.id, project.id)}$`));
    await expect(heading(page, 'Monitors')).toBeVisible();
    await expect(monitorRow(page, name)).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 2, name: 'No monitors yet' })).toBeVisible();
    expect(await listMonitors(api, accessToken, project.id)).toEqual([]);
  });

  flow('the list shows every state and filters by status and by name, and keeps the filters on reload', async ({
    api,
    page,
  }) => {
    flow.setTimeout(240_000);
    const { organization, project, accessToken } = await signedInWorkspace({ api, page }, 'states');
    const names = {
      up: uniqueName('Payments API'),
      degraded: uniqueName('Search service'),
      down: uniqueName('Webhooks relay'),
      paused: uniqueName('Email gateway'),
    };
    // One check is enough to leave PENDING in each of them; the slow one answers above its degraded threshold
    const up = await createMonitor(api, accessToken, project.id, {
      name: names.up,
      url: `${TARGET_URL}/ok`,
      recoveryThreshold: 1,
    });
    const degraded = await createMonitor(api, accessToken, project.id, {
      name: names.degraded,
      url: `${TARGET_URL}/slow?ms=1200`,
      degradedThresholdMs: 500,
      recoveryThreshold: 1,
    });
    const down = await createMonitor(api, accessToken, project.id, {
      name: names.down,
      url: `${TARGET_URL}/fail`,
      failureThreshold: 1,
    });
    const paused = await createMonitor(api, accessToken, project.id, { name: names.paused, url: `${TARGET_URL}/ok` });
    await pauseMonitor(api, accessToken, paused.id);
    await Promise.all([
      waitForStatus(api, accessToken, up.id, 'UP'),
      waitForStatus(api, accessToken, degraded.id, 'DEGRADED'),
      waitForStatus(api, accessToken, down.id, 'DOWN'),
    ]);

    await page.goto(MONITORS_PATH(organization.id, project.id));
    await expect(heading(page, 'Monitors')).toBeVisible();
    const filter = page.getByRole('group', { name: 'Filter by status' });
    const chips = ['Down', 'Degraded', 'Up', 'Paused', 'Pending'];
    await expect(filter.getByRole('button')).toHaveText(chips.map((label) => new RegExp(`${label}$`)));
    const counts: Record<string, number> = { Down: 1, Degraded: 1, Up: 1, Paused: 1, Pending: 0 };
    for (const label of chips) {
      await expect(filter.getByRole('button', { name: `${counts[label]} ${label}`, exact: true })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
    }

    // Every row says its state and what the target answered
    await expect(monitorRow(page, names.up)).toContainText('Up');
    await expect(monitorRow(page, names.up)).toContainText('200');
    await expect(monitorRow(page, names.degraded)).toContainText('Degraded');
    await expect(monitorRow(page, names.down)).toContainText('Down');
    await expect(monitorRow(page, names.down)).toContainText('500');
    await expect(monitorRow(page, names.paused)).toContainText('Paused');

    // A card filters by status, goes to the query and survives a reload
    const downChip = filter.getByRole('button', { name: '1 Down', exact: true });
    await downChip.click();
    await expect(downChip).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(/[?&]status=DOWN(&|$)/);
    await expect(monitorRow(page, names.down)).toHaveCount(1);
    await expect(monitorRow(page, names.up)).toHaveCount(0);
    await page.reload();
    await expect(heading(page, 'Monitors')).toBeVisible();
    await expect(filter.getByRole('button', { name: '1 Down', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(monitorRow(page, names.down)).toHaveCount(1);
    await expect(monitorRow(page, names.paused)).toHaveCount(0);

    // Pressing the active card removes the filter
    await filter.getByRole('button', { name: '1 Down', exact: true }).click();
    await expect(filter.getByRole('button', { name: '1 Down', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect(page).not.toHaveURL(/status=/);
    await expect(monitorRow(page, names.up)).toHaveCount(1);

    // The search is by name and also goes to the query
    await page.getByRole('searchbox', { name: 'Search by name' }).fill('Search service');
    await expect(page).toHaveURL(/[?&]q=Search/);
    await expect(monitorRow(page, names.degraded)).toHaveCount(1);
    await expect(monitorRow(page, names.up)).toHaveCount(0);

    await page.getByRole('searchbox', { name: 'Search by name' }).fill('no monitor is called this');
    await expect(page.getByText('No monitors match these filters.')).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await expect(page.getByText('No monitors match these filters.')).toBeHidden();
    await expect(monitorRow(page, names.up)).toHaveCount(1);
    await expect(monitorRow(page, names.paused)).toHaveCount(1);
  });

  flow('a monitor that is not in the project of the URL, or does not exist, is not found', async ({ api, page }) => {
    const { organization, project, accessToken } = await signedInWorkspace({ api, page }, 'notfound');
    const monitor = await createMonitor(api, accessToken, project.id, {
      name: uniqueName('Elsewhere'),
      url: `${TARGET_URL}/ok`,
    });
    const otherProject = await (
      await api.post(`/api/v1/organizations/${organization.id}/projects`, {
        data: { name: uniqueName('Other') },
        headers: { Authorization: `Bearer ${accessToken}` },
      })
    ).json();

    await page.goto(`${MONITORS_PATH(organization.id, otherProject.id)}/${monitor.id}`);
    await expect(page.getByText('Monitor not found')).toBeVisible();
    await page.goto(`${MONITORS_PATH(organization.id, project.id)}/00000000-0000-7000-8000-000000000000`);
    await expect(page.getByText('Monitor not found')).toBeVisible();
  });

  flow('the name and the URL of a monitor are shown as text', async ({ api, page }) => {
    const hostile = '<img src=x onerror=alert(1)>';
    const { organization, project, accessToken } = await signedInWorkspace({ api, page }, 'xssmonitor');
    const monitor = await createMonitor(api, accessToken, project.id, {
      name: hostile,
      url: `${TARGET_URL}/ok?q=%3Cscript%3Ealert(2)%3C/script%3E`,
    });
    const dialogs: string[] = [];
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });

    await page.goto(MONITORS_PATH(organization.id, project.id));
    await expect(monitorRow(page, hostile)).toHaveCount(1);
    await page.goto(`${MONITORS_PATH(organization.id, project.id)}/${monitor.id}`);
    await expect(heading(page, hostile)).toBeVisible();
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    await expect(page.locator('script', { hasText: 'alert(2)' })).toHaveCount(0);
    expect(dialogs).toEqual([]);
  });
});

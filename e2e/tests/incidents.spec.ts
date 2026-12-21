import type { Page } from '@playwright/test';
import {
  Account,
  IncidentView,
  acknowledgeIncident,
  addMember,
  createFailingMonitor,
  createOrganization,
  createProject,
  createWorkspace,
  listIncidents,
  login,
  newApi,
  pauseMonitors,
  resolveIncidentByPausing,
  uniqueName,
  waitForOpenIncident,
} from '../support/api';
import { expect, flow, heading } from '../support/fixtures';
import {
  collectAxe,
  expectNoHorizontalOverflow,
  expectSignedIn,
  incidentRow,
  incidentsPath,
  monitorsPath,
  openVisitor,
  signIn,
} from '../support/ui';

// The incidents of OW-054 against the real engine: three monitors that fail open three incidents (one stays open, one is
// acknowledged, one is resolved by pausing its monitor) and a second organization has four more, active ones. They are
// made once for the file (the first check of a monitor takes under 30 s, and the incident opens right after it), and the
// tests only read: the one that changes an incident is the journey of the demo.

const NOTE = 'Looking into it with the provider';

interface Shared {
  owner: Account;
  ownerToken: string;
  member: Account;
  viewer: Account;
  viewerToken: string;
  organization: { id: string; name: string };
  alpha: { id: string; name: string };
  beta: { id: string; name: string };
  open: IncidentView;
  acknowledged: IncidentView;
  resolved: IncidentView;
  /** A second organization of the owner with four active incidents in one project. */
  gamma: { organization: { id: string; name: string }; project: { id: string; name: string }; incidents: IncidentView[] };
  monitorIds: string[];
}

let shared: Shared;

flow.describe.configure({ mode: 'serial' });

flow.beforeAll(async () => {
  flow.setTimeout(240_000);
  const api = await newApi();
  try {
    const workspace = await createWorkspace(api, {
      label: 'incidents',
      organizationName: uniqueName('Incidents org'),
      projectName: uniqueName('Alpha'),
    });
    const ownerToken = await login(api, workspace.account);
    const organization = workspace.organization;
    const alpha = workspace.project;
    const beta = await createProject(api, ownerToken, organization.id, uniqueName('Beta'));
    const gammaOrganization = await createOrganization(api, ownerToken, uniqueName('Gamma org'));
    const gammaProject = await createProject(api, ownerToken, gammaOrganization.id, uniqueName('Gamma'));

    const openMonitor = await createFailingMonitor(api, ownerToken, alpha.id, uniqueName('Open API'));
    const acknowledgedMonitor = await createFailingMonitor(api, ownerToken, alpha.id, uniqueName('Acknowledged API'));
    const resolvedMonitor = await createFailingMonitor(api, ownerToken, beta.id, uniqueName('Resolved API'));
    const gammaMonitors = [];
    for (let index = 1; index <= 4; index += 1) {
      gammaMonitors.push(await createFailingMonitor(api, ownerToken, gammaProject.id, uniqueName(`Gamma API ${index}`)));
    }
    const member = await addMember(api, ownerToken, organization.id, 'MEMBER');
    const viewer = await addMember(api, ownerToken, organization.id, 'VIEWER');

    const [open, acknowledged, resolved, ...gammaIncidents] = await Promise.all([
      waitForOpenIncident(api, ownerToken, organization.id, openMonitor.id),
      waitForOpenIncident(api, ownerToken, organization.id, acknowledgedMonitor.id),
      waitForOpenIncident(api, ownerToken, organization.id, resolvedMonitor.id),
      ...gammaMonitors.map((monitor) => waitForOpenIncident(api, ownerToken, gammaOrganization.id, monitor.id)),
    ]);
    await acknowledgeIncident(api, ownerToken, acknowledged.id, NOTE);
    await resolveIncidentByPausing(api, ownerToken, resolved);

    shared = {
      owner: workspace.account,
      ownerToken,
      member,
      viewer,
      viewerToken: await login(api, viewer),
      organization,
      alpha,
      beta,
      open,
      acknowledged,
      resolved,
      gamma: { organization: gammaOrganization, project: gammaProject, incidents: gammaIncidents },
      monitorIds: [openMonitor.id, acknowledgedMonitor.id, resolvedMonitor.id, ...gammaMonitors.map((monitor) => monitor.id)],
    };
  } finally {
    await api.dispose();
  }
});

flow.afterAll(async () => {
  if (!shared) {
    return;
  }
  const api = await newApi();
  try {
    await pauseMonitors(api, shared.ownerToken, shared.monitorIds.map((id) => ({ id })));
  } finally {
    await api.dispose();
  }
});

async function signedInOwner(page: Page): Promise<void> {
  await signIn(page, shared.owner);
  await expectSignedIn(page);
}

const incidentPath = (incident: IncidentView) => incidentsPath(incident.organizationId, `/${incident.id}`);

flow.describe('incidents', () => {
  flow('the list shows every incident with its columns, in the order of the API', async ({ api, page }) => {
    await signedInOwner(page);
    await page.goto(incidentsPath(shared.organization.id));
    await expect(heading(page, 'Incidents')).toBeVisible();

    const table = page.getByRole('table', { name: 'Incidents', exact: true });
    await expect(table.getByRole('columnheader')).toContainText(['Status', 'Monitor', 'Project', 'Cause', 'Opened', 'Duration']);
    await expect(table.getByRole('row')).toHaveCount(4);

    // The order is the one the API gives: opened last first
    const expected = (await listIncidents(api, shared.ownerToken, shared.organization.id)).map((incident) => incident.monitorName);
    expect(expected).toHaveLength(3);
    await expect(table.getByRole('link')).toHaveText(expected);

    const open = incidentRow(page, shared.open.monitorName);
    await expect(open).toContainText('Open');
    await expect(open).toContainText(shared.alpha.name);
    await expect(open).toContainText('UNEXPECTED_STATUS');
    await expect(open).toContainText('500');
    await expect(incidentRow(page, shared.acknowledged.monitorName)).toContainText('Acknowledged');
    // The project is resolved in the client from the list of projects
    const resolved = incidentRow(page, shared.resolved.monitorName);
    await expect(resolved).toContainText('Resolved');
    await expect(resolved).toContainText(shared.beta.name);

    // Each monitor name leads to its incident, and the Incidents tab of the shell is the one that is active
    await open.getByRole('link', { name: shared.open.monitorName, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${incidentPath(shared.open)}$`));
  });

  flow('filters by status and project, keeps them in the query and clears them', async ({ page }) => {
    await signedInOwner(page);
    await page.goto(incidentsPath(shared.organization.id));
    await expect(heading(page, 'Incidents')).toBeVisible();

    const filter = page.getByRole('group', { name: 'Filter by status' });
    const all = filter.getByRole('button', { name: 'All', exact: true });
    const active = filter.getByRole('button', { name: 'Active', exact: true });
    const resolvedFilter = filter.getByRole('button', { name: 'Resolved', exact: true });
    const clear = page.getByRole('button', { name: 'Clear filters', exact: true });
    await expect(filter.getByRole('button')).toHaveText(['All', 'Active', 'Resolved']);
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await expect(clear).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Project', exact: true })).toContainText('All projects');

    // Active: the open one and the acknowledged one
    await active.click();
    await expect(active).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(/[?&]status=active(&|$)/);
    await expect(incidentRow(page, shared.open.monitorName)).toHaveCount(1);
    await expect(incidentRow(page, shared.acknowledged.monitorName)).toHaveCount(1);
    await expect(incidentRow(page, shared.resolved.monitorName)).toHaveCount(0);
    await expect(clear).toBeVisible();
    await page.reload();
    await expect(heading(page, 'Incidents')).toBeVisible();
    await expect(active).toHaveAttribute('aria-pressed', 'true');
    await expect(incidentRow(page, shared.resolved.monitorName)).toHaveCount(0);

    // Resolved: only the one that the pause closed
    await resolvedFilter.click();
    await expect(page).toHaveURL(/[?&]status=resolved(&|$)/);
    await expect(incidentRow(page, shared.resolved.monitorName)).toHaveCount(1);
    await expect(incidentRow(page, shared.open.monitorName)).toHaveCount(0);

    // All writes no status at all
    await all.click();
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    await expect(page).not.toHaveURL(/status=/);
    await expect(incidentRow(page, shared.open.monitorName)).toHaveCount(1);
    await expect(clear).toHaveCount(0);

    // The project, alone and together with the status
    await page.getByRole('combobox', { name: 'Project', exact: true }).selectOption({ label: shared.beta.name });
    await expect(page).toHaveURL(new RegExp(`[?&]projectId=${shared.beta.id}(&|$)`));
    await expect(incidentRow(page, shared.resolved.monitorName)).toHaveCount(1);
    await expect(incidentRow(page, shared.open.monitorName)).toHaveCount(0);
    await active.click();
    await expect(page.getByText('No incidents match these filters.')).toBeVisible();
    await expect(incidentRow(page, shared.resolved.monitorName)).toHaveCount(0);
    await expect(incidentRow(page, shared.open.monitorName)).toHaveCount(0);

    await clear.click();
    await expect(page.getByText('No incidents match these filters.')).toBeHidden();
    await expect(page).not.toHaveURL(/[?&](status|projectId)=/);
    await expect(incidentRow(page, shared.open.monitorName)).toHaveCount(1);
    await expect(incidentRow(page, shared.resolved.monitorName)).toHaveCount(1);
  });

  flow('the list of monitors warns about the active incidents and the detail leads to the history', async ({ page }) => {
    await signedInOwner(page);
    const base = monitorsPath(shared.organization.id, shared.alpha.id);
    await page.goto(base);
    await expect(heading(page, 'Monitors')).toBeVisible();

    // One notice per active incident of the project (the third one, the resolved, is in another project)
    await expect(page.getByText(`${shared.open.monitorName} is down.`)).toBeVisible();
    await expect(page.getByText(`${shared.acknowledged.monitorName} is down.`)).toBeVisible();
    await expect(page.getByText(/Incident open since .+/)).toBeVisible();
    await expect(page.getByText(/Incident acknowledged by .+ at .+, opened .+/)).toBeVisible();
    const viewLinks = page.getByRole('link', { name: 'View incident', exact: true });
    await expect(viewLinks).toHaveCount(2);
    const hrefs = await viewLinks.evaluateAll((links) => links.map((link) => link.getAttribute('href')));
    expect(hrefs.sort()).toEqual([incidentPath(shared.open), incidentPath(shared.acknowledged)].sort());
    await expect(page.getByRole('link', { name: 'View all active incidents', exact: true })).toHaveCount(0);

    // The detail of the monitor with the open incident
    await page.getByRole('link', { name: shared.open.monitorName, exact: true }).click();
    await expect(heading(page, shared.open.monitorName)).toBeVisible();
    await expect(page.getByText('Active incident, open.')).toBeVisible();
    await expect(page.getByText(/Opened .+cause UNEXPECTED_STATUS\./)).toBeVisible();
    await page.getByRole('link', { name: 'View incident', exact: true }).click();
    await expect(heading(page, `${shared.open.monitorName} is down`)).toBeVisible();
    await page.goBack();

    // The history of the monitor: the list of its incidents only
    await page.getByRole('link', { name: 'Incident history', exact: true }).click();
    await expect(heading(page, 'Incidents')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`[?&]monitorId=${shared.open.monitorId}(&|$)`));
    await expect(page.getByText(`Showing the incidents of ${shared.open.monitorName}.`)).toBeVisible();
    await expect(incidentRow(page, shared.open.monitorName)).toHaveCount(1);
    await expect(incidentRow(page, shared.acknowledged.monitorName)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Clear filters', exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText(`Showing the incidents of ${shared.open.monitorName}.`)).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await expect(page.getByText(/^Showing the incidents of/)).toHaveCount(0);
    await expect(incidentRow(page, shared.acknowledged.monitorName)).toHaveCount(1);
  });

  flow('the detail of a monitor shows the acknowledgement, and a resolved incident leaves no notice', async ({ page }) => {
    await signedInOwner(page);
    await page.goto(monitorsPath(shared.organization.id, shared.alpha.id, `/${shared.acknowledged.monitorId}`));
    await expect(heading(page, shared.acknowledged.monitorName)).toBeVisible();
    await expect(page.getByText('Active incident, acknowledged.')).toBeVisible();
    await expect(page.getByText(new RegExp(`Acknowledged by ${shared.owner.displayName} at .+`))).toBeVisible();

    await page.goto(monitorsPath(shared.organization.id, shared.beta.id, `/${shared.resolved.monitorId}`));
    await expect(heading(page, shared.resolved.monitorName)).toBeVisible();
    // The history is for every incident, active or not
    await expect(page.getByRole('link', { name: 'Incident history', exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect(page.getByText(/^Active incident/)).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'View incident', exact: true })).toHaveCount(0);
  });

  flow('more than three active incidents of a project collapse into a link to the list', async ({ page }) => {
    await signedInOwner(page);
    await page.goto(monitorsPath(shared.gamma.organization.id, shared.gamma.project.id));
    await expect(heading(page, 'Monitors')).toBeVisible();
    await expect(page.getByRole('link', { name: 'View incident', exact: true })).toHaveCount(3);
    const all = page.getByRole('link', { name: 'View all active incidents', exact: true });
    await expect(all).toBeVisible();

    await all.click();
    await expect(heading(page, 'Incidents')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`[?&]status=active(&|$)`));
    await expect(page).toHaveURL(new RegExp(`[?&]projectId=${shared.gamma.project.id}(&|$)`));
    await expect(page.getByRole('group', { name: 'Filter by status' }).getByRole('button', { name: 'Active', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByRole('table', { name: 'Incidents', exact: true }).getByRole('row')).toHaveCount(5);
  });

  flow('the detail tells the story of an open, an acknowledged and a resolved incident', async ({ page }) => {
    await signedInOwner(page);

    // Open: the timeline has its opening only, and the owner can acknowledge
    await page.goto(incidentPath(shared.open));
    await expect(heading(page, `${shared.open.monitorName} is down`)).toBeVisible();
    const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
    await expect(breadcrumb.getByRole('link', { name: 'Incidents', exact: true })).toBeVisible();
    await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText('Incident');
    await expect(page.getByText(/Opened .+ · .+ so far/)).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Timeline', exact: true })).toBeVisible();
    await expect(page.getByText('by OpsWatch')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Acknowledge', exact: true })).toBeVisible();
    await expect(page.getByText('0 / 500')).toBeVisible();
    await page.getByLabel('Note', { exact: true }).fill('abc');
    await expect(page.getByText('3 / 500')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Acknowledge incident', exact: true })).toBeVisible();
    const details = page.getByRole('heading', { level: 2, name: 'Details', exact: true });
    await expect(details).toBeVisible();
    await expect(page.getByText('none, no response')).toHaveCount(0);
    await expect(page.getByText('not yet')).toHaveCount(2);
    await expect(page.getByRole('main').getByRole('link', { name: shared.open.monitorName, exact: true })).toBeVisible();
    await expect(page.getByRole('main')).toContainText(shared.alpha.name);

    // Acknowledged: who, when, the note, and what closes it
    await page.goto(incidentPath(shared.acknowledged));
    await expect(heading(page, `${shared.acknowledged.monitorName} is down`)).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Acknowledged', exact: true })).toBeVisible();
    await expect(page.getByText(`${shared.owner.displayName} acknowledged this incident at`)).toBeVisible();
    await expect(page.getByText(/There is no manual resolve\. The incident closes by itself after \d+ good checks in a row, or when the monitor is paused\./)).toBeVisible();
    await expect(page.locator('blockquote').filter({ hasText: NOTE })).toHaveText(NOTE);
    await expect(page.getByRole('button', { name: 'Acknowledge incident', exact: true })).toHaveCount(0);

    // Resolved: by the pause, with the closing of the timeline
    await page.goto(incidentPath(shared.resolved));
    await expect(heading(page, `${shared.resolved.monitorName} was down`)).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Resolved', exact: true })).toBeVisible();
    await expect(page.getByText('The monitor was paused.')).toBeVisible();
    await expect(page.getByText(/Opened .+ · lasted .+/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Acknowledge incident', exact: true })).toHaveCount(0);
  });

  flow('a viewer can read the incidents but not acknowledge them, and a member can', async ({ api, page, browser }, testInfo) => {
    await signIn(page, shared.viewer);
    await expectSignedIn(page);
    await page.goto(incidentPath(shared.open));
    await expect(heading(page, `${shared.open.monitorName} is down`)).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Open', exact: true })).toBeVisible();
    await expect(page.getByText('Nobody has acknowledged this incident yet.')).toBeVisible();
    await expect(page.getByLabel('Note', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Acknowledge incident', exact: true })).toHaveCount(0);
    await page.goto(incidentsPath(shared.organization.id));
    await expect(heading(page, 'Incidents')).toBeVisible();
    await expect(incidentRow(page, shared.open.monitorName)).toHaveCount(1);
    // The API keeps saying no to what the interface does not show
    const denied = await api.post(`/api/v1/incidents/${shared.open.id}/acknowledge`, {
      headers: { Authorization: `Bearer ${shared.viewerToken}` },
    });
    expect(denied.status(), 'viewer acknowledges').toBe(403);

    // A member has the permission: it sees the form (and does not use it, the incident stays open for the other tests)
    const { context: other, page: memberPage, diagnostics } = await openVisitor(browser, testInfo);
    try {
      await signIn(memberPage, shared.member);
      await expectSignedIn(memberPage);
      await memberPage.goto(incidentPath(shared.open));
      await expect(memberPage.getByRole('heading', { level: 2, name: 'Acknowledge', exact: true })).toBeVisible();
      await expect(memberPage.getByRole('button', { name: 'Acknowledge incident', exact: true })).toBeVisible();
      diagnostics.assertClean();
    } finally {
      await other.close();
    }
  });

  flow('an incident that does not exist, or is not of the organization of the URL, is not found', async ({ page }) => {
    await signedInOwner(page);
    await page.goto(incidentsPath(shared.organization.id, '/00000000-0000-7000-8000-000000000000'));
    await expect(page.getByText('Incident not found')).toBeVisible();
    // An incident of the first organization under the URL of the second one
    await page.goto(incidentsPath(shared.gamma.organization.id, `/${shared.open.id}`));
    await expect(page.getByText('Incident not found')).toBeVisible();
  });

  flow('an organization without incidents says so', async ({ api, page }) => {
    const empty = await createWorkspace(api, { label: 'noincidents' });
    await signIn(page, empty.account);
    await expectSignedIn(page);
    await page.goto(incidentsPath(empty.organization.id));
    await expect(page.getByRole('heading', { level: 2, name: 'No incidents yet' })).toBeVisible();
    await expect(page.getByText('No incidents match these filters.')).toHaveCount(0);
  });

  flow('the pages have no serious axe violations in light and dark, and do not scroll sideways', async ({ page }) => {
    flow.setTimeout(180_000);
    await signedInOwner(page);
    const pages: Array<{ path: string; h1: string }> = [
      { path: incidentsPath(shared.organization.id), h1: 'Incidents' },
      { path: incidentsPath(shared.organization.id, '?status=active'), h1: 'Incidents' },
      { path: incidentPath(shared.open), h1: `${shared.open.monitorName} is down` },
      { path: incidentPath(shared.acknowledged), h1: `${shared.acknowledged.monitorName} is down` },
      { path: incidentPath(shared.resolved), h1: `${shared.resolved.monitorName} was down` },
      { path: monitorsPath(shared.organization.id, shared.alpha.id), h1: 'Monitors' },
      { path: monitorsPath(shared.organization.id, shared.alpha.id, `/${shared.open.monitorId}`), h1: shared.open.monitorName },
    ];

    const failures: string[] = [];
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      for (const { path, h1 } of pages) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1, name: h1, exact: true })).toBeVisible();
        await page.waitForLoadState('networkidle');
        await collectAxe(page, `${path.replaceAll(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id')} (${colorScheme})`, failures);
        await expectNoHorizontalOverflow(page);
      }
    }
    expect(failures, 'pages with serious or critical axe violations').toEqual([]);
  });
});

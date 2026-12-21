import type { Page } from '@playwright/test';
import { getIncident, listIncidents, login, newAccount, uniqueName } from '../support/api';
import { TARGET_URL } from '../support/env';
import { expect, flow, heading } from '../support/fixtures';
import { VERIFY_SUBJECT, tokenOf, waitForEmail } from '../support/mailpit';
import { fillField, fillLogin, fragmentOf, toast } from '../support/ui';

// The journey of the demo, by the interface and nothing else: a person registers, verifies the email, creates an
// organization, a project and a monitor that fails, sees the incident the engine opens, acknowledges it with a note,
// and pauses the monitor, which resolves it. The engine and the target (scripts/target-server.mjs, `/fail`) are real.
// A new monitor takes its first check under 30 s later, and the pages reload themselves every 30 s: what waits for the
// incident gets up to 100 s.

const INCIDENT_TIMEOUT = 100_000;
const HOSTILE_NOTE = '<img src=x onerror=alert(1)>';

flow.describe('journey of the demo', () => {
  flow('registers, creates a monitor that fails, acknowledges its incident and resolves it by pausing', async ({
    api,
    page,
  }) => {
    flow.setTimeout(240_000);
    const account = newAccount('demo');
    const organizationName = uniqueName('Demo org');
    const projectName = uniqueName('Demo project');
    const monitorName = uniqueName('Checkout API');
    const dialogs: string[] = [];
    page.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });

    // Register and verify through the email
    await page.goto('/register');
    await expect(heading(page, 'Create your account')).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill(account.displayName);
    await page.getByLabel('Email', { exact: true }).fill(account.email);
    await page.getByLabel('Password', { exact: true }).fill(account.password);
    await page.getByRole('button', { name: 'Create account', exact: true }).click();
    await expect(heading(page, 'Check your email')).toBeVisible();
    const verification = tokenOf(await waitForEmail(account.email, VERIFY_SUBJECT));
    await page.goto(`/verify-email#token=${verification}`);
    await expect(heading(page, 'Email verified')).toBeVisible();
    await page.getByRole('link', { name: 'Sign in', exact: true }).click();
    await fillLogin(page, account);
    await expect(heading(page, 'No organizations yet')).toBeVisible();

    // An organization and a project
    await page.getByRole('link', { name: 'New organization', exact: true }).first().click();
    await expect(heading(page, 'New organization')).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill(organizationName);
    await page.getByRole('button', { name: 'Create organization', exact: true }).click();
    await expect(toast(page, 'Organization created')).toBeVisible();
    await expect(heading(page, 'New project')).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill(projectName);
    await page.getByRole('button', { name: 'Create project', exact: true }).click();
    await expect(toast(page, 'Project created')).toBeVisible();
    await expect(heading(page, 'Monitors')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'No monitors yet' })).toBeVisible();

    // A monitor that the target answers with a 500 on every check, down after the first one
    await page.getByRole('link', { name: 'New monitor', exact: true }).first().click();
    await expect(heading(page, 'New monitor')).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill(monitorName);
    await page.getByLabel('URL', { exact: true }).fill(`${TARGET_URL}/fail`);
    await fillField(page, 'Interval', '30');
    await fillField(page, 'Down after', '1');
    await page.getByRole('button', { name: 'Create monitor', exact: true }).click();
    await expect(toast(page, 'Monitor created')).toBeVisible();
    await expect(heading(page, monitorName)).toBeVisible();
    const monitorUrl = page.url();

    // The engine takes the check, opens the incident, and the detail of the monitor reloads itself and warns about it
    await expect(page.getByText('Active incident, open.')).toBeVisible({ timeout: INCIDENT_TIMEOUT });
    await expect(page.getByText(/Opened [\d:]+.*cause UNEXPECTED_STATUS\./)).toBeVisible();
    await page.getByRole('link', { name: 'View incident', exact: true }).click();

    // The incident, open
    await expect(heading(page, `${monitorName} is down`)).toBeVisible();
    await expect(page).toHaveURL(/\/orgs\/[0-9a-f-]{36}\/incidents\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Incidents', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Timeline', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Acknowledge', exact: true })).toBeVisible();

    // Acknowledged with a note that is hostile: it shows as text, nothing runs
    const note = page.getByLabel('Note', { exact: true });
    await note.fill(HOSTILE_NOTE);
    await expect(page.getByText(`${HOSTILE_NOTE.length} / 500`)).toBeVisible();
    await page.getByRole('button', { name: 'Acknowledge incident', exact: true }).click();
    await expect(toast(page, 'Incident acknowledged')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Acknowledged', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Acknowledge incident', exact: true })).toHaveCount(0);
    await expect(page.locator('blockquote').filter({ hasText: HOSTILE_NOTE })).toHaveText(HOSTILE_NOTE);
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    await expect(page.getByText(`${account.displayName} acknowledged this incident at`)).toBeVisible();
    expect(dialogs, 'no dialog opened by the note').toEqual([]);

    // Pausing the monitor resolves the incident: the notice of the monitor goes away
    await page.getByRole('main').getByRole('link', { name: monitorName, exact: true }).first().click();
    await expect(page).toHaveURL(monitorUrl);
    await expect(page.getByText('Active incident, acknowledged.')).toBeVisible();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(toast(page, 'Monitor paused')).toBeVisible();
    const accessToken = await login(api, account);
    const [incident] = await listIncidents(api, accessToken, await organizationIdOf(page));
    await expect
      .poll(async () => (await getIncident(api, accessToken, incident.id)).status, { timeout: 30_000 })
      .toBe('RESOLVED');
    await page.reload();
    await expect(heading(page, monitorName)).toBeVisible();
    await expect(page.getByText(/^Active incident/)).toHaveCount(0);

    // The history of the monitor leads to the incident, resolved by the pause
    await page.getByRole('link', { name: 'Incident history', exact: true }).click();
    await expect(heading(page, 'Incidents')).toBeVisible();
    await expect(page).toHaveURL(/\/orgs\/[0-9a-f-]{36}\/incidents\?.*monitorId=[0-9a-f-]{36}/);
    await expect(page.getByText(`Showing the incidents of ${monitorName}.`)).toBeVisible();
    const row = page.getByRole('table', { name: 'Incidents', exact: true }).getByRole('row').filter({ hasText: monitorName });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Resolved');
    await row.getByRole('link', { name: monitorName, exact: true }).click();
    await expect(heading(page, `${monitorName} was down`)).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Resolved', exact: true })).toBeVisible();
    await expect(page.getByText('The monitor was paused.')).toBeVisible();
    await expect(page.locator('blockquote').filter({ hasText: HOSTILE_NOTE })).toHaveText(HOSTILE_NOTE);
    expect(fragmentOf(page)).toBe('');
    expect(dialogs, 'no dialog opened at any point').toEqual([]);
  });
});

/** The id of the organization of the current URL (`/orgs/:orgId/...`). */
async function organizationIdOf(page: Page): Promise<string> {
  const match = /\/orgs\/([0-9a-f-]{36})\//.exec(page.url());
  if (!match) {
    throw new Error(`No organization in the URL ${page.url()}`);
  }
  return match[1];
}

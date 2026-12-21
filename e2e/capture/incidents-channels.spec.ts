import type { Page, TestInfo } from '@playwright/test';
import {
  ChannelView,
  IncidentView,
  acknowledgeIncident,
  confirmRecipient,
  createEmailChannel,
  createFailingMonitor,
  createOrganization,
  createProject,
  createWebhookChannel,
  createWorkspace,
  listDeliveries,
  login,
  newAccount,
  newApi,
  newRecipientAddress,
  pauseMonitors,
  register,
  resolveIncidentByPausing,
  verify,
  waitForOpenIncident,
} from '../support/api';
import { capture } from '../support/capture';
import { TARGET_PORT } from '../support/env';
import { Diagnostics, expect, heading, test } from '../support/fixtures';
import { RECIPIENT_CONFIRM_SUBJECT, confirmTokenOf, unsubscribeTokenOf, waitForEmail } from '../support/mailpit';
import { channelsPath, expectSignedIn, headingLike, incidentsPath, monitorsPath, openVisitor, signIn } from '../support/ui';

// Captures of OW-054 for the visual review (npm run gallery): the incidents, the notification channels and the public
// pages of the recipients. They go to e2e/gallery/<project>/<page>-<theme>.png, in light and dark, on the desktop
// (1440x900) and on an iPhone 15. Not part of the CI.
//
// All of it is real data, no routes are faked: the engine opens three incidents against the target (`/fail`) of a
// CharityLink organization, one stays open, one is acknowledged with a note and one is resolved by pausing its monitor.
// The channels are created first, so that the incidents leave their deliveries in them, and have recipients in the
// three states (confirmed, pending and unsubscribed).
//
// A test takes both themes in turn with `emulateMedia` on the same page, so each screen is built once. The check of CSP
// violations and console errors runs right before each capture (support/capture.ts).

const themes = ['light', 'dark'] as const;
const WEBHOOK_URL = `https://127.0.0.1:${TARGET_PORT}/hook`;

interface Shared {
  account: { email: string; password: string; displayName: string };
  ownerToken: string;
  organization: { id: string; name: string };
  donations: { id: string; name: string };
  open: IncidentView;
  acknowledged: IncidentView;
  resolved: IncidentView;
  email: ChannelView;
  webhook: ChannelView;
  /** The tokens of two recipients of another channel, one to confirm and one to unsubscribe from the public pages. */
  confirmToken: string;
  unsubscribeToken: string;
  monitorIds: string[];
}

let shared: Shared;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.setTimeout(300_000);
  const api = await newApi();
  try {
    const account = { ...newAccount('gallery-f4'), displayName: 'Ana Torres' };
    await register(api, account);
    await verify(api, account);
    const ownerToken = await login(api, account);
    const headers = { Authorization: `Bearer ${ownerToken}` };
    const organization = await createOrganization(api, ownerToken, 'CharityLink');
    const donations = await createProject(api, ownerToken, organization.id, 'Donations platform');
    const volunteers = await createProject(api, ownerToken, organization.id, 'Volunteer portal');

    // The channels first: the incidents that open next leave their deliveries in them
    const confirmed = newRecipientAddress('ana');
    const pending = newRecipientAddress('sam');
    const optedOut = newRecipientAddress('lee');
    const email = await createEmailChannel(api, ownerToken, organization.id, {
      name: 'On-call engineers',
      recipients: [confirmed, pending, optedOut],
    });
    await confirmRecipient(api, confirmTokenOf(await waitForEmail(confirmed, RECIPIENT_CONFIRM_SUBJECT)));
    const optedOutEmail = await waitForEmail(optedOut, RECIPIENT_CONFIRM_SUBJECT);
    await confirmRecipient(api, confirmTokenOf(optedOutEmail));
    const unsubscribed = await api.post('/api/v1/notification-recipients/unsubscribe', {
      data: { token: unsubscribeTokenOf(optedOutEmail) },
    });
    expect(unsubscribed.status(), 'unsubscribe').toBe(204);
    const webhook = await createWebhookChannel(api, ownerToken, organization.id, {
      name: 'Slack bridge',
      url: WEBHOOK_URL,
      projectId: donations.id,
    });
    const paused = await createWebhookChannel(api, ownerToken, organization.id, { name: 'Pager (paused)', url: WEBHOOK_URL });
    const disable = await api.patch(`/api/v1/notification-channels/${paused.id}`, { data: { enabled: false }, headers });
    expect(disable.status(), 'disable channel').toBe(200);

    // The tokens that the public pages open, from the emails of one more channel
    const toConfirm = newRecipientAddress('confirm');
    const toUnsubscribe = newRecipientAddress('unsubscribe');
    await createEmailChannel(api, ownerToken, organization.id, {
      name: 'Status page watchers',
      recipients: [toConfirm, toUnsubscribe],
    });
    const confirmToken = confirmTokenOf(await waitForEmail(toConfirm, RECIPIENT_CONFIRM_SUBJECT));
    const unsubscribeToken = unsubscribeTokenOf(await waitForEmail(toUnsubscribe, RECIPIENT_CONFIRM_SUBJECT));

    const open = await createFailingMonitor(api, ownerToken, donations.id, 'Payments API');
    const acknowledged = await createFailingMonitor(api, ownerToken, donations.id, 'Search service');
    const resolved = await createFailingMonitor(api, ownerToken, volunteers.id, 'Donor portal');
    const [openIncident, acknowledgedIncident, resolvedIncident] = await Promise.all([
      waitForOpenIncident(api, ownerToken, organization.id, open.id),
      waitForOpenIncident(api, ownerToken, organization.id, acknowledged.id),
      waitForOpenIncident(api, ownerToken, organization.id, resolved.id),
    ]);
    await acknowledgeIncident(api, ownerToken, acknowledgedIncident.id, 'Investigating with the payment provider');
    await resolveIncidentByPausing(api, ownerToken, resolvedIncident);

    // A test notice, and the email deliveries of the incidents settled as sent: the opening of three and the closing of one
    const sendTest = await api.post(`/api/v1/notification-channels/${email.id}/test`, { headers });
    expect(sendTest.status(), 'send test').toBe(202);
    await expect
      .poll(async () => (await listDeliveries(api, ownerToken, email.id)).filter((delivery) => delivery.status === 'SENT').length, {
        timeout: 60_000,
      })
      .toBeGreaterThanOrEqual(3);

    shared = {
      account,
      ownerToken,
      organization,
      donations,
      open: openIncident,
      acknowledged: acknowledgedIncident,
      resolved: resolvedIncident,
      email,
      webhook,
      confirmToken,
      unsubscribeToken,
      monitorIds: [open.id, acknowledged.id, resolved.id],
    };
  } finally {
    await api.dispose();
  }
});

test.afterAll(async () => {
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

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

/** What a theme change repaints first: the ink of the title (or of the body) and the background of the page. */
async function paintOf(page: Page): Promise<string> {
  return page.evaluate(() => {
    const ink = getComputedStyle(document.querySelector('h1') ?? document.body).color;
    return `${ink} on ${getComputedStyle(document.body).backgroundColor}`;
  });
}

/**
 * Changes the color scheme of the page that is already on screen and waits until it is painted. WebKit applies the
 * new colors to the computed styles but repaints part of the page later (the title, the labels and the icons keep the
 * ink of the other theme in a capture taken at once), so: wait for the computed colors to change, force a full repaint
 * by hiding and showing the root (the `hidden` attribute is not inline style, so the CSP lets it be), and wait for two
 * frames.
 */
async function switchTheme(page: Page, theme: (typeof themes)[number]): Promise<void> {
  const before = await paintOf(page);
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  // The first theme of a test is the one the page already has: only a change has to be waited for
  await expect.poll(() => paintOf(page), { message: `the colors of the ${theme} theme`, timeout: 5_000 }).not.toBe(before).catch(() => undefined);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const root = document.documentElement;
        root.hidden = true;
        void root.offsetHeight;
        root.hidden = false;
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

/** The screen as it is now, in light and in dark. */
async function shot(page: Page, diagnostics: Diagnostics, testInfo: TestInfo, name: string): Promise<void> {
  for (const theme of themes) {
    await switchTheme(page, theme);
    await capture(page, diagnostics, testInfo.project.name, name, theme);
  }
}

async function open(page: Page, path: string, heading1: string | RegExp): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: heading1, exact: typeof heading1 === 'string' })).toBeVisible();
}

async function signedIn(page: Page): Promise<void> {
  await signIn(page, shared.account);
  await expectSignedIn(page);
}

const incidentPath = (incident: IncidentView) => incidentsPath(shared.organization.id, `/${incident.id}`);
const channelPath = (channel: ChannelView, suffix = '') => channelsPath(shared.organization.id, `/${channel.id}${suffix}`);

test.describe('gallery of the incidents', () => {
  test('the list, all and active', async ({ page, diagnostics }, testInfo) => {
    await signedIn(page);
    await open(page, incidentsPath(shared.organization.id), 'Incidents');
    await expect(page.getByRole('table', { name: 'Incidents', exact: true }).getByRole('row')).toHaveCount(4);
    await shot(page, diagnostics, testInfo, 'incidents');

    await open(page, incidentsPath(shared.organization.id, '?status=active'), 'Incidents');
    await expect(page.getByRole('table', { name: 'Incidents', exact: true }).getByRole('row')).toHaveCount(3);
    await shot(page, diagnostics, testInfo, 'incidents-active');
  });

  test('the detail of an open, an acknowledged and a resolved incident', async ({ page, diagnostics }, testInfo) => {
    await signedIn(page);
    await open(page, incidentPath(shared.open), `${shared.open.monitorName} is down`);
    await expect(page.getByRole('heading', { level: 2, name: 'Acknowledge', exact: true })).toBeVisible();
    await shot(page, diagnostics, testInfo, 'incident-open');

    await open(page, incidentPath(shared.acknowledged), `${shared.acknowledged.monitorName} is down`);
    await expect(page.getByRole('heading', { level: 2, name: 'Acknowledged', exact: true })).toBeVisible();
    await shot(page, diagnostics, testInfo, 'incident-acknowledged');

    await open(page, incidentPath(shared.resolved), `${shared.resolved.monitorName} was down`);
    await expect(page.getByText('The monitor was paused.')).toBeVisible();
    await shot(page, diagnostics, testInfo, 'incident-resolved');
  });

  test('the monitors of a project with the notices of the active incidents', async ({ page, diagnostics }, testInfo) => {
    await signedIn(page);
    await open(page, monitorsPath(shared.organization.id, shared.donations.id), 'Monitors');
    await expect(page.getByRole('link', { name: 'View incident', exact: true })).toHaveCount(2);
    await shot(page, diagnostics, testInfo, 'monitors-incidents');

    await open(page, monitorsPath(shared.organization.id, shared.donations.id, `/${shared.open.monitorId}`), shared.open.monitorName);
    await expect(page.getByText('Active incident, open.')).toBeVisible();
    await shot(page, diagnostics, testInfo, 'monitor-detail-incident');
  });

  test('an organization without incidents', async ({ api, page, diagnostics }, testInfo) => {
    const empty = await createWorkspace(api, { label: 'gallery-noincidents', organizationName: 'CharityLink' });
    await signIn(page, empty.account);
    await expectSignedIn(page);
    await open(page, incidentsPath(empty.organization.id), 'Incidents');
    await expect(page.getByRole('heading', { level: 2, name: 'No incidents yet' })).toBeVisible();
    await shot(page, diagnostics, testInfo, 'incidents-empty');
  });
});

test.describe('gallery of the notification channels', () => {
  test('the list, the details of an email and a webhook channel and the edit form', async ({ page, diagnostics }, testInfo) => {
    await signedIn(page);
    await open(page, channelsPath(shared.organization.id), 'Notification channels');
    await expect(page.getByRole('table', { name: 'Notification channels', exact: true }).getByRole('row')).toHaveCount(5);
    await shot(page, diagnostics, testInfo, 'channels');

    await open(page, channelPath(shared.email), shared.email.name);
    await expect(page.getByRole('table', { name: 'Recipients', exact: true }).getByRole('row')).toHaveCount(4);
    await expect(page.getByRole('table', { name: 'Deliveries', exact: true }).getByRole('row').nth(1)).toBeVisible();
    await shot(page, diagnostics, testInfo, 'channel-email');

    await open(page, channelPath(shared.webhook), shared.webhook.name);
    await expect(page.getByRole('table', { name: 'Deliveries', exact: true }).getByRole('row').nth(1)).toBeVisible();
    await shot(page, diagnostics, testInfo, 'channel-webhook');

    await open(page, channelPath(shared.email, '/edit'), 'Edit channel');
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue(shared.email.name);
    await shot(page, diagnostics, testInfo, 'channel-edit-email');
  });

  test('the forms of an email and a webhook channel, and the panel of the secret', async ({ page, diagnostics }, testInfo) => {
    await signedIn(page);
    await open(page, channelsPath(shared.organization.id, '/new'), 'New channel');
    const type = page.getByRole('group', { name: 'Type', exact: true });
    await page.getByLabel('Name', { exact: true }).fill('Weekend escalation');
    await type.getByText('Email', { exact: true }).click();
    await page.getByLabel('Recipient 1', { exact: true }).fill('ana.torres@example.com');
    await page.getByRole('button', { name: 'Add recipient', exact: true }).click();
    await page.getByLabel('Recipient 2', { exact: true }).fill('sam.lee@example.com');
    await shot(page, diagnostics, testInfo, 'channel-new-email');

    await type.getByText('Webhook', { exact: true }).click();
    await page.getByLabel('Name', { exact: true }).fill('Incident bridge');
    await page.getByLabel('URL', { exact: true }).fill('https://localhost:8443/hook');
    await page.getByRole('button', { name: 'Create channel', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'target-not-allowed' })).toBeVisible();
    await expect(page.getByLabel('URL', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    await shot(page, diagnostics, testInfo, 'channel-new-webhook-rejected');

    await page.getByLabel('URL', { exact: true }).fill(WEBHOOK_URL);
    await page.getByRole('button', { name: 'Create channel', exact: true }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Save the signing secret', exact: true })).toBeVisible();
    await shot(page, diagnostics, testInfo, 'channel-webhook-secret');
  });

  test('the form of a webhook channel, empty', async ({ page, diagnostics }, testInfo) => {
    await signedIn(page);
    await open(page, channelsPath(shared.organization.id, '/new'), 'New channel');
    await page.getByRole('group', { name: 'Type', exact: true }).getByText('Webhook', { exact: true }).click();
    await expect(page.getByLabel('URL', { exact: true })).toBeVisible();
    await shot(page, diagnostics, testInfo, 'channel-new-webhook');
  });

  test('an organization without channels', async ({ api, page, diagnostics }, testInfo) => {
    const empty = await createWorkspace(api, { label: 'gallery-nochannels', organizationName: 'CharityLink' });
    await signIn(page, empty.account);
    await expectSignedIn(page);
    await open(page, channelsPath(empty.organization.id), 'Notification channels');
    await expect(page.getByRole('heading', { level: 2, name: 'No notification channels yet' })).toBeVisible();
    await shot(page, diagnostics, testInfo, 'channels-empty');
  });
});

test.describe('gallery of the public pages of the recipients', () => {
  test('confirm, with a link that works and one that does not', async ({ browser }, testInfo) => {
    const visitor = await openVisitor(browser, testInfo);
    try {
      await visitor.page.emulateMedia({ reducedMotion: 'reduce' });
      await open(visitor.page, `/notification-recipients/confirm#token=${shared.confirmToken}`, /^Email address confirmed$/);
      await shot(visitor.page, visitor.diagnostics, testInfo, 'recipient-confirm');

      // Another token in the same page is only a change of fragment: it is loaded again from another one
      await visitor.page.goto('/login');
      await expect(heading(visitor.page, 'Sign in')).toBeVisible();
      await visitor.page.goto('/notification-recipients/confirm#token=oct_this-token-does-not-exist');
      await expect(headingLike(visitor.page, /^This link doesn.t work$/)).toBeVisible();
      await shot(visitor.page, visitor.diagnostics, testInfo, 'recipient-confirm-invalid');
    } finally {
      await visitor.context.close();
    }
  });

  test('unsubscribe, before and after the button', async ({ browser }, testInfo) => {
    const visitor = await openVisitor(browser, testInfo);
    try {
      await visitor.page.emulateMedia({ reducedMotion: 'reduce' });
      await open(visitor.page, `/notification-recipients/unsubscribe#token=${shared.unsubscribeToken}`, /^Unsubscribe from notices$/);
      await shot(visitor.page, visitor.diagnostics, testInfo, 'recipient-unsubscribe');

      await visitor.page.getByRole('button', { name: 'Unsubscribe', exact: true }).click();
      await expect(headingLike(visitor.page, /^You.re unsubscribed$/)).toBeVisible();
      await shot(visitor.page, visitor.diagnostics, testInfo, 'recipient-unsubscribed');
    } finally {
      await visitor.context.close();
    }
  });
});

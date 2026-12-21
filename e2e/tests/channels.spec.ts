import type { Page } from '@playwright/test';
import {
  Account,
  ChannelView,
  addMember,
  confirmRecipient,
  createEmailChannel,
  createWebhookChannel,
  createWorkspace,
  getChannel,
  listChannels,
  listDeliveries,
  login,
  newApi,
  newRecipientAddress,
  uniqueName,
} from '../support/api';
import { TARGET_PORT } from '../support/env';
import { expect, expectNoSeriousViolations, flow, heading } from '../support/fixtures';
import {
  RECIPIENT_CONFIRM_SUBJECT,
  confirmTokenOf,
  testNoticeSubject,
  unsubscribeTokenOf,
  waitForEmail,
} from '../support/mailpit';
import {
  channelRow,
  channelsPath,
  collectAxe,
  expectNoHorizontalOverflow,
  expectSignedIn,
  fragmentOf,
  headingLike,
  navigationLink,
  openVisitor,
  signIn,
  storageText,
  toast,
} from '../support/ui';

// The notification channels of OW-054 against the real application: the email channel from its creation to the
// unsubscribe of a recipient (with the real emails of Mailpit and the pages that a person without an account opens),
// the webhook with its signing secret, the editing, the roles, and the quality of the pages. The webhook points to
// https://127.0.0.1:<port>/hook, where nobody speaks TLS: its deliveries fail, which is enough to see them listed.
//
// The channels are limited to 10 per organization: the file shares one organization and every test that creates a
// channel counts (the fixtures of the file are 2 and no test goes over 8 in total).

const WEBHOOK_URL = `https://127.0.0.1:${TARGET_PORT}/hook`;
const NO_ACCESS = /You don.t have access to notification channels\./;

interface Shared {
  owner: Account;
  ownerToken: string;
  member: Account;
  memberToken: string;
  viewer: Account;
  viewerToken: string;
  organization: { id: string; name: string };
  project: { id: string; name: string };
  /** An email channel with a confirmed recipient, a pending one and a delivery of `Send test` that was sent. */
  email: ChannelView;
  /** The unsubscribe token (`ous_…`) of the confirmed recipient of `email`, which nothing consumes by loading its page. */
  unsubscribeToken: string;
  /** A webhook channel with a delivery of `Send test` that failed its first attempt. */
  webhook: ChannelView;
}

let shared: Shared;

flow.describe.configure({ mode: 'serial' });

flow.beforeAll(async () => {
  flow.setTimeout(180_000);
  const api = await newApi();
  try {
    const workspace = await createWorkspace(api, {
      label: 'channels',
      organizationName: uniqueName('Channels org'),
      projectName: uniqueName('Website'),
    });
    const ownerToken = await login(api, workspace.account);
    const { organization, project } = workspace;
    const member = await addMember(api, ownerToken, organization.id, 'MEMBER');
    const viewer = await addMember(api, ownerToken, organization.id, 'VIEWER');

    const confirmedAddress = newRecipientAddress('confirmed');
    const email = await createEmailChannel(api, ownerToken, organization.id, {
      name: uniqueName('Fixture email'),
      recipients: [confirmedAddress, newRecipientAddress('pending')],
    });
    const confirmation = await waitForEmail(confirmedAddress, RECIPIENT_CONFIRM_SUBJECT);
    await confirmRecipient(api, confirmTokenOf(confirmation));
    const webhook = await createWebhookChannel(api, ownerToken, organization.id, {
      name: uniqueName('Fixture webhook'),
      url: WEBHOOK_URL,
    });

    // One delivery each, so that the detail pages have a table of deliveries to show
    for (const channel of [email, webhook]) {
      const response = await api.post(`/api/v1/notification-channels/${channel.id}/test`, {
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      expect(response.status(), 'send test').toBe(202);
    }
    await expect
      .poll(async () => (await listDeliveries(api, ownerToken, email.id))[0]?.status, { timeout: 40_000 })
      .toBe('SENT');
    await expect
      .poll(async () => (await listDeliveries(api, ownerToken, webhook.id))[0]?.attempts, { timeout: 40_000 })
      .toBeGreaterThan(0);

    shared = {
      owner: workspace.account,
      ownerToken,
      member,
      memberToken: await login(api, member),
      viewer,
      viewerToken: await login(api, viewer),
      organization,
      project,
      email,
      unsubscribeToken: unsubscribeTokenOf(confirmation),
      webhook,
    };
  } finally {
    await api.dispose();
  }
});

async function signedInOwner(page: Page): Promise<void> {
  await signIn(page, shared.owner);
  await expectSignedIn(page);
}

const detailPath = (channel: { id: string }) => channelsPath(shared.organization.id, `/${channel.id}`);

/** Picks the type of the channel in the form of the creation (the radio is visually hidden: its label is clicked). */
async function chooseType(page: Page, type: 'Email' | 'Webhook'): Promise<void> {
  const group = page.getByRole('group', { name: 'Type', exact: true });
  await group.getByText(type, { exact: true }).click();
  await expect(group.getByRole('radio', { name: type, exact: true })).toBeChecked();
}

/** The row of the table of deliveries for this event. */
function deliveryRow(page: Page, event: string) {
  return page.getByRole('table', { name: 'Deliveries', exact: true }).getByRole('row').filter({ hasText: event });
}

flow.describe('notification channels', () => {
  flow('an email channel, from its creation to the unsubscribe of a recipient', async ({ api, page, browser }, testInfo) => {
    flow.setTimeout(180_000);
    const name = uniqueName('On-call');
    const address = newRecipientAddress('flow');

    // Created from the form: the recipient starts pending
    await signedInOwner(page);
    await page.goto(channelsPath(shared.organization.id));
    await expect(heading(page, 'Notification channels')).toBeVisible();
    await page.getByRole('link', { name: 'New channel', exact: true }).first().click();
    await expect(heading(page, 'New channel')).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill(name);
    await chooseType(page, 'Email');
    await page.getByLabel('Recipient 1', { exact: true }).fill(address);
    await page.getByRole('button', { name: 'Create channel', exact: true }).click();
    await expect(toast(page, 'Channel created')).toBeVisible();
    await expect(heading(page, name)).toBeVisible();
    await expect(page.getByText('Enabled', { exact: true }).first()).toBeVisible();
    const recipients = page.getByRole('table', { name: 'Recipients', exact: true });
    await expect(recipients.getByRole('row').filter({ hasText: '***@e2e.test' })).toContainText('Pending');
    await expect(page.getByRole('button', { name: 'Send test', exact: true })).toBeVisible();
    await expect(page.getByText('No deliveries yet.')).toBeVisible();

    // The email arrives at Mailpit with the link of the public page; whoever opens it needs no account
    const confirmation = await waitForEmail(address, RECIPIENT_CONFIRM_SUBJECT);
    const confirmToken = confirmTokenOf(confirmation);
    const visitor = await openVisitor(browser, testInfo);
    try {
      await visitor.page.goto(`/notification-recipients/confirm#token=${confirmToken}`);
      await expect(headingLike(visitor.page, /^Email address confirmed$/)).toBeVisible();
      expect(fragmentOf(visitor.page), 'the token is gone from the URL').toBe('');
      await expectNoSeriousViolations(visitor.page);

      // The token works once: the same link, opened again, does not
      await visitor.page.goto('/login');
      await expect(heading(visitor.page, 'Sign in')).toBeVisible();
      await visitor.page.goto(`/notification-recipients/confirm#token=${confirmToken}`);
      await expect(headingLike(visitor.page, /^This link doesn.t work$/)).toBeVisible();
      expect(fragmentOf(visitor.page)).toBe('');
      visitor.diagnostics.assertClean();
    } finally {
      await visitor.context.close();
    }

    // The channel now lists the address as confirmed, and a test notice reaches it
    await page.reload();
    await expect(heading(page, name)).toBeVisible();
    await expect(recipients.getByRole('row').filter({ hasText: '***@e2e.test' })).toContainText('Confirmed');
    const channel = (await listChannels(api, shared.ownerToken, shared.organization.id)).find((item) => item.name === name);
    expect(channel, 'the channel of the form').toBeDefined();
    await page.getByRole('button', { name: 'Send test', exact: true }).click();
    await expect(toast(page, 'Test notification queued')).toBeVisible();
    await expect(deliveryRow(page, 'Test')).toHaveCount(1);
    // Pending until the worker sends it, and the page reloads itself every 5 s meanwhile
    await expect(deliveryRow(page, 'Test')).toContainText('Sent', { timeout: 45_000 });

    // The footer of that email has the link to unsubscribe. Opening it sends nothing; the button does
    const notice = await waitForEmail(address, testNoticeSubject(name));
    const unsubscribeToken = unsubscribeTokenOf(notice);
    const unsubscribed = await openVisitor(browser, testInfo);
    try {
      const posts: string[] = [];
      unsubscribed.page.on('request', (request) => {
        if (request.method() === 'POST' && request.url().includes('/notification-recipients/')) {
          posts.push(request.url());
        }
      });
      await unsubscribed.page.goto(`/notification-recipients/unsubscribe#token=${unsubscribeToken}`);
      await expect(headingLike(unsubscribed.page, /^Unsubscribe from notices$/)).toBeVisible();
      await unsubscribed.page.waitForLoadState('networkidle');
      expect(posts, 'opening the page changes nothing').toEqual([]);
      expect(fragmentOf(unsubscribed.page), 'the token is gone from the URL').toBe('');
      expect((await getChannel(api, shared.ownerToken, channel!.id)).email?.recipients[0]).toMatchObject({
        confirmed: true,
        optedOut: false,
      });
      await expectNoSeriousViolations(unsubscribed.page);

      await unsubscribed.page.getByRole('button', { name: 'Unsubscribe', exact: true }).click();
      await expect(headingLike(unsubscribed.page, /^You.re unsubscribed$/)).toBeVisible();
      await expect(unsubscribed.page.getByRole('button', { name: 'Resubscribe', exact: true })).toBeVisible();
      expect((await getChannel(api, shared.ownerToken, channel!.id)).email?.recipients[0]).toMatchObject({
        confirmed: false,
        optedOut: true,
      });
      await expectNoSeriousViolations(unsubscribed.page);

      // The channel says so, and the person can undo it with the same token
      await page.reload();
      await expect(recipients.getByRole('row').filter({ hasText: '***@e2e.test' })).toContainText('Unsubscribed');
      await unsubscribed.page.getByRole('button', { name: 'Resubscribe', exact: true }).click();
      await expect(headingLike(unsubscribed.page, /^You.re subscribed again$/)).toBeVisible();
      expect((await getChannel(api, shared.ownerToken, channel!.id)).email?.recipients[0]).toMatchObject({
        confirmed: true,
        optedOut: false,
      });
      expect(fragmentOf(unsubscribed.page)).toBe('');
      unsubscribed.diagnostics.assertClean();
    } finally {
      await unsubscribed.context.close();
    }
  });

  flow('a webhook channel shows its secret once, rotates it, and its test creates a delivery', async ({ page }) => {
    flow.setTimeout(150_000);
    const name = uniqueName('Slack bridge');
    await signedInOwner(page);
    await page.goto(channelsPath(shared.organization.id, '/new'));
    await expect(heading(page, 'New channel')).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill(name);
    await chooseType(page, 'Webhook');
    await expect(page.getByText('Must start with https://.')).toBeVisible();

    // http:// is refused by the form itself: it says why and no request leaves the page
    const url = page.getByLabel('URL', { exact: true });
    const creations: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().includes('/notification-channels')) {
        creations.push(request.url());
      }
    });
    await url.fill('http://example.com/hook');
    await page.getByRole('button', { name: 'Create channel', exact: true }).click();
    await expect(url).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText('Use an address that starts with https://.')).toBeVisible();
    expect(creations, 'no POST for an address that is not https').toEqual([]);
    await expect(toast(page, 'Channel created')).toHaveCount(0);

    // An https address that the policy of the server rejects (`localhost` always is): 422 target-not-allowed on the field
    await url.fill('https://localhost:8443/hook');
    await page.getByRole('button', { name: 'Create channel', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'target-not-allowed' })).toBeVisible();
    await expect(url).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByText('The host is not allowed.').first()).toBeVisible();
    expect(creations, 'the server was asked once').toHaveLength(1);
    await expect(toast(page, 'Channel created')).toHaveCount(0);

    // With an https URL the form is replaced by the panel of the secret, on the same page
    await url.fill(WEBHOOK_URL);
    await page.getByRole('button', { name: 'Create channel', exact: true }).click();
    await expect(toast(page, 'Channel created')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Save the signing secret', exact: true })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${channelsPath(shared.organization.id, '/new')}$`));
    const secretField = page.getByRole('textbox', { name: 'Signing secret', exact: true });
    await expect(secretField).toHaveValue(/^whsec_/);
    await expect(secretField).not.toBeEditable();
    const secret = await secretField.inputValue();
    await expect(page.getByRole('button', { name: 'Copy secret', exact: true })).toBeVisible();
    await expect(page.getByText(/It won.t be shown again\./)).toBeVisible();
    expect(page.url(), 'the secret is not in the URL').not.toContain(secret);
    expect(await storageText(page), 'the secret is not in the storage or in the state of the history').not.toContain(secret);

    await page.getByRole('link', { name: 'Continue to channel', exact: true }).click();
    await expect(heading(page, name)).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Configuration', exact: true })).toBeVisible();
    await expect(page.getByText(`https://127.0.0.1:${TARGET_PORT}`).first()).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Signing secret', exact: true })).toBeVisible();
    await expect(page.getByText(secret)).toHaveCount(0);
    expect(await storageText(page)).not.toContain(secret);

    // Rotating asks first, and then the new secret appears in the section, only until the page is left
    await page.getByRole('button', { name: 'Rotate secret', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Rotate signing secret?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(secretField).toHaveCount(0);
    await page.getByRole('button', { name: 'Rotate secret', exact: true }).click();
    await dialog.getByRole('button', { name: 'Rotate secret', exact: true }).click();
    await expect(toast(page, 'Signing secret rotated')).toBeVisible();
    await expect(secretField).toHaveValue(/^whsec_/);
    const rotated = await secretField.inputValue();
    expect(rotated, 'a new secret').not.toBe(secret);
    await expect(page.getByText(/It won.t be shown again\./)).toBeVisible();
    expect(page.url()).not.toContain(rotated);
    expect(await storageText(page)).not.toContain(rotated);
    await page.reload();
    await expect(heading(page, name)).toBeVisible();
    await expect(secretField).toHaveCount(0);
    await expect(page.getByText(rotated)).toHaveCount(0);

    // The test creates a delivery. Nobody speaks TLS at that address, so the first attempt fails and is retried
    await page.getByRole('button', { name: 'Send test', exact: true }).click();
    await expect(toast(page, 'Test notification queued')).toBeVisible();
    await expect(deliveryRow(page, 'Test')).toHaveCount(1);
    await expect(deliveryRow(page, 'Test')).toContainText(/Pending|Failed/);
    await expect(deliveryRow(page, 'Test')).toContainText('TLS handshake failed', { timeout: 45_000 });
  });

  flow('the list shows the channels and the detail enables, disables and deletes them', async ({ api, page }) => {
    const scoped = await createWebhookChannel(api, shared.ownerToken, shared.organization.id, {
      name: uniqueName('Scoped hook'),
      url: WEBHOOK_URL,
      projectId: shared.project.id,
    });
    await signedInOwner(page);
    await page.goto(channelsPath(shared.organization.id));
    await expect(heading(page, 'Notification channels')).toBeVisible();
    const table = page.getByRole('table', { name: 'Notification channels', exact: true });
    await expect(table.getByRole('columnheader')).toContainText(['Name', 'Type', 'Sends to', 'Project', 'Status']);

    const email = channelRow(page, shared.email.name);
    await expect(email).toContainText('Email');
    await expect(email).toContainText(/2 recipients, 1 confirmed/);
    await expect(email).toContainText('All projects');
    await expect(email).toContainText('Enabled');
    const webhook = channelRow(page, shared.webhook.name);
    await expect(webhook).toContainText('Webhook');
    await expect(webhook).toContainText(`https://127.0.0.1:${TARGET_PORT}`);
    await expect(channelRow(page, scoped.name)).toContainText(shared.project.name);

    // Disable and enable from the detail, and the list follows
    await channelRow(page, scoped.name).getByRole('link', { name: scoped.name, exact: true }).click();
    await expect(heading(page, scoped.name)).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Notification channels', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Enable', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Disable', exact: true }).click();
    await expect(toast(page, 'Channel disabled')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Enable', exact: true })).toBeVisible();
    await expect(page.getByText('Disabled', { exact: true }).first()).toBeVisible();
    expect((await getChannel(api, shared.ownerToken, scoped.id)).enabled).toBe(false);
    await page.getByRole('button', { name: 'Enable', exact: true }).click();
    await expect(toast(page, 'Channel enabled')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Disable', exact: true })).toBeVisible();
    expect((await getChannel(api, shared.ownerToken, scoped.id)).enabled).toBe(true);

    // Delete asks first
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete channel?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(await listChannels(api, shared.ownerToken, shared.organization.id)).toContainEqual(expect.objectContaining({ id: scoped.id }));
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await dialog.getByRole('button', { name: 'Delete channel', exact: true }).click();
    await expect(toast(page, 'Channel deleted')).toBeVisible();
    await expect(heading(page, 'Notification channels')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${channelsPath(shared.organization.id)}$`));
    await expect(channelRow(page, scoped.name)).toHaveCount(0);
    expect(await listChannels(api, shared.ownerToken, shared.organization.id)).not.toContainEqual(expect.objectContaining({ id: scoped.id }));
  });

  flow('an organization without channels says so', async ({ api, page }) => {
    const empty = await createWorkspace(api, { label: 'nochannels' });
    await signIn(page, empty.account);
    await expectSignedIn(page);
    await page.goto(channelsPath(empty.organization.id));
    await expect(page.getByRole('heading', { level: 2, name: 'No notification channels yet' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'New channel', exact: true }).first()).toBeVisible();
  });

  flow('editing an email channel sends only what changed, and its recipients are replaced as a whole', async ({ api, page }) => {
    flow.setTimeout(120_000);
    const first = newRecipientAddress('edit-a');
    const second = newRecipientAddress('edit-b');
    const replacement = newRecipientAddress('edit-new');
    const channel = await createEmailChannel(api, shared.ownerToken, shared.organization.id, {
      name: uniqueName('Edit me'),
      recipients: [first, second],
    });
    const newName = uniqueName('Edited');

    await signedInOwner(page);
    await page.goto(detailPath(channel));
    await expect(heading(page, channel.name)).toBeVisible();
    // Both are pending, so the page offers to ask again (nothing to ask in the last 24 h, and it answers 202 all the same)
    await page.getByRole('button', { name: 'Resend confirmations', exact: true }).click();
    await expect(toast(page, 'Confirmations requested')).toBeVisible();

    await page.getByRole('link', { name: 'Edit', exact: true }).click();
    await expect(heading(page, 'Edit channel')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${detailPath(channel)}/edit$`));
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue(channel.name);
    await expect(page.getByText('***@e2e.test')).toHaveCount(2);
    await expect(page.getByRole('group', { name: 'Type', exact: true })).toHaveCount(0);

    // A new name alone: the PATCH carries the name and the ETag, not the recipients
    await page.getByLabel('Name', { exact: true }).fill(newName);
    const nameOnly = page.waitForRequest((request) => request.method() === 'PATCH' && request.url().includes('/notification-channels/'));
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    const request = await nameOnly;
    expect(Object.keys(request.postDataJSON() as object)).toEqual(['name']);
    expect(await request.headerValue('if-match'), 'the PATCH is conditional').toBeTruthy();
    await expect(toast(page, 'Channel saved')).toBeVisible();
    await expect(heading(page, newName)).toBeVisible();
    expect((await getChannel(api, shared.ownerToken, channel.id)).email?.recipients).toHaveLength(2);

    // Replace recipients opens an empty editor, Keep closes it, and saving the new list asks them for confirmation
    await page.getByRole('link', { name: 'Edit', exact: true }).click();
    await expect(heading(page, 'Edit channel')).toBeVisible();
    await expect(page.getByLabel('Recipient 1', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Replace recipients', exact: true }).click();
    await expect(page.getByLabel('Recipient 1', { exact: true })).toHaveValue('');
    await page.getByRole('button', { name: 'Keep current recipients', exact: true }).click();
    await expect(page.getByLabel('Recipient 1', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Replace recipients', exact: true }).click();
    await page.getByLabel('Recipient 1', { exact: true }).fill(replacement);
    const withRecipients = page.waitForRequest((candidate) => candidate.method() === 'PATCH' && candidate.url().includes('/notification-channels/'));
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    expect(Object.keys((await withRecipients).postDataJSON() as object)).toEqual(['email']);
    await expect(toast(page, 'Channel saved')).toBeVisible();
    await expect(heading(page, newName)).toBeVisible();
    await expect(page.getByRole('table', { name: 'Recipients', exact: true }).getByRole('row')).toHaveCount(2);
    await waitForEmail(replacement, RECIPIENT_CONFIRM_SUBJECT);
  });

  flow('editing a webhook channel replaces its URL and keeps the secret', async ({ api, page }) => {
    const channel = await createWebhookChannel(api, shared.ownerToken, shared.organization.id, {
      name: uniqueName('Edit hook'),
      url: WEBHOOK_URL,
    });
    const otherUrl = `https://127.0.0.1:${TARGET_PORT + 1}/other`;

    await signedInOwner(page);
    await page.goto(`${detailPath(channel)}/edit`);
    await expect(heading(page, 'Edit channel')).toBeVisible();
    await expect(page.getByText(`https://127.0.0.1:${TARGET_PORT}`).first()).toBeVisible();
    await expect(page.getByLabel('URL', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Replace URL', exact: true }).click();
    await expect(page.getByLabel('URL', { exact: true })).toHaveValue('');
    await page.getByRole('button', { name: 'Keep current URL', exact: true }).click();
    await expect(page.getByLabel('URL', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Replace URL', exact: true }).click();
    await page.getByLabel('URL', { exact: true }).fill(otherUrl);
    const patch = page.waitForRequest((request) => request.method() === 'PATCH' && request.url().includes('/notification-channels/'));
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    expect(Object.keys((await patch).postDataJSON() as object)).toEqual(['webhook']);
    await expect(toast(page, 'Channel saved')).toBeVisible();
    await expect(heading(page, channel.name)).toBeVisible();
    await expect(page.getByText(`https://127.0.0.1:${TARGET_PORT + 1}`).first()).toBeVisible();
    // The secret is the same, so the new URL does not show a secret panel
    await expect(page.getByRole('textbox', { name: 'Signing secret', exact: true })).toHaveCount(0);
    expect((await getChannel(api, shared.ownerToken, channel.id)).webhook?.url).toContain(`:${TARGET_PORT + 1}`);
  });

  flow('a member reads the channels but changes nothing, and a viewer does not even see them', async ({ api, browser }, testInfo) => {
    const member = await openVisitor(browser, testInfo);
    try {
      await signIn(member.page, shared.member);
      await expectSignedIn(member.page);
      const channelsLink = await navigationLink(member.page, 'Notification channels');
      await expect(channelsLink).toBeVisible();
      await member.page.goto(channelsPath(shared.organization.id));
      await expect(heading(member.page, 'Notification channels')).toBeVisible();
      await expect(channelRow(member.page, shared.email.name)).toHaveCount(1);
      await expect(member.page.getByRole('link', { name: 'New channel', exact: true })).toHaveCount(0);

      await member.page.goto(detailPath(shared.email));
      await expect(heading(member.page, shared.email.name)).toBeVisible();
      await expect(member.page.getByRole('table', { name: 'Recipients', exact: true })).toBeVisible();
      await expect(member.page.getByRole('table', { name: 'Deliveries', exact: true })).toBeVisible();
      for (const name of ['Send test', 'Disable', 'Enable', 'Delete', 'Resend confirmations']) {
        await expect(member.page.getByRole('button', { name, exact: true }), name).toHaveCount(0);
      }
      await expect(member.page.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);

      await member.page.goto(detailPath(shared.webhook));
      await expect(heading(member.page, shared.webhook.name)).toBeVisible();
      await expect(member.page.getByRole('heading', { level: 2, name: 'Signing secret', exact: true })).toBeVisible();
      await expect(member.page.getByRole('button', { name: 'Rotate secret', exact: true })).toHaveCount(0);

      // The forms by URL: a message instead of the form (the API would say 403 to the save)
      for (const path of [channelsPath(shared.organization.id, '/new'), `${detailPath(shared.email)}/edit`]) {
        await member.page.goto(path);
        await expect(member.page.getByText(/You can.t change notification channels\./)).toBeVisible();
        await expect(member.page.getByRole('button', { name: /^(Create channel|Save changes)$/ })).toHaveCount(0);
      }
      member.diagnostics.assertClean();
    } finally {
      await member.context.close();
    }

    // The viewer has no tab, and a channels URL says so without calling the channels API
    const viewer = await openVisitor(browser, testInfo);
    try {
      const calls: string[] = [];
      viewer.page.on('request', (request) => {
        if (request.url().includes('/notification-channels')) {
          calls.push(`${request.method()} ${request.url()}`);
        }
      });
      await signIn(viewer.page, shared.viewer);
      await expectSignedIn(viewer.page);
      await expect(await navigationLink(viewer.page, 'Incidents')).toBeVisible();
      await expect(await navigationLink(viewer.page, 'Notification channels')).toHaveCount(0);
      for (const path of [channelsPath(shared.organization.id), channelsPath(shared.organization.id, '/new'), detailPath(shared.email)]) {
        await viewer.page.goto(path);
        await expect(viewer.page.getByText(NO_ACCESS)).toBeVisible();
        await viewer.page.waitForLoadState('networkidle');
      }
      expect(calls, 'the viewer calls no channels endpoint').toEqual([]);
      viewer.diagnostics.assertClean();
    } finally {
      await viewer.context.close();
    }

    // The API says no to both as well
    const denied = await api.post(`/api/v1/organizations/${shared.organization.id}/notification-channels`, {
      data: { name: uniqueName('Denied'), type: 'WEBHOOK', webhook: { url: WEBHOOK_URL } },
      headers: { Authorization: `Bearer ${shared.memberToken}` },
    });
    expect(denied.status(), 'member creates a channel').toBe(403);
    const listed = await api.get(`/api/v1/organizations/${shared.organization.id}/notification-channels`, {
      headers: { Authorization: `Bearer ${shared.viewerToken}` },
    });
    expect(listed.status(), 'viewer lists channels').toBe(403);
  });

  flow('the public pages of the recipients say so when the link does not work', async ({ page }) => {
    const unusable = headingLike(page, /^This link doesn.t work$/);
    const posts: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().includes('/notification-recipients/')) {
        posts.push(`${request.url()}`);
      }
    });

    // Confirm: without a token it sends nothing; with one that is not valid, the API says 400
    await page.goto('/notification-recipients/confirm');
    await expect(unusable).toBeVisible();
    expect(posts).toEqual([]);
    await page.goto('/login');
    await expect(heading(page, 'Sign in')).toBeVisible();
    await page.goto('/notification-recipients/confirm#token=oct_this-token-does-not-exist');
    await expect(unusable).toBeVisible();
    expect(fragmentOf(page), 'the token is gone from the URL').toBe('');
    expect(posts).toHaveLength(1);

    // Unsubscribe: without a token, nothing; with one that is not valid, the button leads to the same page
    await page.goto('/login');
    await expect(heading(page, 'Sign in')).toBeVisible();
    await page.goto('/notification-recipients/unsubscribe');
    await expect(unusable).toBeVisible();
    await page.goto('/login');
    await expect(heading(page, 'Sign in')).toBeVisible();
    await page.goto('/notification-recipients/unsubscribe#token=ous_this-token-does-not-exist');
    await expect(headingLike(page, /^Unsubscribe from notices$/)).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(fragmentOf(page)).toBe('');
    expect(posts, 'the unsubscribe page sent nothing on load').toHaveLength(1);
    await page.getByRole('button', { name: 'Unsubscribe', exact: true }).click();
    await expect(unusable).toBeVisible();
    expect(posts).toHaveLength(2);
  });

  flow('the pages have no serious axe violations in light and dark, and do not scroll sideways', async ({ page }) => {
    flow.setTimeout(240_000);
    await signedInOwner(page);
    const pages: Array<{ path: string; h1: string | RegExp; prepare?: (page: Page) => Promise<void> }> = [
      { path: channelsPath(shared.organization.id), h1: 'Notification channels' },
      { path: channelsPath(shared.organization.id, '/new'), h1: 'New channel' },
      {
        path: channelsPath(shared.organization.id, '/new'),
        h1: 'New channel',
        prepare: async (current) => {
          await chooseType(current, 'Webhook');
          await expect(current.getByLabel('URL', { exact: true })).toBeVisible();
        },
      },
      { path: detailPath(shared.email), h1: shared.email.name },
      { path: detailPath(shared.webhook), h1: shared.webhook.name },
      { path: `${detailPath(shared.email)}/edit`, h1: 'Edit channel' },
      { path: `${detailPath(shared.webhook)}/edit`, h1: 'Edit channel' },
      { path: '/notification-recipients/confirm#token=oct_this-token-does-not-exist', h1: /^This link doesn.t work$/ },
      { path: `/notification-recipients/unsubscribe#token=${shared.unsubscribeToken}`, h1: /^Unsubscribe from notices$/ },
    ];

    const failures: string[] = [];
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      for (const { path, h1, prepare } of pages) {
        // A fragment that only changes is not a navigation of the application: go through a blank page in between
        await page.goto('about:blank');
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1, name: h1, exact: typeof h1 === 'string' })).toBeVisible();
        if (prepare) {
          await prepare(page);
        }
        await page.waitForLoadState('networkidle');
        const label = `${path.replaceAll(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id').replace(/#token=.*/, '#token')}${prepare ? ' (webhook)' : ''} (${colorScheme})`;
        await collectAxe(page, label, failures);
        await expectNoHorizontalOverflow(page);
      }
    }
    expect(failures, 'pages with serious or critical axe violations').toEqual([]);
  });
});

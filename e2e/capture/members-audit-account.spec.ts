import type { Page } from '@playwright/test';
import {
  Account,
  InvitationView,
  addMember,
  changeMemberRole,
  confirmRecipient,
  createEmailChannel,
  createMonitor,
  createOrganization,
  createProject,
  createVerifiedAccount,
  createWebhookChannel,
  createWorkspace,
  invitationToken,
  inviteByApi,
  login,
  memberOf,
  newAccount,
  newApi,
  newRecipientAddress,
  pauseMonitors,
  register,
  verify,
} from '../support/api';
import { captureThemes } from '../support/capture';
import { TARGET_PORT, TARGET_URL } from '../support/env';
import { expect, heading, test } from '../support/fixtures';
import { RECIPIENT_CONFIRM_SUBJECT, confirmTokenOf, waitForEmail } from '../support/mailpit';
import {
  auditLogPath,
  auditRows,
  expectSignedIn,
  fillLogin,
  memberRow,
  membersPath,
  openVisitor,
  signIn,
} from '../support/ui';

// Captures of OW-055 for the visual review (npm run gallery): the members and their invitations with the dialogs, the
// invitation form, the acceptance of an invitation in each of its states, the audit log with every kind of entry and
// with filters, what a MEMBER is told, and the account. They go to e2e/gallery/<project>/<page>-<theme>.png, in light
// and dark, on the desktop (1440x900) and on an iPhone 15. Not part of the CI.
//
// All of it is real data, no routes are faked: a CharityLink organization (renamed once, so that the log has it) with
// an Owner, an Admin, a Member and a Viewer, two pending invitations, and a history made through the API: a member
// who left, one who was removed, an invitation revoked, a project deleted, a monitor paused and resumed, channels
// created, renamed and deleted, and a recipient who confirmed. There are no expired invitations: they need the clock
// to move, and the TTL of seven days is the application's.
//
// A test takes both themes in turn with `emulateMedia` on the same page, so each screen is built once. The check of CSP
// violations and console errors runs right before each capture (support/capture.ts).

const WEBHOOK_URL = `https://127.0.0.1:${TARGET_PORT}/hook`;

interface Shared {
  owner: Account;
  ownerToken: string;
  organization: { id: string; name: string };
  lee: Account;
  priya: Account;
  /** The pending invitation that the dialog of revoking is opened on. */
  jordan: InvitationView;
  monitorId: string;
}

let shared: Shared;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.setTimeout(300_000);
  const api = await newApi();
  try {
    const owner = { ...newAccount('gallery-f5'), displayName: 'Ana Torres' };
    await register(api, owner);
    await verify(api, owner);
    const ownerToken = await login(api, owner);
    const headers = { Authorization: `Bearer ${ownerToken}` };
    const created = await createOrganization(api, ownerToken, 'CharityLink Foundation');
    const renamed = await api.patch(`/api/v1/organizations/${created.id}`, { data: { name: 'CharityLink' }, headers });
    expect(renamed.status(), 'rename organization').toBe(200);
    const organization = { id: created.id, name: 'CharityLink' };
    const userIdOf = async (account: Account) => (await memberOf(api, ownerToken, organization.id, account)).userId;

    // The people: an Owner, an Admin (promoted), a Member and a Viewer; one more who leaves and one who is removed
    const sam = await addMember(api, ownerToken, organization.id, 'MEMBER', 'Sam Lee');
    await changeMemberRole(api, ownerToken, organization.id, await userIdOf(sam), 'ADMIN');
    const lee = await addMember(api, ownerToken, organization.id, 'MEMBER', 'Lee Park');
    const priya = await addMember(api, ownerToken, organization.id, 'VIEWER', 'Priya Rao');
    const tom = await addMember(api, ownerToken, organization.id, 'MEMBER', 'Tom Reyes');
    const dan = await addMember(api, ownerToken, organization.id, 'VIEWER', 'Dan Ortiz');
    const left = await api.delete(`/api/v1/organizations/${organization.id}/members/${await userIdOf(tom)}`, {
      headers: { Authorization: `Bearer ${await login(api, tom)}` },
    });
    expect(left.status(), 'a member leaves').toBe(204);
    const removed = await api.delete(`/api/v1/organizations/${organization.id}/members/${await userIdOf(dan)}`, { headers });
    expect(removed.status(), 'a member is removed').toBe(204);

    // The invitations: two pending (one sent by the Admin) and one revoked
    const jordan = await inviteByApi(api, ownerToken, organization.id, newAccount('jordan').email, 'ADMIN');
    await inviteByApi(api, await login(api, sam), organization.id, newAccount('kim').email, 'VIEWER');
    const revoked = await inviteByApi(api, ownerToken, organization.id, newAccount('old').email, 'MEMBER');
    const revoke = await api.delete(`/api/v1/invitations/${revoked.id}`, { headers });
    expect(revoke.status(), 'revoke invitation').toBe(204);

    // The rest of the history: projects, a monitor, channels and a recipient
    const donations = await createProject(api, ownerToken, organization.id, 'Donations platform');
    const oldDocs = await createProject(api, ownerToken, organization.id, 'Old docs');
    const deleted = await api.delete(`/api/v1/projects/${oldDocs.id}`, { headers });
    expect(deleted.status(), 'delete project').toBe(204);
    const monitor = await createMonitor(api, ownerToken, donations.id, { name: 'Landing page', url: `${TARGET_URL}/ok` });
    for (const action of ['pause', 'resume', 'pause']) {
      const response = await api.post(`/api/v1/monitors/${monitor.id}/${action}`, { headers });
      expect(response.status(), `${action} monitor`).toBe(200);
    }
    const confirmed = newRecipientAddress('ana');
    await createEmailChannel(api, ownerToken, organization.id, { name: 'On-call engineers', recipients: [confirmed] });
    await confirmRecipient(api, confirmTokenOf(await waitForEmail(confirmed, RECIPIENT_CONFIRM_SUBJECT)));
    const bridge = await createWebhookChannel(api, ownerToken, organization.id, { name: 'Slack bridge', url: WEBHOOK_URL });
    const rename = await api.patch(`/api/v1/notification-channels/${bridge.id}`, { data: { name: 'Slack bridge (ops)' }, headers });
    expect(rename.status(), 'rename channel').toBe(200);
    const temporary = await createWebhookChannel(api, ownerToken, organization.id, { name: 'Temporary hook', url: WEBHOOK_URL });
    const dropped = await api.delete(`/api/v1/notification-channels/${temporary.id}`, { headers });
    expect(dropped.status(), 'delete channel').toBe(204);

    shared = { owner, ownerToken, organization, lee, priya, jordan, monitorId: monitor.id };
  } finally {
    await api.dispose();
  }
});

test.afterAll(async () => {
  if (!shared?.monitorId) {
    return;
  }
  const api = await newApi();
  try {
    await pauseMonitors(api, shared.ownerToken, [{ id: shared.monitorId }]);
  } finally {
    await api.dispose();
  }
});

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

async function open(page: Page, path: string, heading1: string | RegExp): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: heading1, exact: typeof heading1 === 'string' })).toBeVisible();
}

async function signedInOwner(page: Page): Promise<void> {
  await signIn(page, shared.owner);
  await expectSignedIn(page);
}

test.describe('gallery of the members', () => {
  test('the list with its invitations, and the dialogs', async ({ page, diagnostics }, testInfo) => {
    await signedInOwner(page);
    await open(page, membersPath(shared.organization.id), 'Members');
    await expect(page.getByRole('table', { name: 'Members', exact: true }).getByRole('row')).toHaveCount(5);
    await expect(page.getByRole('table', { name: 'Invitations', exact: true }).getByRole('row')).toHaveCount(3);
    await captureThemes(page, diagnostics, testInfo, 'members');

    const cancel = async (name: string) => {
      await page.getByRole('dialog', { name }).getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(page.getByRole('dialog', { name })).toBeHidden();
    };

    await page.getByRole('button', { name: 'Change role of Lee Park', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Change role of Lee Park' })).toBeVisible();
    await captureThemes(page, diagnostics, testInfo, 'members-change-role');
    await cancel('Change role of Lee Park');

    await page.getByRole('button', { name: 'Remove Priya Rao', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Remove Priya Rao?' })).toBeVisible();
    await captureThemes(page, diagnostics, testInfo, 'members-remove');
    await cancel('Remove Priya Rao?');

    await page.getByRole('button', { name: `Revoke invitation to ${shared.jordan.email}`, exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Revoke invitation?' })).toBeVisible();
    await captureThemes(page, diagnostics, testInfo, 'members-revoke');
    await cancel('Revoke invitation?');

    // The only Owner cannot leave: the dialog with the answer of the API
    await page.getByRole('button', { name: `Leave ${shared.organization.name}`, exact: true }).click();
    const leave = page.getByRole('dialog', { name: `Leave ${shared.organization.name}?` });
    await expect(leave).toBeVisible();
    await captureThemes(page, diagnostics, testInfo, 'members-leave');
    await leave.getByRole('button', { name: 'Leave organization', exact: true }).click();
    await expect(leave.getByRole('alert')).toBeVisible();
    await captureThemes(page, diagnostics, testInfo, 'members-leave-last-owner');
  });

  test('a Member sees the list without actions', async ({ page, diagnostics }, testInfo) => {
    await signIn(page, shared.lee);
    await expectSignedIn(page);
    await open(page, membersPath(shared.organization.id), 'Members');
    await expect(memberRow(page, 'Lee Park')).toContainText('(you)');
    await expect(page.getByRole('heading', { level: 2, name: 'Invitations', exact: true })).toHaveCount(0);
    await captureThemes(page, diagnostics, testInfo, 'members-as-member');
  });

  test('the invitation form, empty and with a refused address', async ({ page, diagnostics }, testInfo) => {
    await signedInOwner(page);
    await open(page, membersPath(shared.organization.id, '/invite'), 'Invite someone');
    await captureThemes(page, diagnostics, testInfo, 'invite');

    // An address that already belongs to a member: the 409 marks the field
    await page.getByLabel('Email', { exact: true }).fill(shared.lee.email);
    await page.getByRole('group', { name: 'Role', exact: true }).getByText('Admin', { exact: true }).first().click();
    await page.getByRole('button', { name: 'Send invitation', exact: true }).click();
    await expect(page.getByLabel('Email', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    await captureThemes(page, diagnostics, testInfo, 'invite-refused');
  });

  test('what a Member and a Viewer are told about inviting', async ({ page, diagnostics }, testInfo) => {
    await signIn(page, shared.priya);
    await expectSignedIn(page);
    await page.goto(membersPath(shared.organization.id, '/invite'));
    await expect(page.getByText(/You can.t invite people to this organization\./)).toBeVisible();
    await captureThemes(page, diagnostics, testInfo, 'invite-denied');
  });
});

test.describe('gallery of accepting an invitation', () => {
  test('without a session, with the wrong account, with the right one and accepted', async ({ api, browser }, testInfo) => {
    const mia = await createVerifiedAccount(api, 'gallery-mia', 'Mia Chen');
    const zed = await createVerifiedAccount(api, 'gallery-zed', 'Zed Moss');
    await inviteByApi(api, shared.ownerToken, shared.organization.id, mia.email, 'MEMBER');
    const token = await invitationToken(mia.email);

    const visitor = await openVisitor(browser, testInfo);
    try {
      const { page, diagnostics } = visitor;
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await open(page, `/invitations/accept#token=${token}`, 'Sign in to accept your invitation');
      await captureThemes(page, diagnostics, testInfo, 'accept-signed-out');

      await page.getByRole('link', { name: 'Sign in', exact: true }).click();
      await expect(heading(page, 'Sign in')).toBeVisible();
      await fillLogin(page, zed);
      await expect(heading(page, 'Accept your invitation')).toBeVisible();
      await captureThemes(page, diagnostics, testInfo, 'accept-signed-in');

      await page.getByRole('button', { name: 'Accept invitation', exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: /^This invitation doesn.t work$/ })).toBeVisible();
      await captureThemes(page, diagnostics, testInfo, 'accept-wrong-account');

      await page.getByRole('button', { name: 'Use another account', exact: true }).click();
      await expect(heading(page, 'Sign in')).toBeVisible();
      await fillLogin(page, mia);
      await expect(heading(page, 'Accept your invitation')).toBeVisible();
      await page.getByRole('button', { name: 'Accept invitation', exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: /^You.ve joined CharityLink$/ })).toBeVisible();
      await captureThemes(page, diagnostics, testInfo, 'accept-joined');
    } finally {
      await visitor.context.close();
    }
  });

  test('a link without a token', async ({ browser }, testInfo) => {
    const visitor = await openVisitor(browser, testInfo);
    try {
      await visitor.page.emulateMedia({ reducedMotion: 'reduce' });
      await open(visitor.page, '/invitations/accept', /^This invitation link doesn.t work$/);
      await captureThemes(visitor.page, visitor.diagnostics, testInfo, 'accept-no-token');
    } finally {
      await visitor.context.close();
    }
  });
});

test.describe('gallery of the audit log', () => {
  test('the log with every kind of entry, a filter with results and one without', async ({ page, diagnostics }, testInfo) => {
    await signedInOwner(page);
    await open(page, auditLogPath(shared.organization.id), 'Audit log');
    await expect(auditRows(page, 'organization.updated')).toHaveCount(1);
    await expect(auditRows(page, 'recipient.confirmed')).toContainText('Email recipient');
    await expect(auditRows(page, 'monitor.paused').first().getByRole('link', { name: 'View monitor', exact: true })).toBeVisible();
    await captureThemes(page, diagnostics, testInfo, 'audit-log');

    await page.getByLabel('Action', { exact: true }).selectOption({ label: 'Role changed' });
    await expect(page.getByRole('button', { name: 'Clear filters', exact: true })).toHaveCount(1);
    await expect(auditRows(page, 'member.role_changed').first()).toBeVisible();
    await captureThemes(page, diagnostics, testInfo, 'audit-log-filtered');

    await page.getByLabel('Actor', { exact: true }).selectOption({ label: 'Priya Rao' });
    await expect(page.getByText('No entries match these filters.')).toBeVisible();
    await captureThemes(page, diagnostics, testInfo, 'audit-log-no-results');
  });

  test('an organization without entries', async ({ api, page, diagnostics }, testInfo) => {
    const account = await createVerifiedAccount(api, 'gallery-quiet', 'Ana Torres');
    const organization = await createOrganization(api, await login(api, account), 'CharityLink');
    await signIn(page, account);
    await expectSignedIn(page);
    await open(page, auditLogPath(organization.id), 'Audit log');
    await expect(page.getByRole('heading', { level: 2, name: 'No entries yet', exact: true })).toBeVisible();
    await captureThemes(page, diagnostics, testInfo, 'audit-log-empty');
  });

  test('what a Member is told', async ({ page, diagnostics }, testInfo) => {
    await signIn(page, shared.lee);
    await expectSignedIn(page);
    await page.goto(auditLogPath(shared.organization.id));
    await expect(page.getByText(/You don.t have access to the audit log\./)).toBeVisible();
    await captureThemes(page, diagnostics, testInfo, 'audit-log-denied');
  });
});

test.describe('gallery of the account', () => {
  test('the profile and the password, with a wrong current password', async ({ api, page, diagnostics }, testInfo) => {
    const { account } = await createWorkspace(api, { label: 'gallery-account', displayName: 'Ana Torres', organizationName: 'CharityLink' });
    await signIn(page, account);
    await expectSignedIn(page);
    await open(page, '/account', 'Account');
    await expect(page.getByLabel('Display name', { exact: true })).toHaveValue('Ana Torres');
    await captureThemes(page, diagnostics, testInfo, 'account');

    await page.getByLabel('Current password', { exact: true }).fill(`${account.password}-wrong`);
    await page.getByLabel('New password', { exact: true }).fill(newAccount('gallery-new').password);
    await page.getByRole('button', { name: 'Change password', exact: true }).click();
    await expect(page.getByText(/That isn.t your current password\./)).toBeVisible();
    await captureThemes(page, diagnostics, testInfo, 'account-wrong-password');
  });

  test('the notice of the login page after a password change', async ({ api, page, diagnostics }, testInfo) => {
    const account = await createVerifiedAccount(api, 'gallery-changed');
    await signIn(page, account);
    await expectSignedIn(page);
    await open(page, '/account', 'Account');
    await page.getByLabel('Current password', { exact: true }).fill(account.password);
    await page.getByLabel('New password', { exact: true }).fill(newAccount('gallery-changed-new').password);
    await page.getByRole('button', { name: 'Change password', exact: true }).click();
    await expect(page).toHaveURL(/\/login\?reason=password-changed$/);
    await expect(page.getByRole('status').filter({ hasText: 'Your password was changed.' })).toBeVisible();
    await captureThemes(page, diagnostics, testInfo, 'login-password-changed');
  });
});

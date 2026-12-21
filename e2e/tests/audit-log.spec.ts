import type { Page } from '@playwright/test';
import {
  addMember,
  changeMemberRole,
  createOrganization,
  createVerifiedAccount,
  createWorkspace,
  inviteByApi,
  listAuditLog,
  login,
  memberOf,
  newAccount,
  uniqueName,
} from '../support/api';
import { expect, flow, heading } from '../support/fixtures';
import {
  HOSTILE_MEMBER,
  HOSTILE_OWNER,
  auditLogPath,
  auditRows,
  chooseRole,
  collectDialogs,
  expectSignedIn,
  memberRow,
  membersPath,
  navigationLink,
  signIn,
  toast,
} from '../support/ui';

// The audit log of OW-055 against the real application: what a role change leaves in it, the filters (in the query,
// kept on reload), the empty states and names that look like HTML. The entries are written by the server in the
// transaction of each action, so there is nothing to wait for.

/** Today in the browser's time zone as `yyyy-mm-dd`: `To` of the same day still includes it. */
function today(): string {
  return new Date().toLocaleDateString('en-CA');
}

/**
 * Sets a date field. A date input fires `change` when it loses focus in WebKit (the filters apply on `change`), so the
 * field is left, as a person does when moving on.
 */
async function fillDay(page: Page, label: 'From' | 'To', value: string): Promise<void> {
  const field = page.getByLabel(label, { exact: true });
  await field.fill(value);
  await field.blur();
}

flow.describe('audit log', () => {
  flow('a role change shows who did it and what changed, and the filters isolate it and survive a reload', async ({
    api,
    page,
  }) => {
    flow.setTimeout(90_000);
    const workspace = await createWorkspace(api, {
      label: 'audit-owner',
      displayName: uniqueName('Olga'),
      organizationName: uniqueName('Audit org'),
    });
    const ownerToken = await login(api, workspace.account);
    const { account: owner, organization } = workspace;
    const admin = await addMember(api, ownerToken, organization.id, 'ADMIN', uniqueName('Ada'));

    // The role change, from the interface
    await signIn(page, owner);
    await expectSignedIn(page);
    await page.goto(membersPath(organization.id));
    await expect(heading(page, 'Members')).toBeVisible();
    await memberRow(page, admin.displayName).getByRole('button', { name: `Change role of ${admin.displayName}`, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: `Change role of ${admin.displayName}` });
    await expect(dialog).toBeVisible();
    await chooseRole(dialog, 'MEMBER');
    await dialog.getByRole('button', { name: 'Change role', exact: true }).click();
    await expect(toast(page, 'Role changed')).toBeVisible();
    await expect(memberRow(page, admin.displayName)).toContainText('Member');
    expect((await memberOf(api, ownerToken, organization.id, admin)).role).toBe('MEMBER');

    // The audit log lists it first, with the owner as the actor
    await (await navigationLink(page, 'Audit log')).click();
    await expect(heading(page, 'Audit log')).toBeVisible();
    await expect(await navigationLink(page, 'Audit log')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('Entries are kept for 365 days.')).toBeVisible();
    const table = page.getByRole('table', { name: 'Audit log', exact: true });
    await expect(table.getByRole('columnheader')).toContainText(['When', 'Actor', 'Action', 'Details']);
    const change = auditRows(page, 'member.role_changed');
    await expect(change).toHaveCount(1);
    await expect(change).toContainText('Role changed');
    await expect(change).toContainText(owner.displayName);
    await expect(change).toContainText(`${admin.displayName}: Admin → Member`);
    await expect(change).toContainText('Request ID ');
    await expect(table.getByRole('row').nth(1), 'the newest entry comes first').toContainText('member.role_changed');
    await expect(change.locator('time')).toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}T/);
    // The other entries of the organization: the invitation and the joining of the admin
    await expect(auditRows(page, 'invitation.created')).toContainText('Invitation sent');
    await expect(auditRows(page, 'invitation.created')).toContainText('As Admin');
    await expect(auditRows(page, 'member.joined')).toContainText('Member joined');
    await expect(auditRows(page, 'member.joined')).toContainText('As Admin');

    // The filter by action applies when it changes, goes to the query and survives a reload
    const action = page.getByLabel('Action', { exact: true });
    await expect(action).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Clear filters', exact: true })).toHaveCount(0);
    await action.selectOption({ label: 'Role changed' });
    await expect(table.getByRole('row')).toHaveCount(2);
    await expect(change).toHaveCount(1);
    await expect(page).toHaveURL(/[?&]action=member\.role_changed(&|$)/);
    await page.reload();
    await expect(heading(page, 'Audit log')).toBeVisible();
    await expect(page.getByLabel('Action', { exact: true })).toHaveValue('member.role_changed');
    await expect(table.getByRole('row')).toHaveCount(2);

    // The day of `To` is included: the entry of today is still there with From and To set to today
    await fillDay(page, 'From', today());
    await fillDay(page, 'To', today());
    await expect(page).toHaveURL(new RegExp(`from=${today()}`));
    await expect(change).toHaveCount(1);
    expect((await listAuditLog(api, ownerToken, organization.id, { action: 'member.role_changed' })).length).toBe(1);

    // The admin joined but never changed a role: with the action still chosen there are no results, one `Clear filters`, and clearing brings everything back
    await fillDay(page, 'From', '');
    await fillDay(page, 'To', '');
    await page.getByLabel('Actor', { exact: true }).selectOption({ label: admin.displayName });
    await expect(page.getByText('No entries match these filters.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Clear filters', exact: true })).toHaveCount(1);
    await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await expect(page.getByLabel('Actor', { exact: true })).toHaveValue('');
    await expect(page.getByLabel('Action', { exact: true })).toHaveValue('');
    await expect(change).toHaveCount(1);
    await expect(auditRows(page, 'invitation.created')).toHaveCount(1);

    // From after To is an error of the field and sends nothing
    const calls: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/api/v1/') && request.url().includes('/audit-log?')) {
        calls.push(request.url());
      }
    });
    await fillDay(page, 'To', '2026-12-01');
    await page.waitForLoadState('networkidle');
    const before = calls.length;
    await fillDay(page, 'From', '2026-12-21');
    await expect(page.getByText('Must be on or after From.')).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(calls.length, 'requests sent with From after To').toBe(before);
  });

  flow('an organization without changes says so, and the log of another one is not mixed in', async ({ api, page }) => {
    const owner = await createVerifiedAccount(api, 'audit-empty', uniqueName('Eli'));
    const ownerToken = await login(api, owner);
    const quiet = await createOrganization(api, ownerToken, uniqueName('Quiet org'));
    const busy = await createOrganization(api, ownerToken, uniqueName('Busy org'));
    await inviteByApi(api, ownerToken, busy.id, newAccount('audit-busy').email, 'VIEWER');
    expect(await listAuditLog(api, ownerToken, quiet.id), 'the audit log of the quiet organization').toEqual([]);

    await signIn(page, owner);
    await expectSignedIn(page);
    await page.goto(auditLogPath(quiet.id));
    await expect(heading(page, 'Audit log')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'No entries yet', exact: true })).toBeVisible();
    await expect(
      page.getByText('Changes to members, invitations, projects, monitors and channels show up here.'),
    ).toBeVisible();
    await expect(page.getByRole('table', { name: 'Audit log', exact: true })).toHaveCount(0);

    await page.goto(auditLogPath(busy.id));
    await expect(heading(page, 'Audit log')).toBeVisible();
    await expect(auditRows(page, 'invitation.created')).toHaveCount(1);
  });

  flow('names that look like HTML are shown as text in the audit log', async ({ api, page }) => {
    const dialogs = collectDialogs(page);
    const workspace = await createWorkspace(api, {
      label: 'audit-xss',
      displayName: HOSTILE_OWNER,
      organizationName: uniqueName('Audit XSS org'),
    });
    const ownerToken = await login(api, workspace.account);
    const { account: owner, organization } = workspace;
    const member = await addMember(api, ownerToken, organization.id, 'ADMIN', HOSTILE_MEMBER);
    await changeMemberRole(api, ownerToken, organization.id, (await memberOf(api, ownerToken, organization.id, member)).userId, 'MEMBER');

    await signIn(page, owner);
    await expectSignedIn(page);
    await page.goto(auditLogPath(organization.id));
    await expect(heading(page, 'Audit log')).toBeVisible();
    const change = auditRows(page, 'member.role_changed');
    await expect(change).toHaveCount(1);
    // The actor and the member of the details, both as text
    await expect(change).toContainText(HOSTILE_OWNER);
    await expect(change).toContainText(`${HOSTILE_MEMBER}: Admin → Member`);
    // The filter of actors lists the names as text too
    await expect(page.getByLabel('Actor', { exact: true }).locator('option', { hasText: HOSTILE_MEMBER })).toHaveCount(1);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('img[src="x"]'), 'no element was created from the names').toHaveCount(0);
    expect(dialogs, 'no dialog opened by the names').toEqual([]);
  });
});

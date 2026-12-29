import type { APIRequestContext, Page } from '@playwright/test';
import {
  Account,
  acceptStatus,
  addMember,
  changeMemberRole,
  createVerifiedAccount,
  createWorkspace,
  inviteByApi,
  invitationToken,
  listInvitations,
  listMembers,
  login,
  memberOf,
  newAccount,
  organizationStatus,
  uniqueName,
} from '../support/api';
import { expect, flow, heading } from '../support/fixtures';
import { INVITATION_SUBJECT, tokenOf, waitForEmail } from '../support/mailpit';
import {
  auditLogPath,
  chooseRole,
  collectDialogs,
  escapeRegExp,
  expectNotKept,
  expectRolesOffered,
  expectSignedIn,
  fillLogin,
  fragmentOf,
  HOSTILE_MEMBER,
  HOSTILE_OWNER,
  invitationRow,
  memberRow,
  membersPath,
  navigationLink,
  openVisitor,
  signIn,
  toast,
  watchRequestUrls,
} from '../support/ui';

// The members and invitations of OW-055 against the real application, written against the contract of the phase:
// inviting and accepting with a second account (the token only in memory), what each role sees and may do, resending
// and revoking, the last OWNER, leaving, the links that do not work, and names that look like HTML. The data of each
// test is its own (accounts, organizations and addresses are unique): the base is shared.

const NO_INVITE = /You can.t invite people to this organization\./;
const NO_AUDIT = /You don.t have access to the audit log\./;

/** An organization with an owner whose name is unique, and whose organization name is too. */
async function ownedOrganization(api: APIRequestContext, label: string, displayName?: string) {
  const workspace = await createWorkspace(api, {
    label,
    displayName: displayName ?? uniqueName('Owner'),
    organizationName: uniqueName('Members org'),
  });
  const ownerToken = await login(api, workspace.account);
  return { owner: workspace.account, ownerToken, organization: workspace.organization };
}

flow.describe('members and invitations', () => {
  flow('an owner invites someone as Admin and they accept the link of the email, with the token only in memory', async ({
    api,
    page,
    browser,
  }, testInfo) => {
    flow.setTimeout(90_000);
    const { owner, organization } = await ownedOrganization(api, 'invite-owner');
    const invitee = await createVerifiedAccount(api, 'invitee', uniqueName('Iris'));

    // The owner invites from the interface: the form asks for the least privilege by default
    await signIn(page, owner);
    await expectSignedIn(page);
    await page.goto(membersPath(organization.id));
    await expect(heading(page, 'Members')).toBeVisible();
    await expect(await navigationLink(page, 'Members')).toHaveAttribute('aria-current', 'page');
    await page.getByRole('link', { name: 'Invite someone', exact: true }).click();
    await expect(heading(page, 'Invite someone')).toBeVisible();
    await expect(await navigationLink(page, 'Members')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('group', { name: 'Role', exact: true }).getByRole('radio', { name: /^Viewer\b/ })).toBeChecked();
    await expectRolesOffered(page, ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER']);
    await page.getByLabel('Email', { exact: true }).fill(invitee.email);
    await chooseRole(page, 'ADMIN');
    await page.getByRole('button', { name: 'Send invitation', exact: true }).click();
    await expect(toast(page, 'Invitation sent')).toBeVisible();
    await expect(heading(page, 'Members')).toBeVisible();
    const pending = invitationRow(page, invitee.email);
    await expect(pending).toContainText('Pending');
    await expect(pending).toContainText('Admin');
    await expect(pending).toContainText(owner.displayName);

    // The person invited opens the link of the email without a session
    const emailText = await waitForEmail(invitee.email, INVITATION_SUBJECT);
    expect(emailText, 'the email links to the acceptance page, with the token in the fragment').toMatch(
      /\/invitations\/accept#token=oit_/,
    );
    const token = tokenOf(emailText);
    const visitor = await openVisitor(browser, testInfo);
    const posts: string[] = [];
    visitor.page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/api/v1/invitations/accept')) {
        posts.push(request.url());
      }
    });
    const requestUrls = watchRequestUrls(visitor.page);
    try {
      await visitor.page.goto(`/invitations/accept#token=${token}`);
      await expect(heading(visitor.page, 'Sign in to accept your invitation')).toBeVisible();
      expect(fragmentOf(visitor.page), 'the token is gone from the URL').toBe('');
      await expectNotKept(visitor.page, token);
      await expect(visitor.page.getByRole('link', { name: 'Create an account', exact: true })).toBeVisible();

      // Signing in goes to the login page and comes back with the token in memory, not in the URL
      await visitor.page.getByRole('link', { name: 'Sign in', exact: true }).click();
      await expect(heading(visitor.page, 'Sign in')).toBeVisible();
      expect(new URL(visitor.page.url()).searchParams.get('returnUrl'), 'where the login returns to').toBe(
        '/invitations/accept',
      );
      await expectNotKept(visitor.page, token);
      await fillLogin(visitor.page, invitee);
      await expect(heading(visitor.page, 'Accept your invitation')).toBeVisible();
      await expect(visitor.page.getByText(invitee.email, { exact: false }).first()).toBeVisible();
      await expectNotKept(visitor.page, token);

      // Nothing is accepted by loading the page: it waits for the click
      await visitor.page.waitForLoadState('networkidle');
      expect(posts, 'no acceptance before the click').toEqual([]);
      await visitor.page.getByRole('button', { name: 'Accept invitation', exact: true }).click();
      await expect(
        visitor.page.getByRole('heading', { level: 1, name: new RegExp(`^You.ve joined ${escapeRegExp(organization.name)}$`) }),
      ).toBeVisible();
      await expect(visitor.page.getByText('Your role is Admin.')).toBeVisible();
      expect(posts).toHaveLength(1);
      await expectNotKept(visitor.page, token);

      // The shell already knows the new organization and the role: the list of members shows them as an Admin
      await visitor.page.getByRole('link', { name: `Go to ${organization.name}`, exact: true }).click();
      await expectSignedIn(visitor.page);
      await expect(await navigationLink(visitor.page, 'Audit log')).toBeVisible();
      await (await navigationLink(visitor.page, 'Members')).click();
      await expect(heading(visitor.page, 'Members')).toBeVisible();
      const own = memberRow(visitor.page, invitee.displayName);
      await expect(own).toContainText('(you)');
      await expect(own).toContainText('Admin');
      expect(requestUrls.filter((url) => url.includes(token)), 'requests that carried the token').toEqual([]);
      await expectNotKept(visitor.page, token);
      visitor.diagnostics.assertClean();
    } finally {
      await visitor.context.close();
    }

    // The owner sees the invitation gone and the new member, with the role of the invitation
    await page.reload();
    await expect(heading(page, 'Members')).toBeVisible();
    await expect(memberRow(page, invitee.displayName)).toContainText('Admin');
    await expect(page.getByText('No pending invitations.')).toBeVisible();
  });

  flow('an invitation for another address does not work, keeps the link for the right account and says why', async ({
    api,
    page,
  }) => {
    flow.setTimeout(90_000);
    const { ownerToken, organization } = await ownedOrganization(api, 'wrong-owner');
    const invited = await createVerifiedAccount(api, 'invited', uniqueName('Nora'));
    const stranger = await createVerifiedAccount(api, 'stranger', uniqueName('Sam'));
    await inviteByApi(api, ownerToken, organization.id, invited.email, 'MEMBER');
    const token = await invitationToken(invited.email);
    const posts: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/api/v1/invitations/accept')) {
        posts.push(request.url());
      }
    });

    await page.goto(`/invitations/accept#token=${token}`);
    await expect(heading(page, 'Sign in to accept your invitation')).toBeVisible();
    await page.getByRole('link', { name: 'Sign in', exact: true }).click();
    await fillLogin(page, stranger);
    await expect(heading(page, 'Accept your invitation')).toBeVisible();
    await page.getByRole('button', { name: 'Accept invitation', exact: true }).click();

    // The same answer as for any token that is of no use: it does not say whom the invitation was for
    await expect(page.getByRole('heading', { level: 1, name: /^This invitation doesn.t work$/ })).toBeVisible();
    await expect(page.getByText(stranger.email, { exact: false }).first()).toBeVisible();
    expect(posts).toHaveLength(1);
    await expectNotKept(page, token);

    // The link is still good for the account it was sent to: signing out keeps it in memory
    await page.getByRole('button', { name: 'Use another account', exact: true }).click();
    await expect(heading(page, 'Sign in')).toBeVisible();
    expect(new URL(page.url()).searchParams.get('returnUrl')).toBe('/invitations/accept');
    await expectNotKept(page, token);
    await fillLogin(page, invited);
    await expect(heading(page, 'Accept your invitation')).toBeVisible();
    await page.getByRole('button', { name: 'Accept invitation', exact: true }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: new RegExp(`^You.ve joined ${escapeRegExp(organization.name)}$`) }),
    ).toBeVisible();
    await expect(page.getByText('Your role is Member.')).toBeVisible();
    expect(posts).toHaveLength(2);
    expect((await listMembers(api, ownerToken, organization.id)).map((member) => member.email)).toContain(invited.email);
  });

  flow('a link without a token says so, with or without a session, and sends nothing', async ({ api, page, browser }, testInfo) => {
    const account = await createVerifiedAccount(api, 'notoken');
    const posts: string[] = [];
    const watch = (target: Page) =>
      target.on('request', (request) => {
        if (request.method() === 'POST' && request.url().includes('/invitations/accept')) {
          posts.push(request.url());
        }
      });

    const visitor = await openVisitor(browser, testInfo);
    try {
      watch(visitor.page);
      await visitor.page.goto('/invitations/accept');
      await expect(visitor.page.getByRole('heading', { level: 1, name: /^This invitation link doesn.t work$/ })).toBeVisible();
      await expect(
        visitor.page.getByText(
          'Open the link in the invitation email again. If it still fails, ask the person who invited you for a new one.',
        ),
      ).toBeVisible();
      visitor.diagnostics.assertClean();
    } finally {
      await visitor.context.close();
    }

    watch(page);
    await signIn(page, account);
    await expectSignedIn(page);
    await page.goto('/invitations/accept');
    await expect(page.getByRole('heading', { level: 1, name: /^This invitation link doesn.t work$/ })).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(posts).toEqual([]);
  });

  flow('a MEMBER and a VIEWER see the members but cannot invite or read the audit log', async ({ api, page, browser }, testInfo) => {
    flow.setTimeout(90_000);
    const { owner, ownerToken, organization } = await ownedOrganization(api, 'roles-owner');
    const member = await addMember(api, ownerToken, organization.id, 'MEMBER', uniqueName('Mia'));
    const viewer = await addMember(api, ownerToken, organization.id, 'VIEWER', uniqueName('Vic'));

    const check = async (target: Page, account: Account, role: 'MEMBER' | 'VIEWER') => {
      const calls: string[] = [];
      target.on('request', (request) => {
        if (/\/api\/v1\/.*(audit-log|invitations)/.test(request.url())) {
          calls.push(`${request.method()} ${request.url()}`);
        }
      });
      await signIn(target, account);
      await expectSignedIn(target);
      await target.goto(membersPath(organization.id));
      await expect(heading(target, 'Members')).toBeVisible();
      await expect(target.getByRole('table', { name: 'Members', exact: true })).toBeVisible();
      await expect(target.getByRole('link', { name: 'Invite someone', exact: true })).toHaveCount(0);
      await expect(target.getByRole('heading', { level: 2, name: 'Invitations', exact: true })).toHaveCount(0);
      await expect(target.getByRole('table', { name: 'Invitations', exact: true })).toHaveCount(0);
      await expect(await navigationLink(target, 'Members')).toBeVisible();
      await expect(await navigationLink(target, 'Audit log')).toHaveCount(0);

      // The actions of the rows: none on the owner's, leaving on their own, and lowering their own role only if there is a lower one
      await expect(memberRow(target, owner.displayName).getByRole('button')).toHaveCount(0);
      const own = memberRow(target, account.displayName);
      await expect(own).toContainText('(you)');
      await expect(own.getByRole('button', { name: `Leave ${organization.name}`, exact: true })).toBeVisible();
      await expect(own.getByRole('button', { name: `Remove ${account.displayName}`, exact: true })).toHaveCount(0);
      await expect(own.getByRole('button', { name: `Change role of ${account.displayName}`, exact: true })).toHaveCount(
        role === 'MEMBER' ? 1 : 0,
      );

      await target.goto(auditLogPath(organization.id));
      await expect(target.getByText(NO_AUDIT)).toBeVisible();
      await target.goto(membersPath(organization.id, '/invite'));
      await expect(target.getByText(NO_INVITE)).toBeVisible();
      await expect(target.getByLabel('Email', { exact: true })).toHaveCount(0);
      await expect(target.getByRole('button', { name: 'Send invitation', exact: true })).toHaveCount(0);
      await target.waitForLoadState('networkidle');
      expect(calls, `${role} calls no endpoint of the audit log or the invitations`).toEqual([]);
    };

    await check(page, member, 'MEMBER');
    const second = await openVisitor(browser, testInfo);
    try {
      await check(second.page, viewer, 'VIEWER');
      second.diagnostics.assertClean();
    } finally {
      await second.context.close();
    }

    // The API keeps refusing what the interface does not show
    const memberToken = await login(api, member);
    const response = await api.get(`/api/v1/organizations/${organization.id}/audit-log`, {
      headers: { Authorization: `Bearer ${memberToken}` },
    });
    expect(response.status(), 'a member reads the audit log').toBe(403);
    expect(
      (await api.get(`/api/v1/organizations/${organization.id}/invitations`, { headers: { Authorization: `Bearer ${memberToken}` } })).status(),
      'a member lists the invitations',
    ).toBe(403);
  });

  flow('an ADMIN invites only Member and Viewer and has no actions on the rows of Owners and Admins', async ({ api, page }) => {
    flow.setTimeout(90_000);
    const { owner, ownerToken, organization } = await ownedOrganization(api, 'admin-owner');
    const admin = await addMember(api, ownerToken, organization.id, 'ADMIN', uniqueName('Ada'));
    const otherAdmin = await addMember(api, ownerToken, organization.id, 'ADMIN', uniqueName('Bea'));
    const member = await addMember(api, ownerToken, organization.id, 'MEMBER', uniqueName('Mo'));
    const viewer = await addMember(api, ownerToken, organization.id, 'VIEWER', uniqueName('Vi'));

    await signIn(page, admin);
    await expectSignedIn(page);
    await page.goto(membersPath(organization.id));
    await expect(heading(page, 'Members')).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Invitations', exact: true })).toBeVisible();
    await expect(await navigationLink(page, 'Audit log')).toBeVisible();

    // The rows: nothing on the owner's or on another admin's, and only the allowed actions on the rest
    for (const untouchable of [owner, otherAdmin]) {
      await expect(memberRow(page, untouchable.displayName)).toBeVisible();
      await expect(memberRow(page, untouchable.displayName).getByRole('button')).toHaveCount(0);
    }
    for (const touchable of [member, viewer]) {
      const row = memberRow(page, touchable.displayName);
      await expect(row.getByRole('button', { name: `Change role of ${touchable.displayName}`, exact: true })).toBeVisible();
      await expect(row.getByRole('button', { name: `Remove ${touchable.displayName}`, exact: true })).toBeVisible();
    }
    const own = memberRow(page, admin.displayName);
    await expect(own.getByRole('button', { name: `Leave ${organization.name}`, exact: true })).toBeVisible();
    await expect(own.getByRole('button', { name: `Remove ${admin.displayName}`, exact: true })).toHaveCount(0);

    // Changing a Member offers only the other role it may give: Viewer
    await memberRow(page, member.displayName).getByRole('button', { name: `Change role of ${member.displayName}`, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: `Change role of ${member.displayName}` });
    await expect(dialog).toBeVisible();
    await expectRolesOffered(dialog, ['VIEWER']);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden();

    // Inviting offers Member and Viewer, with Viewer chosen
    await page.getByRole('link', { name: 'Invite someone', exact: true }).click();
    await expect(heading(page, 'Invite someone')).toBeVisible();
    await expectRolesOffered(page, ['MEMBER', 'VIEWER']);
    await expect(page.getByRole('group', { name: 'Role', exact: true }).getByRole('radio', { name: /^Viewer\b/ })).toBeChecked();

    // The API keeps refusing what the interface does not offer
    const adminToken = await login(api, admin);
    const invited = await api.post(`/api/v1/organizations/${organization.id}/invitations`, {
      data: { email: newAccount('denied').email, role: 'ADMIN' },
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(invited.status(), 'an admin invites an admin').toBe(403);
  });

  flow('resends and revokes an invitation, and the links of the emails stop working', async ({ api, page }) => {
    flow.setTimeout(90_000);
    const { owner, ownerToken, organization } = await ownedOrganization(api, 'resend-owner');
    const invitee = await createVerifiedAccount(api, 'resend-invitee', uniqueName('Rui'));
    const inviteeToken = await login(api, invitee);
    await inviteByApi(api, ownerToken, organization.id, invitee.email, 'MEMBER');
    const first = await invitationToken(invitee.email);

    await signIn(page, owner);
    await expectSignedIn(page);
    await page.goto(membersPath(organization.id));
    await expect(heading(page, 'Members')).toBeVisible();
    await expect(invitationRow(page, invitee.email)).toContainText('Pending');

    // Resending sends a new email and the previous link dies at once
    await page.getByRole('button', { name: `Resend invitation to ${invitee.email}`, exact: true }).click();
    await expect(toast(page, 'Invitation sent again')).toBeVisible();
    // On a phone the toast slides in over the buttons of the last row: a tap on its edge in that moment is lost
    await page.getByRole('button', { name: 'Dismiss notification', exact: true }).click();
    await expect(toast(page, 'Invitation sent again')).toHaveCount(0);
    const second = await invitationToken(invitee.email, 1);
    expect(second).not.toBe(first);
    expect(await acceptStatus(api, inviteeToken, first), 'the link of the first email').toBe(400);

    // Revoking asks first; cancelling leaves everything as it was
    await page.getByRole('button', { name: `Revoke invitation to ${invitee.email}`, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Revoke invitation?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('The link in the email stops working at once.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(invitationRow(page, invitee.email)).toBeVisible();

    await page.getByRole('button', { name: `Revoke invitation to ${invitee.email}`, exact: true }).click();
    await dialog.getByRole('button', { name: 'Revoke invitation', exact: true }).click();
    await expect(toast(page, 'Invitation revoked')).toBeVisible();
    await expect(invitationRow(page, invitee.email)).toHaveCount(0);
    await expect(page.getByText('No pending invitations.')).toBeVisible();
    expect(await acceptStatus(api, inviteeToken, second), 'the link of the last email').toBe(400);
    expect(await listInvitations(api, ownerToken, organization.id)).toEqual([]);
  });

  flow('removes a member, the last OWNER cannot leave or step down, and an OWNER leaves once there is another', async ({
    api,
    page,
  }) => {
    flow.setTimeout(90_000);
    const { owner, ownerToken, organization } = await ownedOrganization(api, 'leave-owner');
    const next = await addMember(api, ownerToken, organization.id, 'MEMBER', uniqueName('Nia'));
    const leaving = await addMember(api, ownerToken, organization.id, 'VIEWER', uniqueName('Leo'));

    await signIn(page, owner);
    await expectSignedIn(page);
    await page.goto(membersPath(organization.id));
    await expect(heading(page, 'Members')).toBeVisible();

    // Removing: the dialog says what it costs, cancelling does nothing
    await memberRow(page, leaving.displayName).getByRole('button', { name: `Remove ${leaving.displayName}`, exact: true }).click();
    const remove = page.getByRole('dialog', { name: `Remove ${leaving.displayName}?` });
    await expect(remove).toBeVisible();
    await expect(
      remove.getByText(`They lose access to ${organization.name} at once. Invitations they sent are revoked.`),
    ).toBeVisible();
    await remove.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(remove).toBeHidden();
    await expect(memberRow(page, leaving.displayName)).toBeVisible();
    await memberRow(page, leaving.displayName).getByRole('button', { name: `Remove ${leaving.displayName}`, exact: true }).click();
    await remove.getByRole('button', { name: 'Remove member', exact: true }).click();
    await expect(toast(page, 'Member removed')).toBeVisible();
    await expect(memberRow(page, leaving.displayName)).toHaveCount(0);
    expect((await listMembers(api, ownerToken, organization.id)).map((item) => item.email)).not.toContain(leaving.email);

    // The only OWNER cannot leave: the API's 409 shows inside the dialog, which stays open
    const own = memberRow(page, owner.displayName);
    await own.getByRole('button', { name: `Leave ${organization.name}`, exact: true }).click();
    const leave = page.getByRole('dialog', { name: `Leave ${organization.name}?` });
    await expect(leave).toBeVisible();
    await expect(leave.getByText('You lose access at once. To come back, someone has to invite you again.')).toBeVisible();
    await leave.getByRole('button', { name: 'Leave organization', exact: true }).click();
    await expect(leave.getByRole('alert')).toBeVisible();
    await expect(leave).toBeVisible();
    await leave.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(leave).toBeHidden();

    // Nor can they step down
    await own.getByRole('button', { name: `Change role of ${owner.displayName}`, exact: true }).click();
    const change = page.getByRole('dialog', { name: `Change role of ${owner.displayName}` });
    await expect(change).toBeVisible();
    await expectRolesOffered(change, ['ADMIN', 'MEMBER', 'VIEWER']);
    await chooseRole(change, 'VIEWER');
    await change.getByRole('button', { name: 'Change role', exact: true }).click();
    await expect(change.getByRole('alert')).toBeVisible();
    await expect(change).toBeVisible();
    await change.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(change).toBeHidden();
    expect((await memberOf(api, ownerToken, organization.id, owner)).role).toBe('OWNER');

    // With a second OWNER, leaving works: the toast, the end of the access and the page of an account without organizations
    await changeMemberRole(api, ownerToken, organization.id, (await memberOf(api, ownerToken, organization.id, next)).userId, 'OWNER');
    await page.reload();
    await expect(heading(page, 'Members')).toBeVisible();
    await expect(memberRow(page, next.displayName)).toContainText('Owner');
    await memberRow(page, owner.displayName).getByRole('button', { name: `Leave ${organization.name}`, exact: true }).click();
    await leave.getByRole('button', { name: 'Leave organization', exact: true }).click();
    await expect(toast(page, `You left ${organization.name}`)).toBeVisible();
    await expect(heading(page, 'No organizations yet')).toBeVisible();
    expect(await organizationStatus(api, ownerToken, organization.id), 'the old owner is no longer a member').toBe(404);
  });

  flow('names that look like HTML are shown as text in the members and the invitations', async ({ api, page }) => {
    const dialogs = collectDialogs(page);
    const { owner, ownerToken, organization } = await ownedOrganization(api, 'xss-owner', HOSTILE_OWNER);
    await addMember(api, ownerToken, organization.id, 'MEMBER', HOSTILE_MEMBER);
    await inviteByApi(api, ownerToken, organization.id, newAccount('xss-invitee').email, 'VIEWER');

    await signIn(page, owner);
    await expectSignedIn(page);
    await page.goto(membersPath(organization.id));
    await expect(heading(page, 'Members')).toBeVisible();
    await expect(memberRow(page, HOSTILE_OWNER)).toContainText(`${HOSTILE_OWNER} (you)`);
    await expect(memberRow(page, HOSTILE_MEMBER)).toContainText(HOSTILE_MEMBER);
    // The same owner, as the name of who invited
    await expect(page.getByRole('table', { name: 'Invitations', exact: true }).getByRole('row').nth(1)).toContainText(HOSTILE_OWNER);
    await expect(page.getByRole('button', { name: `Change role of ${HOSTILE_MEMBER}`, exact: true })).toBeVisible();
    // The dialog, with the name in its title
    await page.getByRole('button', { name: `Remove ${HOSTILE_MEMBER}`, exact: true }).click();
    await expect(page.getByRole('dialog', { name: `Remove ${HOSTILE_MEMBER}?` })).toBeVisible();
    await page.keyboard.press('Escape');

    await page.waitForLoadState('networkidle');
    await expect(page.locator('img[src="x"]'), 'no element was created from the names').toHaveCount(0);
    expect(dialogs, 'no dialog opened by the names').toEqual([]);
    // The account menu carries the name of the account too
    await expect(page.getByRole('banner').getByRole('button', { name: `${HOSTILE_OWNER}, account menu`, exact: true })).toBeVisible();
  });
});

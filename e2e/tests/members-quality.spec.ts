import type { Page } from '@playwright/test';
import {
  addMember,
  changeMemberRole,
  createOrganization,
  createWorkspace,
  inviteByApi,
  login,
  memberOf,
  newAccount,
  uniqueName,
} from '../support/api';
import { expect, flow } from '../support/fixtures';
import {
  auditLogPath,
  collectAxe,
  expectNoHorizontalOverflow,
  expectSignedIn,
  membersPath,
  openVisitor,
  signIn,
} from '../support/ui';

// The quality of the pages of OW-055 on the real application: no serious or critical axe violation in light and dark,
// nothing wider than the screen (the tables on a phone), and, through the diagnostics of the fixtures, no CSP violation
// or console error at any point. One organization with every role, a pending invitation and some history, so that the
// lists have rows and the dialogs have something to ask about.

interface Check {
  path: string;
  h1: string | RegExp;
  /** What the page needs before it is looked at: a dialog open, a filter chosen. */
  prepare?: (page: Page) => Promise<void>;
  /** A name for the report, when the path alone does not tell the states apart. */
  state?: string;
}

async function run(page: Page, checks: Check[], colorScheme: 'light' | 'dark', failures: string[]): Promise<void> {
  await page.emulateMedia({ colorScheme });
  for (const { path, h1, prepare, state } of checks) {
    // A fragment that only changes is not a navigation of the application: go through a blank page in between
    await page.goto('about:blank');
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: h1, exact: typeof h1 === 'string' })).toBeVisible();
    if (prepare) {
      await prepare(page);
    }
    await page.waitForLoadState('networkidle');
    const label = `${path.replaceAll(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id').replace(/#token=.*/, '#token')}${state ? ` (${state})` : ''} (${colorScheme})`;
    await collectAxe(page, label, failures);
    await expectNoHorizontalOverflow(page);
  }
}

flow('the pages of members, audit log, account and invitations are accessible and fit the screen', async ({
  api,
  page,
  browser,
}, testInfo) => {
  flow.setTimeout(300_000);
  const workspace = await createWorkspace(api, {
    label: 'quality-owner',
    displayName: uniqueName('Quinn'),
    organizationName: uniqueName('Quality org'),
  });
  const ownerToken = await login(api, workspace.account);
  const { account: owner, organization } = workspace;
  const member = await addMember(api, ownerToken, organization.id, 'MEMBER', uniqueName('Mel'));
  await addMember(api, ownerToken, organization.id, 'VIEWER', uniqueName('Vera'));
  const admin = await addMember(api, ownerToken, organization.id, 'ADMIN', uniqueName('Ari'));
  await changeMemberRole(api, ownerToken, organization.id, (await memberOf(api, ownerToken, organization.id, admin)).userId, 'MEMBER');
  const pendingEmail = newAccount('quality-pending').email;
  await inviteByApi(api, ownerToken, organization.id, pendingEmail, 'VIEWER');
  const quiet = await createOrganization(api, ownerToken, uniqueName('Quiet org'));

  const openDialog = (name: string, buttonName: string) => async (current: Page) => {
    await current.getByRole('button', { name: buttonName, exact: true }).click();
    await expect(current.getByRole('dialog', { name })).toBeVisible();
  };
  const signedInPages: Check[] = [
    { path: membersPath(organization.id), h1: 'Members' },
    {
      path: membersPath(organization.id),
      h1: 'Members',
      state: 'change role',
      prepare: openDialog(`Change role of ${member.displayName}`, `Change role of ${member.displayName}`),
    },
    {
      path: membersPath(organization.id),
      h1: 'Members',
      state: 'revoke',
      prepare: openDialog('Revoke invitation?', `Revoke invitation to ${pendingEmail}`),
    },
    { path: membersPath(organization.id, '/invite'), h1: 'Invite someone' },
    { path: auditLogPath(organization.id), h1: 'Audit log' },
    {
      path: auditLogPath(organization.id, '?action=member.left'),
      h1: 'Audit log',
      state: 'no results',
      prepare: async (current) => {
        await expect(current.getByText('No entries match these filters.')).toBeVisible();
      },
    },
    { path: auditLogPath(quiet.id), h1: 'Audit log', state: 'empty' },
    { path: '/account', h1: 'Account' },
    { path: '/invitations/accept#token=oit_this-token-does-not-exist', h1: 'Accept your invitation', state: 'with a session' },
  ];
  const visitorPages: Check[] = [
    { path: '/invitations/accept', h1: /^This invitation link doesn.t work$/, state: 'no token' },
    {
      path: '/invitations/accept#token=oit_this-token-does-not-exist',
      h1: 'Sign in to accept your invitation',
      state: 'no session',
    },
  ];

  const failures: string[] = [];
  await signIn(page, owner);
  await expectSignedIn(page);
  const visitor = await openVisitor(browser, testInfo);
  try {
    for (const colorScheme of ['light', 'dark'] as const) {
      await run(page, signedInPages, colorScheme, failures);
      await run(visitor.page, visitorPages, colorScheme, failures);
    }
    visitor.diagnostics.assertClean();
  } finally {
    await visitor.context.close();
  }
  expect(failures, 'pages with serious or critical axe violations').toEqual([]);
});

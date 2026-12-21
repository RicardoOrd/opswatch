import { Browser, Locator, Page, TestInfo, expect } from '@playwright/test';
import { Account, Role } from './api';
import { Diagnostics, expectNoSeriousViolations, watchContext } from './fixtures';

/** The fragment of the current URL: the pages that read a token from it must leave it empty. */
export function fragmentOf(page: Page): string {
  return new URL(page.url()).hash;
}

/** Signs in through the login page. The caller waits for whatever it expects next. */
export async function fillLogin(page: Page, account: Pick<Account, 'email' | 'password'>): Promise<void> {
  await page.getByLabel('Email', { exact: true }).fill(account.email);
  await page.getByLabel('Password', { exact: true }).fill(account.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

export async function signIn(page: Page, account: Pick<Account, 'email' | 'password'>, returnUrl?: string) {
  await page.goto(returnUrl === undefined ? '/login' : `/login?returnUrl=${encodeURIComponent(returnUrl)}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
  await fillLogin(page, account);
}

/** The shell with a session: the account menu is there. */
export async function expectSignedIn(page: Page): Promise<void> {
  await expect(page.getByRole('banner').getByRole('button', { name: /account menu$/i })).toBeVisible();
  // Loaded for good: a `page.goto` that cancels a load in progress makes WebKit log the module script as failed, an
  // error that the diagnostics of the test would blame on the application
  await page.waitForLoadState('networkidle');
}

export async function openAccountMenu(page: Page): Promise<void> {
  await page.getByRole('button', { name: /account menu$/i }).click();
}

export async function signOut(page: Page): Promise<void> {
  await openAccountMenu(page);
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
}

/** Everything the page keeps in the browser. Only `ow-theme` is allowed. */
export async function browserStorage(page: Page): Promise<{ local: string[]; session: string[] }> {
  return page.evaluate(() => ({
    local: Object.keys(localStorage),
    session: Object.keys(sessionStorage),
  }));
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * On a phone the navigation is folded under a "Navigation" button; on a desktop the button is not shown and the links
 * are already there. Opens it when it is needed.
 */
export async function openNavigation(page: Page): Promise<void> {
  const toggle = page.getByRole('button', { name: 'Navigation', exact: true });
  if ((await toggle.isVisible()) && (await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click();
  }
}

/** The theme from the account menu (System, Light or Dark). Opens the menu only if the choice is not on screen. */
export async function chooseTheme(page: Page, name: 'System' | 'Light' | 'Dark'): Promise<void> {
  const item = page.getByRole('menuitemradio', { name, exact: true });
  if (!(await item.isVisible())) {
    await openAccountMenu(page);
  }
  await item.click();
}

/** The success toast of the shell: a `role="status"` live region (contract of the F3). */
export function toast(page: Page, text: string) {
  return page.getByRole('status').filter({ hasText: text });
}

/** The selector of the organization or of the project in the header, opened. */
export async function openShellMenu(page: Page, selector: 'Organization' | 'Project'): Promise<void> {
  await page
    .getByRole('banner')
    .getByRole('button', { name: new RegExp(`^${selector}:`) })
    .click();
}

/**
 * Fills a form control by its label, whatever it is: a text or number input is filled, a `<select>` is chosen by
 * the text of its option.
 */
export async function fillField(page: Page, label: string, value: string): Promise<void> {
  const control = page.getByLabel(label, { exact: true });
  const tag = await control.evaluate((element) => element.tagName);
  if (tag === 'SELECT') {
    await control.selectOption({ label: value });
  } else {
    await control.fill(value);
  }
}

/** The row of the table `aria-label="Monitors"` that has the monitor's name. */
export function monitorRow(page: Page, name: string) {
  return page.getByRole('table', { name: 'Monitors', exact: true }).getByRole('row').filter({ hasText: name });
}

/** The state badge of the detail of a monitor: the label of the status (`Up`, `Paused`...). */
export function statusBadge(page: Page, label: string) {
  return page.getByText(label, { exact: true }).first();
}

/** The page does not scroll sideways: nothing is wider than the viewport. */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    body: document.body.scrollWidth - document.documentElement.clientWidth,
  }));
  expect(Math.max(overflow.document, overflow.body), 'horizontal overflow in pixels').toBeLessThanOrEqual(0);
}

// --- Incidents and notification channels (OW-054) ---

export const incidentsPath = (organizationId: string, suffix = '') => `/orgs/${organizationId}/incidents${suffix}`;
export const channelsPath = (organizationId: string, suffix = '') => `/orgs/${organizationId}/channels${suffix}`;
export const monitorsPath = (organizationId: string, projectId: string, suffix = '') =>
  `/orgs/${organizationId}/projects/${projectId}/monitors${suffix}`;

/** The row of the table `aria-label="Incidents"` of the monitor with this name. */
export function incidentRow(page: Page, monitorName: string) {
  return page.getByRole('table', { name: 'Incidents', exact: true }).getByRole('row').filter({ hasText: monitorName });
}

/** The row of the table `aria-label="Notification channels"` of the channel with this name. */
export function channelRow(page: Page, name: string) {
  return page
    .getByRole('table', { name: 'Notification channels', exact: true })
    .getByRole('row')
    .filter({ hasText: name });
}

/** The h1 of a page whose text has a typographic apostrophe or a straight one: `You're unsubscribed`. */
export function headingLike(page: Page, pattern: RegExp) {
  return page.getByRole('heading', { level: 1, name: pattern });
}

/** The link of the main navigation (`Incidents`, `Notification channels`...); on a phone it opens the navigation first. */
export async function navigationLink(page: Page, name: string) {
  await openNavigation(page);
  return page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true });
}

/**
 * A visitor: another browser context without a session, with the same device and base URL as the project of the test
 * (the public pages of the recipients are opened by people who have no account). Its diagnostics are the visitor's own;
 * the caller asserts them. Close the context at the end of the test.
 */
export async function openVisitor(browser: Browser, testInfo: TestInfo) {
  const { baseURL, ignoreHTTPSErrors, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const context = await browser.newContext({
    baseURL,
    ignoreHTTPSErrors,
    viewport,
    userAgent,
    deviceScaleFactor,
    isMobile,
    hasTouch,
  });
  const diagnostics: Diagnostics = await watchContext(context);
  const page = await context.newPage();
  return { context, page, diagnostics };
}

/** axe on the page; what it finds is added to `failures` so that the rest of the test still runs. */
export async function collectAxe(page: Page, label: string, failures: string[]): Promise<void> {
  try {
    await expectNoSeriousViolations(page);
  } catch (error) {
    failures.push(`${label}: ${(error as Error).message.split('\n').slice(0, 14).join('\n')}`);
  }
}

/** Everything in `localStorage` and `sessionStorage`, keys and values, as one text: for "this secret is not in there". */
export async function storageText(page: Page): Promise<string> {
  return page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state]));
}

// --- Members, invitations, audit log and account (OW-055) ---

/** Display names that are HTML: the interface shows them as text (OW-055). */
export const HOSTILE_OWNER = '<img src=x onerror=alert(1)>';
export const HOSTILE_MEMBER = '<img src=x onerror=alert(2)>';

export const membersPath = (organizationId: string, suffix = '') => `/orgs/${organizationId}/members${suffix}`;
export const auditLogPath = (organizationId: string, query = '') => `/orgs/${organizationId}/audit-log${query}`;

/** The label that the interface gives to a role (`labelOf`). */
export const ROLE_LABEL: Record<Role, string> = { OWNER: 'Owner', ADMIN: 'Admin', MEMBER: 'Member', VIEWER: 'Viewer' };

/** The row of the table `aria-label="Members"` of the member with this name. */
export function memberRow(page: Page, displayName: string) {
  return page.getByRole('table', { name: 'Members', exact: true }).getByRole('row').filter({ hasText: displayName });
}

/** The row of the table `aria-label="Invitations"` of the invitation to this address. */
export function invitationRow(page: Page, email: string) {
  return page.getByRole('table', { name: 'Invitations', exact: true }).getByRole('row').filter({ hasText: email });
}

/** The rows of the table `aria-label="Audit log"` that have this text (an action code, a name...). */
export function auditRows(page: Page, text: string | RegExp) {
  return page.getByRole('table', { name: 'Audit log', exact: true }).getByRole('row').filter({ hasText: text });
}

/** Picks a role in the radio group `Role` of a form or a dialog (the radios are hidden: the label text is clicked). */
export async function chooseRole(scope: Page | Locator, role: Role): Promise<void> {
  const group = scope.getByRole('group', { name: 'Role', exact: true });
  const label = ROLE_LABEL[role];
  await group.getByText(label, { exact: true }).first().click();
  await expect(group.getByRole('radio', { name: new RegExp(`^${label}\\b`) })).toBeChecked();
}

/** The radio group `Role` offers exactly these roles, no more and no fewer. */
export async function expectRolesOffered(scope: Page | Locator, offered: Role[]): Promise<void> {
  const group = scope.getByRole('group', { name: 'Role', exact: true });
  await expect(group).toBeVisible();
  for (const role of Object.keys(ROLE_LABEL) as Role[]) {
    await expect(
      group.getByRole('radio', { name: new RegExp(`^${ROLE_LABEL[role]}\\b`) }),
      `${ROLE_LABEL[role]} ${offered.includes(role) ? 'is' : 'is not'} offered`,
    ).toHaveCount(offered.includes(role) ? 1 : 0);
  }
}

/** The URLs of the requests the page makes that are not navigations (the API calls): for "this secret never travels". */
export function watchRequestUrls(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (request) => {
    if (!request.isNavigationRequest()) {
      urls.push(request.url());
    }
  });
  return urls;
}

/** A secret that the page must not show in its URL (fragment included), in its storage or in the history state. */
export async function expectNotKept(page: Page, secret: string): Promise<void> {
  expect(page.url(), 'the address of the page').not.toContain(secret);
  expect(await storageText(page), 'localStorage, sessionStorage and history.state').not.toContain(secret);
}

/** The pages with a `dialog` event (alert, confirm...) fail the test that collects them: nothing in the data may run. */
export function collectDialogs(page: Page): string[] {
  const dialogs: string[] = [];
  page.on('dialog', async (dialog) => {
    dialogs.push(dialog.message());
    await dialog.dismiss();
  });
  return dialogs;
}

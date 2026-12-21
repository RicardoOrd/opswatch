import { APIRequestContext, expect, request } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { APP_URL } from './env';
import { INVITATION_SUBJECT, VERIFY_SUBJECT, countEmails, tokenOf, waitForEmail } from './mailpit';

/**
 * Setup through the API of the application, straight to its http port whatever the project of the test is: a test
 * that only needs an account does not go through the browser to get it. The tests of the account pages themselves do.
 */
export interface Account {
  displayName: string;
  email: string;
  password: string;
}

/** A new account with a unique email (the base is shared) and a password that is not in the common-passwords list. */
export function newAccount(label = 'user'): Account {
  const id = randomUUID();
  return {
    displayName: `E2E ${label}`,
    email: `e2e-${label}-${id.slice(0, 8)}@e2e.test`.toLowerCase(),
    password: `e2e-${id}`,
  };
}

/** A name that no other test uses: the base is shared and organizations, projects and monitors are not cleaned up. */
export function uniqueName(prefix: string): string {
  return `${prefix} ${randomUUID().slice(0, 8)}`;
}

export function newApi(): Promise<APIRequestContext> {
  return request.newContext({ baseURL: APP_URL });
}

export async function register(api: APIRequestContext, account: Account): Promise<void> {
  const response = await api.post('/api/v1/auth/register', {
    data: { displayName: account.displayName, email: account.email, password: account.password },
  });
  expect(response.status(), 'register').toBe(202);
}

/** Reads the verification email in Mailpit and consumes its token. */
export async function verify(api: APIRequestContext, account: Account): Promise<void> {
  const token = tokenOf(await waitForEmail(account.email, VERIFY_SUBJECT));
  const response = await api.post('/api/v1/auth/verify-email', { data: { token } });
  expect(response.status(), 'verify-email').toBe(204);
}

export async function login(api: APIRequestContext, account: Account): Promise<string> {
  const response = await api.post('/api/v1/auth/login', {
    data: { email: account.email, password: account.password },
  });
  expect(response.status(), 'login').toBe(200);
  return ((await response.json()) as { accessToken: string }).accessToken;
}

/** Registered and verified, ready to sign in. */
export async function createVerifiedAccount(api: APIRequestContext, label = 'user'): Promise<Account> {
  const account = newAccount(label);
  await register(api, account);
  await verify(api, account);
  return account;
}

/** Registered and not verified. Returns how many verification emails it has, for a resend to be told apart. */
export async function createUnverifiedAccount(api: APIRequestContext, label = 'user'): Promise<Account> {
  const account = newAccount(label);
  await register(api, account);
  await waitForEmail(account.email, VERIFY_SUBJECT);
  return account;
}

export { countEmails };

interface Created {
  id: string;
  name: string;
}

export async function createOrganization(
  api: APIRequestContext,
  accessToken: string,
  name: string,
): Promise<Created> {
  const response = await api.post('/api/v1/organizations', {
    data: { name },
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  expect(response.status(), 'create organization').toBe(201);
  return (await response.json()) as Created;
}

export async function createProject(
  api: APIRequestContext,
  accessToken: string,
  organizationId: string,
  name: string,
): Promise<Created> {
  const response = await api.post(`/api/v1/organizations/${organizationId}/projects`, {
    data: { name },
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  expect(response.status(), 'create project').toBe(201);
  return (await response.json()) as Created;
}

/** A verified account with one organization and one project: what most shell tests start from. */
export async function createWorkspace(
  api: APIRequestContext,
  options: { label?: string; organizationName?: string; projectName?: string } = {},
): Promise<{ account: Account; organization: Created; project: Created }> {
  const account = await createVerifiedAccount(api, options.label);
  const accessToken = await login(api, account);
  const organization = await createOrganization(api, accessToken, options.organizationName ?? 'Acme Corp');
  const project = await createProject(api, accessToken, organization.id, options.projectName ?? 'Website');
  return { account, organization, project };
}

export type Role = 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';

function bearer(accessToken: string): { Authorization: string } {
  return { Authorization: `Bearer ${accessToken}` };
}

/**
 * A new verified account that joins the organization with `role`, through the real flow of OW-038: the owner invites,
 * the email reaches Mailpit with the token in the link, and the invited account accepts it signed in.
 */
export async function addMember(
  api: APIRequestContext,
  ownerAccessToken: string,
  organizationId: string,
  role: Exclude<Role, 'OWNER'>,
): Promise<Account> {
  const member = await createVerifiedAccount(api, role.toLowerCase());
  const invitation = await api.post(`/api/v1/organizations/${organizationId}/invitations`, {
    data: { email: member.email, role },
    headers: bearer(ownerAccessToken),
  });
  expect(invitation.status(), 'create invitation').toBe(201);
  const token = tokenOf(await waitForEmail(member.email, INVITATION_SUBJECT));
  const accepted = await api.post('/api/v1/invitations/accept', {
    data: { token },
    headers: bearer(await login(api, member)),
  });
  expect(accepted.status(), 'accept invitation').toBe(200);
  return member;
}

export type MonitorStatus = 'PENDING' | 'UP' | 'DEGRADED' | 'DOWN' | 'PAUSED';

export interface MonitorInput {
  name: string;
  url: string;
  intervalSeconds?: number;
  timeoutMs?: number;
  degradedThresholdMs?: number;
  failureThreshold?: number;
  recoveryThreshold?: number;
  headers?: Array<{ name: string; value: string }>;
}

export interface MonitorView {
  id: string;
  projectId: string;
  name: string;
  url: string;
  intervalSeconds: number;
  state: { status: MonitorStatus; lastCheckedAt: string | null };
}

/** A monitor with the shortest interval the API allows (30 s), so that its first check comes soon. */
export async function createMonitor(
  api: APIRequestContext,
  accessToken: string,
  projectId: string,
  input: MonitorInput,
): Promise<MonitorView> {
  const response = await api.post(`/api/v1/projects/${projectId}/monitors`, {
    data: { intervalSeconds: 30, timeoutMs: 5000, ...input },
    headers: bearer(accessToken),
  });
  expect(response.status(), `create monitor ${input.name}: ${await response.text()}`).toBe(201);
  return (await response.json()) as MonitorView;
}

export async function getMonitor(api: APIRequestContext, accessToken: string, monitorId: string): Promise<MonitorView> {
  const response = await api.get(`/api/v1/monitors/${monitorId}`, { headers: bearer(accessToken) });
  expect(response.status(), 'get monitor').toBe(200);
  return (await response.json()) as MonitorView;
}

export async function listMonitors(
  api: APIRequestContext,
  accessToken: string,
  projectId: string,
): Promise<MonitorView[]> {
  const response = await api.get(`/api/v1/projects/${projectId}/monitors`, { headers: bearer(accessToken) });
  expect(response.status(), 'list monitors').toBe(200);
  return ((await response.json()) as { items: MonitorView[] }).items;
}

export async function pauseMonitor(api: APIRequestContext, accessToken: string, monitorId: string): Promise<void> {
  const response = await api.post(`/api/v1/monitors/${monitorId}/pause`, { headers: bearer(accessToken) });
  expect(response.status(), 'pause monitor').toBe(200);
}

/** How many checks the monitor has (the newest 200 at most). */
export async function countChecks(api: APIRequestContext, accessToken: string, monitorId: string): Promise<number> {
  const response = await api.get(`/api/v1/monitors/${monitorId}/checks?limit=200`, { headers: bearer(accessToken) });
  expect(response.status(), 'list checks').toBe(200);
  return ((await response.json()) as { items: unknown[] }).items.length;
}

/**
 * Waits until the engine has taken `count` checks of the monitor. The first one comes after the initial jitter (under
 * 30 s) and the pass of the engine, so the default is 90 s.
 */
export async function waitForChecks(
  api: APIRequestContext,
  accessToken: string,
  monitorId: string,
  count = 1,
  timeout = 90_000,
): Promise<void> {
  await expect
    .poll(() => countChecks(api, accessToken, monitorId), {
      message: `${count} check(s) of monitor ${monitorId}`,
      timeout,
      intervals: [1000, 2000, 3000],
    })
    .toBeGreaterThanOrEqual(count);
}

/** Waits until the state of the monitor is `status`. */
export async function waitForStatus(
  api: APIRequestContext,
  accessToken: string,
  monitorId: string,
  status: MonitorStatus,
  timeout = 90_000,
): Promise<void> {
  await expect
    .poll(async () => (await getMonitor(api, accessToken, monitorId)).state.status, {
      message: `monitor ${monitorId} to be ${status}`,
      timeout,
      intervals: [1000, 2000, 3000],
    })
    .toBe(status);
}

/** The status of the response of GET /organizations/{id} for this account: 404 once it is deleted. */
export async function organizationStatus(
  api: APIRequestContext,
  accessToken: string,
  organizationId: string,
): Promise<number> {
  return (await api.get(`/api/v1/organizations/${organizationId}`, { headers: bearer(accessToken) })).status();
}

export async function projectStatus(api: APIRequestContext, accessToken: string, projectId: string): Promise<number> {
  return (await api.get(`/api/v1/projects/${projectId}`, { headers: bearer(accessToken) })).status();
}

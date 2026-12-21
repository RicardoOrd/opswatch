import { APIRequestContext, expect, request } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { APP_URL, TARGET_URL } from './env';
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
export function newAccount(label = 'user', displayName?: string): Account {
  const id = randomUUID();
  return {
    displayName: displayName ?? `E2E ${label}`,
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
export async function createVerifiedAccount(
  api: APIRequestContext,
  label = 'user',
  displayName?: string,
): Promise<Account> {
  const account = newAccount(label, displayName);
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
  options: { label?: string; displayName?: string; organizationName?: string; projectName?: string } = {},
): Promise<{ account: Account; organization: Created; project: Created }> {
  const account = await createVerifiedAccount(api, options.label, options.displayName);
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
  displayName?: string,
): Promise<Account> {
  const member = await createVerifiedAccount(api, role.toLowerCase(), displayName);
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

// --- Incidents and notification channels (OW-054) ---

export type IncidentStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';

export interface IncidentView {
  id: string;
  organizationId: string;
  projectId: string;
  monitorId: string;
  monitorName: string;
  status: IncidentStatus;
  cause: string;
  causeHttpStatus: number | null;
  openedAt: string;
  acknowledgedAt: string | null;
  acknowledgedBy: { id: string; displayName: string } | null;
  resolvedAt: string | null;
  resolution: 'AUTO_RECOVERED' | 'MONITOR_PAUSED' | 'MONITOR_DELETED' | null;
  timeline?: Array<{ type: string; occurredAt: string; actor: { displayName: string } | null; note: string | null }>;
}

/**
 * A monitor that the target answers with a 500 on every check: with a threshold of one failure it opens an incident
 * after its first check (under 30 s of initial jitter and the pass of the engine, then the listener of the event).
 * The target is `/fail` of scripts/target-server.mjs.
 */
export async function createFailingMonitor(
  api: APIRequestContext,
  accessToken: string,
  projectId: string,
  name: string,
): Promise<MonitorView> {
  return createMonitor(api, accessToken, projectId, {
    name,
    url: `${TARGET_URL}/fail`,
    intervalSeconds: 30,
    failureThreshold: 1,
  });
}

/** The incidents of the organization that match the query (`status`, `monitorId`, `projectId`...). */
export async function listIncidents(
  api: APIRequestContext,
  accessToken: string,
  organizationId: string,
  query: Record<string, string> = {},
): Promise<IncidentView[]> {
  const params = new URLSearchParams({ size: '100', ...query });
  const response = await api.get(`/api/v1/organizations/${organizationId}/incidents?${params}`, {
    headers: bearer(accessToken),
  });
  expect(response.status(), 'list incidents').toBe(200);
  return ((await response.json()) as { items: IncidentView[] }).items;
}

export async function getIncident(api: APIRequestContext, accessToken: string, incidentId: string): Promise<IncidentView> {
  const response = await api.get(`/api/v1/incidents/${incidentId}`, { headers: bearer(accessToken) });
  expect(response.status(), 'get incident').toBe(200);
  return (await response.json()) as IncidentView;
}

/**
 * Waits for the OPEN incident of the monitor and returns it. A monitor that fails opens it after its first check: the
 * initial jitter is under 30 s, so 100 s covers a busy engine too.
 */
export async function waitForOpenIncident(
  api: APIRequestContext,
  accessToken: string,
  organizationId: string,
  monitorId: string,
  timeout = 100_000,
): Promise<IncidentView> {
  let found: IncidentView | undefined;
  await expect
    .poll(
      async () => {
        [found] = await listIncidents(api, accessToken, organizationId, { monitorId, status: 'OPEN' });
        return found?.id ?? '';
      },
      { message: `an OPEN incident of monitor ${monitorId}`, timeout, intervals: [1000, 2000, 3000] },
    )
    .not.toBe('');
  return found as IncidentView;
}

export async function acknowledgeIncident(
  api: APIRequestContext,
  accessToken: string,
  incidentId: string,
  note?: string,
): Promise<void> {
  const response = await api.post(`/api/v1/incidents/${incidentId}/acknowledge`, {
    data: note === undefined ? undefined : { note },
    headers: bearer(accessToken),
  });
  expect(response.status(), 'acknowledge incident').toBe(200);
}

/** Pauses the monitor, which resolves its active incident (`MONITOR_PAUSED`); waits until the incident is RESOLVED. */
export async function resolveIncidentByPausing(
  api: APIRequestContext,
  accessToken: string,
  incident: IncidentView,
): Promise<void> {
  await pauseMonitor(api, accessToken, incident.monitorId);
  await expect
    .poll(async () => (await getIncident(api, accessToken, incident.id)).status, {
      message: `incident ${incident.id} to be RESOLVED`,
      timeout: 30_000,
    })
    .toBe('RESOLVED');
}

/**
 * Pauses the monitors (the ones a spec created) when it ends. The base is shared and nothing is cleaned up, so the
 * monitors of old runs would keep their checks going for ever, and the engine limits the checks in flight per host
 * (OW-041): every monitor of the tests watches 127.0.0.1.
 */
export async function pauseMonitors(
  api: APIRequestContext,
  accessToken: string,
  monitors: Array<Pick<MonitorView, 'id'>>,
): Promise<void> {
  for (const { id } of monitors) {
    // A monitor that is already paused or was deleted does not matter here: the answer is not checked
    await api.post(`/api/v1/monitors/${id}/pause`, { headers: bearer(accessToken) });
  }
}

export interface ChannelView {
  id: string;
  organizationId: string;
  projectId: string | null;
  name: string;
  type: 'EMAIL' | 'WEBHOOK';
  enabled: boolean;
  email: { recipients: Array<{ address: string; confirmed: boolean; optedOut: boolean }> } | null;
  webhook: { url: string; signingSecret?: string } | null;
  version: number;
}

export interface DeliveryView {
  id: string;
  channelId: string;
  eventType: 'INCIDENT_OPENED' | 'INCIDENT_RESOLVED' | 'TEST';
  status: 'PENDING' | 'SENT' | 'FAILED';
  attempts: number;
  lastError: string | null;
}

/** A unique recipient address: a confirmation is per organization and address, requested once per 24 h. */
export function newRecipientAddress(label = 'rcpt'): string {
  return `e2e-${label}-${randomUUID().slice(0, 8)}@e2e.test`;
}

export async function createEmailChannel(
  api: APIRequestContext,
  accessToken: string,
  organizationId: string,
  input: { name: string; recipients: string[]; projectId?: string | null },
): Promise<ChannelView> {
  const response = await api.post(`/api/v1/organizations/${organizationId}/notification-channels`, {
    data: { name: input.name, type: 'EMAIL', projectId: input.projectId ?? null, email: { recipients: input.recipients } },
    headers: bearer(accessToken),
  });
  expect(response.status(), `create email channel ${input.name}: ${await response.text()}`).toBe(201);
  return (await response.json()) as ChannelView;
}

export async function createWebhookChannel(
  api: APIRequestContext,
  accessToken: string,
  organizationId: string,
  input: { name: string; url: string; projectId?: string | null },
): Promise<ChannelView> {
  const response = await api.post(`/api/v1/organizations/${organizationId}/notification-channels`, {
    data: { name: input.name, type: 'WEBHOOK', projectId: input.projectId ?? null, webhook: { url: input.url } },
    headers: bearer(accessToken),
  });
  expect(response.status(), `create webhook channel ${input.name}: ${await response.text()}`).toBe(201);
  return (await response.json()) as ChannelView;
}

export async function getChannel(api: APIRequestContext, accessToken: string, channelId: string): Promise<ChannelView> {
  const response = await api.get(`/api/v1/notification-channels/${channelId}`, { headers: bearer(accessToken) });
  expect(response.status(), 'get channel').toBe(200);
  return (await response.json()) as ChannelView;
}

export async function listChannels(
  api: APIRequestContext,
  accessToken: string,
  organizationId: string,
): Promise<ChannelView[]> {
  const response = await api.get(`/api/v1/organizations/${organizationId}/notification-channels?size=100`, {
    headers: bearer(accessToken),
  });
  expect(response.status(), 'list channels').toBe(200);
  return ((await response.json()) as { items: ChannelView[] }).items;
}

export async function listDeliveries(
  api: APIRequestContext,
  accessToken: string,
  channelId: string,
): Promise<DeliveryView[]> {
  const response = await api.get(`/api/v1/notification-channels/${channelId}/deliveries?size=100`, {
    headers: bearer(accessToken),
  });
  expect(response.status(), 'list deliveries').toBe(200);
  return ((await response.json()) as { items: DeliveryView[] }).items;
}

/** Confirms the address with the token of its email, through the public endpoint (no session). */
export async function confirmRecipient(api: APIRequestContext, token: string): Promise<void> {
  const response = await api.post('/api/v1/notification-recipients/confirm', { data: { token } });
  expect(response.status(), 'confirm recipient').toBe(204);
}

/** Waits until the channel lists the address (the first one) as confirmed. */
export async function waitForRecipientConfirmed(
  api: APIRequestContext,
  accessToken: string,
  channelId: string,
): Promise<void> {
  await expect
    .poll(async () => (await getChannel(api, accessToken, channelId)).email?.recipients[0]?.confirmed, {
      message: `the recipient of channel ${channelId} to be confirmed`,
      timeout: 15_000,
    })
    .toBe(true);
}

// --- Members, invitations, audit log and account (OW-055) ---

export interface MemberView {
  userId: string;
  displayName: string;
  email: string;
  role: Role;
  joinedAt: string;
  version: number;
}

export interface InvitationView {
  id: string;
  organizationId: string;
  email: string;
  role: Role;
  status: 'PENDING' | 'EXPIRED';
  invitedBy: string;
  createdAt: string;
  expiresAt: string;
}

export interface AuditEntryView {
  id: string;
  occurredAt: string;
  action: string;
  actor: { id: string; displayName: string | null } | null;
  target: { type: string; id: string };
  details: Record<string, unknown>;
  requestId: string | null;
}

export async function listMembers(
  api: APIRequestContext,
  accessToken: string,
  organizationId: string,
): Promise<MemberView[]> {
  const response = await api.get(`/api/v1/organizations/${organizationId}/members?size=100`, {
    headers: bearer(accessToken),
  });
  expect(response.status(), 'list members').toBe(200);
  return ((await response.json()) as { items: MemberView[] }).items;
}

/** The member of the organization with this account's email. */
export async function memberOf(
  api: APIRequestContext,
  accessToken: string,
  organizationId: string,
  account: Pick<Account, 'email'>,
): Promise<MemberView> {
  const member = (await listMembers(api, accessToken, organizationId)).find((item) => item.email === account.email);
  expect(member, `${account.email} is a member`).toBeDefined();
  return member as MemberView;
}

/** Invites an address (it needs no account) and returns the invitation; the email goes out after the commit. */
export async function inviteByApi(
  api: APIRequestContext,
  accessToken: string,
  organizationId: string,
  email: string,
  role: Role,
): Promise<InvitationView> {
  const response = await api.post(`/api/v1/organizations/${organizationId}/invitations`, {
    data: { email, role },
    headers: bearer(accessToken),
  });
  expect(response.status(), `invite ${email}: ${await response.text()}`).toBe(201);
  return (await response.json()) as InvitationView;
}

export async function listInvitations(
  api: APIRequestContext,
  accessToken: string,
  organizationId: string,
): Promise<InvitationView[]> {
  const response = await api.get(`/api/v1/organizations/${organizationId}/invitations?size=100`, {
    headers: bearer(accessToken),
  });
  expect(response.status(), 'list invitations').toBe(200);
  return ((await response.json()) as { items: InvitationView[] }).items;
}

/** The token of the newest invitation email to `address`, once there are more than `alreadySeen` of them. */
export async function invitationToken(address: string, alreadySeen = 0): Promise<string> {
  return tokenOf(await waitForEmail(address, INVITATION_SUBJECT, { alreadySeen }));
}

/** The status that the API gives to the acceptance of this token by this account (200 accepts it: use it last). */
export async function acceptStatus(
  api: APIRequestContext,
  accessToken: string,
  invitationTokenValue: string,
): Promise<number> {
  const response = await api.post('/api/v1/invitations/accept', {
    data: { token: invitationTokenValue },
    headers: bearer(accessToken),
  });
  return response.status();
}

export async function changeMemberRole(
  api: APIRequestContext,
  accessToken: string,
  organizationId: string,
  userId: string,
  role: Role,
): Promise<void> {
  const response = await api.patch(`/api/v1/organizations/${organizationId}/members/${userId}`, {
    data: { role },
    headers: bearer(accessToken),
  });
  expect(response.status(), `change role to ${role}: ${await response.text()}`).toBe(200);
}

export async function listAuditLog(
  api: APIRequestContext,
  accessToken: string,
  organizationId: string,
  query: Record<string, string> = {},
): Promise<AuditEntryView[]> {
  const params = new URLSearchParams({ limit: '200', ...query });
  const response = await api.get(`/api/v1/organizations/${organizationId}/audit-log?${params}`, {
    headers: bearer(accessToken),
  });
  expect(response.status(), 'list audit log').toBe(200);
  return ((await response.json()) as { items: AuditEntryView[] }).items;
}

/** The value of the refresh cookie that a `Set-Cookie` header carries. */
function refreshCookieOf(setCookie: string | undefined): string {
  const match = /opswatch_refresh=([^;]+)/.exec(setCookie ?? '');
  expect(match, `an opswatch_refresh cookie in "${setCookie}"`).not.toBeNull();
  return (match as RegExpExecArray)[1];
}

/** A login that also returns the refresh token, to ask the API for a refresh with it by hand. */
export async function loginWithRefresh(
  api: APIRequestContext,
  account: Pick<Account, 'email' | 'password'>,
): Promise<{ accessToken: string; refreshToken: string }> {
  const response = await api.post('/api/v1/auth/login', { data: { email: account.email, password: account.password } });
  expect(response.status(), 'login').toBe(200);
  return {
    accessToken: ((await response.json()) as { accessToken: string }).accessToken,
    refreshToken: refreshCookieOf(response.headers()['set-cookie']),
  };
}

/**
 * Asks for a refresh with this token, as the browser does (cookie, allowed origin and JSON content type). The refresh
 * rotates the token: on `200` the new one comes back.
 */
export async function refreshWith(refreshToken: string): Promise<{ status: number; refreshToken?: string }> {
  // A context of its own: the cookie jar of the test's one would send its own refresh cookie as well
  const api = await newApi();
  try {
    const response = await api.post('/api/v1/auth/refresh', {
      headers: { Cookie: `opswatch_refresh=${refreshToken}`, Origin: APP_URL, 'Content-Type': 'application/json' },
      data: {},
    });
    return response.status() === 200
      ? { status: 200, refreshToken: refreshCookieOf(response.headers()['set-cookie']) }
      : { status: response.status() };
  } finally {
    await api.dispose();
  }
}

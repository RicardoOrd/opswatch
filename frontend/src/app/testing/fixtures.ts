/** Bodies of the API as the pages receive them, for the component tests. */

/** The instant the fixtures are dated from. A test that checks a relative time in seconds freezes `Date` on it. */
export const NOW = Date.now();
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();

export const monitor = (changes: Record<string, unknown> = {}) => ({
  id: 'm1',
  projectId: 'p1',
  organizationId: 'o1',
  name: 'Payments API',
  url: 'https://api.charitylink.org/payments/health',
  httpMethod: 'GET',
  expectedStatus: { min: 200, max: 299 },
  intervalSeconds: 60,
  timeoutMs: 10000,
  degradedThresholdMs: 2000,
  followRedirects: true,
  failureThreshold: 3,
  recoveryThreshold: 2,
  headers: [{ name: 'Authorization', hasValue: true, value: null }],
  state: {
    status: 'DOWN',
    statusChangedAt: ago(16 * 60),
    lastCheckedAt: ago(21),
    nextCheckAt: new Date(NOW + 38_000).toISOString(),
    consecutiveFailures: 3,
  },
  createdAt: '2026-11-02T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  version: 3,
  ...changes,
});

export const summary = (byStatus: Record<string, number> = {}) => ({
  total: Object.values(byStatus).reduce((sum, count) => sum + count, 0),
  byStatus: { PENDING: 0, UP: 0, DEGRADED: 0, DOWN: 0, PAUSED: 0, ...byStatus },
});

/** `count` checks, the newest first, one every minute; the first `failing` of them are down. */
export const checks = (count: number, failing = 0) =>
  Array.from({ length: count }, (_, index) =>
    index < failing
      ? {
          checkedAt: ago(index * 60),
          status: 'DOWN',
          failureReason: 'TIMEOUT',
          errorDetail: 'no response within 10000 ms',
        }
      : {
          checkedAt: ago(index * 60),
          status: 'UP',
          httpStatus: 200,
          responseTimeMs: 120 + (index % 7) * 9,
        },
  );

export const stats = (window: string, overrides: Record<string, unknown> = {}) => ({
  window,
  totalChecks: 1440,
  up: 1404,
  degraded: 17,
  down: 19,
  uptimePercent: 98.681,
  responseTimeMs: { avg: 171, p50: 144, p95: 336, p99: 2210 },
  failuresByReason: { TIMEOUT: 19 },
  ...overrides,
});

/** An incident as the list gives it (no timeline, no name of whoever acknowledged). */
export const incidentSummary = (changes: Record<string, unknown> = {}) => ({
  id: 'i1',
  organizationId: 'o1',
  projectId: 'p1',
  monitorId: 'm1',
  monitorName: 'Payments API',
  status: 'OPEN',
  cause: 'TIMEOUT',
  openedAt: ago(16 * 60),
  version: 0,
  ...changes,
});

/** An incident as its own endpoint gives it, with the timeline. Open unless the changes say otherwise. */
export const incident = (changes: Record<string, unknown> = {}) => ({
  ...incidentSummary(),
  timeline: [{ type: 'OPENED', occurredAt: ago(16 * 60), actor: null, note: null }],
  ...changes,
});

/** The same incident, acknowledged by Ana Ruiz three minutes after it opened. */
export const acknowledgedIncident = (changes: Record<string, unknown> = {}) =>
  incident({
    status: 'ACKNOWLEDGED',
    acknowledgedAt: ago(13 * 60),
    acknowledgedBy: { id: 'u1', displayName: 'Ana Ruiz' },
    timeline: [
      { type: 'OPENED', occurredAt: ago(16 * 60), actor: null, note: null },
      {
        type: 'ACKNOWLEDGED',
        occurredAt: ago(13 * 60),
        actor: { id: 'u1', displayName: 'Ana Ruiz' },
        note: 'Investigating with the payment provider',
      },
    ],
    ...changes,
  });

export const emailChannel = (changes: Record<string, unknown> = {}) => ({
  id: 'c1',
  organizationId: 'o1',
  projectId: null,
  name: 'On call',
  type: 'EMAIL',
  enabled: true,
  email: {
    recipients: [
      { address: 'a***@example.com', confirmed: true, optedOut: false },
      { address: 'b***@example.com', confirmed: false, optedOut: false },
      { address: 'c***@example.com', confirmed: false, optedOut: true },
    ],
  },
  webhook: null,
  createdAt: '2026-11-02T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  version: 2,
  ...changes,
});

export const webhookChannel = (changes: Record<string, unknown> = {}) => ({
  id: 'c2',
  organizationId: 'o1',
  projectId: 'p1',
  name: 'Slack bridge',
  type: 'WEBHOOK',
  enabled: true,
  email: null,
  webhook: { url: 'https://hooks.example.com/…' },
  createdAt: '2026-11-02T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  version: 0,
  ...changes,
});

export const delivery = (changes: Record<string, unknown> = {}) => ({
  id: 'd1',
  channelId: 'c1',
  incidentId: null,
  eventType: 'INCIDENT_OPENED',
  status: 'SENT',
  attempts: 1,
  lastError: null,
  createdAt: ago(300),
  sentAt: ago(298),
  ...changes,
});

/** A member as `GET …/members` gives it. Ana Ruiz (`u1`) is the signed-in user in the harness. */
export const member = (changes: Record<string, unknown> = {}) => ({
  userId: 'u1',
  displayName: 'Ana Ruiz',
  email: 'ana@example.com',
  role: 'OWNER',
  joinedAt: '2026-11-02T10:00:00Z',
  version: 0,
  ...changes,
});

/** The four people most of the tests of members use: an owner (the user), an admin, a member and a viewer. */
export const MEMBERS = [
  member(),
  member({ userId: 'u2', displayName: 'Luis Vega', email: 'luis@example.com', role: 'ADMIN', version: 1 }),
  member({ userId: 'u3', displayName: 'Marta Soto', email: 'marta@example.com', role: 'MEMBER', version: 2 }),
  member({ userId: 'u4', displayName: 'Iker Pons', email: 'iker@example.com', role: 'VIEWER', version: 3 }),
];

export const invitation = (changes: Record<string, unknown> = {}) => ({
  id: 'inv1',
  organizationId: 'o1',
  email: 'nora@example.com',
  role: 'VIEWER',
  status: 'PENDING',
  invitedBy: 'u1',
  createdAt: '2026-12-10T10:00:00Z',
  expiresAt: '2026-12-17T10:00:00Z',
  ...changes,
});

/** An entry of the audit log. */
export const auditEntry = (changes: Record<string, unknown> = {}) => ({
  id: 'e1',
  occurredAt: '2026-12-12T10:06:00Z',
  action: 'member.role_changed',
  actor: { id: 'u1', displayName: 'Ana Ruiz' },
  target: { type: 'member', id: 'u3' },
  details: { from: 'MEMBER', to: 'ADMIN' },
  requestId: '5c0e8f3a-0000-4000-8000-000000000001',
  ...changes,
});

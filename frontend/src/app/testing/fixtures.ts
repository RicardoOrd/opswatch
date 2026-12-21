/** Bodies of the API as the pages receive them, for the component tests. */

const NOW = Date.now();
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

import type { Page, Route } from '@playwright/test';

/**
 * Demonstration data for the GALLERY only (capture/), in the style of the mockups of docs/design/references: the
 * monitors of CharityLink / Donations platform, with the five states and the 200 checks of Payments API. The test
 * specs (tests/) never use it: they go against the real API and the real engine.
 *
 * `routeDemoMonitors` answers the monitors endpoints of one project with this data through `page.route`, and lets
 * everything else (session, organizations, projects) reach the real application.
 */

/** The id of Payments API, the only monitor that has a detail in the mockups. */
export const DEMO_PAYMENTS_ID = '01920000-0000-7000-8000-000000000003';

type Status = 'PENDING' | 'UP' | 'DEGRADED' | 'DOWN' | 'PAUSED';

interface DemoMonitor {
  id: string;
  name: string;
  url: string;
  httpMethod: 'GET' | 'HEAD';
  status: Status;
  /** Seconds since the last check (null: never), of the state change, and until the next check (null: paused). */
  checkedAgo: number | null;
  inStateFor: number;
  nextIn: number | null;
  responseTimeMs: number | null;
  httpStatus: number | null;
  consecutiveFailures: number;
}

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const MONITORS: DemoMonitor[] = [
  demo('1', 'Donor portal', 'https://donate.charitylink.org/', 'GET', 'UP', 18, 4 * DAY, 41, 212, 200),
  demo('2', 'Email gateway', 'https://mail.charitylink.org/status', 'GET', 'PAUSED', 2 * DAY, 2 * DAY, null, null, null),
  demo('3', 'Payments API', 'https://api.charitylink.org/payments/health', 'GET', 'DOWN', 21, 16 * MINUTE, 38, null, null, 19),
  demo('4', 'Public status page', 'https://status.charitylink.org/', 'GET', 'PENDING', null, MINUTE, 41, null, null),
  demo('5', 'Search service', 'https://api.charitylink.org/search/health', 'GET', 'DEGRADED', 18, 7 * MINUTE, 41, 2340, 200),
  demo('6', 'Webhooks relay', 'https://hooks.charitylink.org/healthz', 'HEAD', 'UP', 18, 9 * DAY, 41, 98, 204),
];

function demo(
  digit: string,
  name: string,
  url: string,
  httpMethod: 'GET' | 'HEAD',
  status: Status,
  checkedAgo: number | null,
  inStateFor: number,
  nextIn: number | null,
  responseTimeMs: number | null,
  httpStatus: number | null,
  consecutiveFailures = 0,
): DemoMonitor {
  return {
    id: `01920000-0000-7000-8000-00000000000${digit}`,
    name,
    url,
    httpMethod,
    status,
    checkedAgo,
    inStateFor,
    nextIn,
    responseTimeMs,
    httpStatus,
    consecutiveFailures,
  };
}

const ago = (now: number, seconds: number) => new Date(now - seconds * 1000).toISOString();
const ahead = (now: number, seconds: number) => new Date(now + seconds * 1000).toISOString();

function monitorBody(ids: { organizationId: string; projectId: string }, monitor: DemoMonitor, now: number) {
  const payments = monitor.id === DEMO_PAYMENTS_ID;
  return {
    id: monitor.id,
    projectId: ids.projectId,
    organizationId: ids.organizationId,
    name: monitor.name,
    url: monitor.url,
    httpMethod: monitor.httpMethod,
    expectedStatus: { min: 200, max: monitor.httpMethod === 'HEAD' ? 204 : 299 },
    intervalSeconds: 60,
    timeoutMs: 10_000,
    degradedThresholdMs: 2000,
    followRedirects: true,
    failureThreshold: 3,
    recoveryThreshold: 2,
    headers: payments ? [{ name: 'Authorization', value: null, hasValue: true }] : [],
    state: {
      status: monitor.status,
      statusChangedAt: ago(now, monitor.inStateFor),
      lastCheckedAt: monitor.checkedAgo === null ? null : ago(now, monitor.checkedAgo),
      lastResponseTimeMs: monitor.responseTimeMs,
      lastHttpStatus: monitor.httpStatus,
      consecutiveFailures: monitor.consecutiveFailures,
      nextCheckAt: monitor.nextIn === null ? null : ahead(now, monitor.nextIn),
    },
    createdAt: '2026-11-02T15:20:00Z',
    updatedAt: '2026-12-01T18:05:00Z',
    version: 3,
  };
}

/** A fixed sequence of small numbers, so that the chart is the same in every run. */
function noise(index: number): number {
  const value = Math.sin(index * 12.9898) * 43758.5453;
  return value - Math.floor(value);
}

/** The 200 latest checks of Payments API, newest first: 19 timeouts, 181 answers and two slow spikes. */
function paymentsChecks(now: number) {
  const items = [];
  for (let index = 0; index < 200; index++) {
    const checkedAt = ago(now, 21 + index * MINUTE);
    if (index < 19) {
      items.push({
        checkedAt,
        status: 'DOWN',
        httpStatus: null,
        responseTimeMs: null,
        failureReason: 'TIMEOUT',
        errorDetail: 'no response within 10000 ms',
      });
    } else if (index === 75 || index === 147) {
      items.push({
        checkedAt,
        status: 'DEGRADED',
        httpStatus: 200,
        responseTimeMs: index === 75 ? 2290 : 2210,
        failureReason: null,
        errorDetail: null,
      });
    } else {
      items.push({
        checkedAt,
        status: 'UP',
        httpStatus: 200,
        responseTimeMs: Math.round(125 + noise(index) * 60),
        failureReason: null,
        errorDetail: null,
      });
    }
  }
  return items;
}

const STATS: Record<string, unknown> = {
  '24h': {
    totalChecks: 1440, up: 1404, degraded: 17, down: 19, uptimePercent: 98.681,
    responseTimeMs: { avg: 171, p50: 144, p95: 336, p99: 2210 },
    failuresByReason: { TIMEOUT: 19, UNEXPECTED_STATUS: 0, CONNECTION_FAILED: 0 },
  },
  '7d': {
    totalChecks: 10_080, up: 9978, degraded: 61, down: 41, uptimePercent: 99.593,
    responseTimeMs: { avg: 163, p50: 141, p95: 318, p99: 1890 },
    failuresByReason: { TIMEOUT: 33, UNEXPECTED_STATUS: 8, CONNECTION_FAILED: 0 },
  },
  '30d': {
    totalChecks: 43_200, up: 42_871, degraded: 204, down: 125, uptimePercent: 99.711,
    responseTimeMs: { avg: 159, p50: 139, p95: 305, p99: 1740 },
    failuresByReason: { TIMEOUT: 96, UNEXPECTED_STATUS: 22, CONNECTION_FAILED: 7 },
  },
};

const STATUS_ORDER: Record<Status, number> = { DEGRADED: 0, DOWN: 1, PAUSED: 2, PENDING: 3, UP: 4 };

function listBody(
  ids: { organizationId: string; projectId: string },
  params: URLSearchParams,
  now: number,
) {
  const wanted = (params.get('status') ?? '').split(',').filter(Boolean);
  const query = (params.get('q') ?? '').toLowerCase();
  let items = MONITORS.filter(
    (monitor) =>
      (wanted.length === 0 || wanted.includes(monitor.status)) && monitor.name.toLowerCase().includes(query),
  );
  const [field, direction] = (params.get('sort') ?? 'name,asc').split(',');
  items = [...items].sort((a, b) =>
    field === 'status' ? STATUS_ORDER[a.status] - STATUS_ORDER[b.status] : a.name.localeCompare(b.name),
  );
  if (direction === 'desc') {
    items.reverse();
  }
  const size = Number(params.get('size') ?? 20);
  const number = Number(params.get('page') ?? 0);
  return {
    items: items.slice(number * size, (number + 1) * size).map((monitor) => monitorBody(ids, monitor, now)),
    page: { number, size, totalElements: items.length, totalPages: Math.max(1, Math.ceil(items.length / size)) },
  };
}

function summaryBody() {
  const byStatus: Record<Status, number> = { PENDING: 0, UP: 0, DEGRADED: 0, DOWN: 0, PAUSED: 0 };
  for (const monitor of MONITORS) {
    byStatus[monitor.status] += 1;
  }
  return { total: MONITORS.length, byStatus };
}

/**
 * Answers the monitors endpoints of `projectId` (list, summary, detail, checks and stats of Payments API) with the demo
 * data. Other monitors have no detail: they fall through to the real API, which says 404.
 */
export async function routeDemoMonitors(
  page: Page,
  ids: { organizationId: string; projectId: string },
): Promise<void> {
  const { projectId } = ids;
  await page.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    if (request.method() !== 'GET') {
      return route.fallback();
    }
    const url = new URL(request.url());
    const now = Date.now();
    const respond = (body: unknown, headers: Record<string, string> = {}) =>
      route.fulfill({ status: 200, contentType: 'application/json', headers, json: body });

    if (url.pathname === `/api/v1/projects/${projectId}/monitors`) {
      return respond(listBody(ids, url.searchParams, now));
    }
    if (url.pathname === `/api/v1/projects/${projectId}/monitors/summary`) {
      return respond(summaryBody());
    }
    const detail = new RegExp(`^/api/v1/monitors/${DEMO_PAYMENTS_ID}(/checks|/stats)?$`).exec(url.pathname);
    if (detail === null) {
      return route.fallback();
    }
    const payments = MONITORS.find((monitor) => monitor.id === DEMO_PAYMENTS_ID)!;
    if (detail[1] === '/checks') {
      const all = paymentsChecks(now);
      const limit = Math.min(Number(url.searchParams.get('limit') ?? 50), 200);
      const offset = Number(Buffer.from(url.searchParams.get('cursor') ?? 'MA', 'base64url').toString() || 0);
      const next = offset + limit;
      return respond({
        items: all.slice(offset, next),
        nextCursor: next < all.length ? Buffer.from(String(next)).toString('base64url') : null,
      });
    }
    if (detail[1] === '/stats') {
      const window = url.searchParams.get('window') ?? '24h';
      return respond(
        { window, from: ago(now, 24 * HOUR), to: new Date(now).toISOString(), ...(STATS[window] as object) },
      );
    }
    return respond(monitorBody(ids, payments, now), { ETag: '"3"' });
  });
}

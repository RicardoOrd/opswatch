import { HttpRequest } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastService } from '../../core/toast/toast.service';
import { AppHarness, Role, startApp } from '../../testing/app-harness';
import { button, byName, heading, link, text } from '../../testing/dom';
import { NOW, acknowledgedIncident, checks, incidentSummary, monitor, stats } from '../../testing/fixtures';

const MONITOR = '/api/v1/monitors/m1';
const CHECKS = `${MONITOR}/checks?limit=200`;
const STATS = (window: string) => `${MONITOR}/stats?window=${window}`;

const ACTIVE = '/api/v1/organizations/o1/incidents?status=OPEN,ACKNOWLEDGED&monitorId=m1&page=0&size=1';
const incidentsPage = (items: unknown[]) => ({
  items,
  page: { number: 0, size: 1, totalElements: items.length, totalPages: 1 },
});

type Setup = {
  /** The active incident of the monitor, as the list gives it; none by default. */
  incidents?: object[];
  monitorBody?: object;
  checkList?: object[];
  status?: number;
};

async function openDetail(role: Role, setup: Setup = {}): Promise<AppHarness> {
  const app = await startApp();
  const navigation = app.harness.navigateByUrl('/orgs/o1/projects/p1/monitors/m1');
  await app.answerDirectory(role);
  await navigation;
  await app.answer(MONITOR, setup.monitorBody ?? monitor(), { headers: { ETag: '"3"' } });
  await app.answer(CHECKS, { items: setup.checkList ?? checks(60, 19) });
  await app.answer(ACTIVE, incidentsPage(setup.incidents ?? []));
  if (setup.incidents?.some((item) => (item as { status?: string }).status === 'ACKNOWLEDGED')) {
    await app.answer('/api/v1/incidents/i1', acknowledgedIncident());
  }
  await app.answer(STATS('24h'), stats('24h'));
  await app.answer(
    STATS('7d'),
    stats('7d', { totalChecks: 10080, up: 9978, degraded: 61, down: 41, uptimePercent: 99.593, failuresByReason: { TIMEOUT: 33, UNEXPECTED_STATUS: 8 } }),
  );
  await app.answer(
    STATS('30d'),
    stats('30d', { totalChecks: 43200, uptimePercent: 99.711, failuresByReason: { TIMEOUT: 96, UNEXPECTED_STATUS: 22, CONNECTION_FAILED: 7 } }),
  );
  await app.settle();
  return app;
}

const section = (app: AppHarness, heading: string): HTMLElement => {
  const found = Array.from(app.root.querySelectorAll('section')).find(
    (candidate) => text(candidate.querySelector('h2')) === heading,
  );
  if (!found) throw new Error(`no section ${heading}`);
  return found as HTMLElement;
};

const POST = (path: string) => (request: HttpRequest<unknown>) =>
  request.method === 'POST' && request.url === `${MONITOR}/${path}`;

describe('MonitorDetailPage', () => {
  // The relative times ("Checked 21 s ago", "Next check in 38 s") are read against the instant of the fixtures, not the wall clock.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('shows the header, the four sections and the breadcrumb', async () => {
    const app = await openDetail('OWNER');

    expect(heading(app.root)).toBe('Payments API');
    const crumbs = app.root.querySelector('nav[aria-label="Breadcrumb"]') as HTMLElement;
    expect(link(crumbs, 'Monitors')?.getAttribute('href')).toBe('/orgs/o1/projects/p1/monitors');
    expect(Array.from(app.root.querySelectorAll('main h2')).map((h) => text(h))).toEqual([
      'Response time',
      'Statistics',
      'Configuration',
      'Recent checks',
    ]);
    const meta = text(app.root.querySelector('.meta'));
    expect(meta).toContain('Down');
    expect(meta).toContain('Down for 16 min');
    expect(meta).toContain('Checked 21 s ago');
    expect(meta).toContain('Next check in 38 s');
    expect(text(app.root.querySelector('.target'))).toBe(
      'GEThttps://api.charitylink.org/payments/health',
    );
  });

  it('gives a member Pause, Edit and Delete, and a viewer none of them', async () => {
    const member = await openDetail('MEMBER');
    const actions = member.root.querySelector('.page-actions') as HTMLElement;
    expect(button(actions, 'Pause')).not.toBeNull();
    expect(link(actions, 'Edit')?.getAttribute('href')).toBe('/orgs/o1/projects/p1/monitors/m1/edit');
    expect(button(actions, 'Delete')).not.toBeNull();
  });

  it('hides every write action from a viewer but still shows the data', async () => {
    const app = await openDetail('VIEWER');

    // «Incident history» is for every role; the write actions are not.
    const actions = app.root.querySelector('.page-actions') as HTMLElement;
    expect(Array.from(actions.children).map((child) => text(child))).toEqual(['Incident history']);
    expect(button(app.root, 'Pause')).toBeNull();
    expect(button(app.root, 'Resume')).toBeNull();
    expect(link(app.root, 'Edit')).toBeNull();
    expect(button(app.root, 'Delete')).toBeNull();
    expect(app.root.querySelector('table[aria-label="Statistics"]')).not.toBeNull();
    expect(app.root.querySelector('table[aria-label="Recent checks"]')).not.toBeNull();
  });

  it('draws the chart as an image labelled with its range and totals', async () => {
    const app = await openDetail('OWNER');

    const svg = app.root.querySelector('svg[role="img"]') as SVGElement;
    expect(svg.getAttribute('aria-label')).toMatch(/^Response time of the latest 60 checks, /);
    expect(svg.getAttribute('aria-label')).toContain('19 failed');
    expect(svg.querySelector('path.line')?.getAttribute('d')).toMatch(/^M/);
    expect(svg.querySelectorAll('rect.failure').length).toBe(19);
    expect(svg.querySelectorAll('rect.band').length).toBe(1);
    expect(svg.querySelector('line.threshold')).not.toBeNull();
    expect(text(svg.querySelector('.threshold-label'))).toBe('Degraded above 2,000 ms');
  });

  it('leaves a text in place of the chart when fewer than two checks got an answer', async () => {
    const app = await openDetail('OWNER', { checkList: checks(1, 1) });

    expect(app.root.querySelector('svg[role="img"]')).toBeNull();
    expect(text(section(app, 'Response time'))).toContain('Not enough checks to chart yet');
    expect(text(section(app, 'Response time'))).toContain('last 1 check');
    expect(text(section(app, 'Response time'))).not.toContain('last 1 checks');
    expect(text(app.root)).not.toContain('No checks yet.');
  });

  it('shows the statistics by window, with the failure reasons of all of them', async () => {
    const app = await openDetail('OWNER');
    const table = app.root.querySelector('table[aria-label="Statistics"]') as HTMLElement;

    expect(Array.from(table.querySelectorAll('thead th')).map((th) => text(th))).toEqual([
      'Measure',
      '24h',
      '7d',
      '30d',
    ]);
    const rows = Array.from(table.querySelectorAll('tbody tr')).map((row) =>
      Array.from(row.children).map((cell) => text(cell)),
    );
    expect(rows[0]).toEqual(['Uptime', '98.681%', '99.593%', '99.711%']);
    expect(rows[1]).toEqual(['Checks', '1,440', '10,080', '43,200']);
    expect(rows.find((row) => row[0] === 'p99')).toEqual(['p99', '2,210', '2,210', '2,210']);
    expect(rows.find((row) => row[0] === 'TIMEOUT')).toEqual(['TIMEOUT', '19', '33', '96']);
    expect(rows.find((row) => row[0] === 'CONNECTION_FAILED')).toEqual(['CONNECTION_FAILED', '0', '0', '7']);
    expect(app.root.querySelector('input[name="stats-window"]')).toBeNull();
  });

  it('shows the configuration with the headers by name and the value hidden', async () => {
    const app = await openDetail('OWNER');
    const config = text(section(app, 'Configuration'));

    expect(config).toContain('Interval60 s');
    expect(config).toContain('Timeout10,000 ms');
    expect(config).toContain('Degraded above2,000 ms');
    expect(config).toContain('Expected status 200 to 299');
    expect(config).toContain('Follow redirectsYes');
    expect(config).toContain('Down after3 failed checks');
    expect(config).toContain('Recovered after2 good checks');
    expect(config).toContain('Header Authorizationvalue set, hidden');
    expect(config).toContain('version 3');
  });

  it('shows 25 checks and adds 25 more each time', async () => {
    const app = await openDetail('OWNER');
    const rows = () => app.root.querySelectorAll('table[aria-label="Recent checks"] tbody tr').length;

    expect(rows()).toBe(25);
    expect(text(section(app, 'Recent checks'))).toContain('showing 25 of the latest 60');
    (button(app.root, 'Show 25 more') as HTMLButtonElement).click();
    await app.settle();
    expect(rows()).toBe(50);
    (button(app.root, 'Show 25 more') as HTMLButtonElement).click();
    await app.settle();
    expect(rows()).toBe(60);
    expect(button(app.root, /^Show/)).toBeNull();
  });

  it('shows the time, the status, the figures and the reason of each check', async () => {
    const app = await openDetail('OWNER');
    const first = app.root.querySelector('table[aria-label="Recent checks"] tbody tr') as HTMLElement;
    const last = app.root.querySelectorAll('table[aria-label="Recent checks"] tbody tr')[24] as HTMLElement;

    expect(text(first)).toContain('Down');
    expect(text(first)).toContain('TIMEOUT');
    expect(text(first)).toContain('no response within 10000 ms');
    expect(text(last)).toContain('Up');
    expect(text(last)).toContain('200');
    expect(text(last)).toMatch(/\d+ ms/);
  });

  it('says there are no checks yet', async () => {
    const app = await openDetail('OWNER', { checkList: [] });

    expect(text(section(app, 'Recent checks'))).toContain('No checks yet.');
    expect(app.root.querySelector('table[aria-label="Recent checks"]')).toBeNull();
    expect(text(app.root).split('No checks yet.').length - 1).toBe(1);
    expect(text(section(app, 'Response time'))).toContain('Not enough checks to chart yet');
  });

  it('pauses the monitor and offers Resume, with a toast', async () => {
    const app = await openDetail('OWNER');

    (button(app.root, 'Pause') as HTMLButtonElement).click();
    await app.answer(
      POST('pause'),
      monitor({ state: { status: 'PAUSED', statusChangedAt: new Date().toISOString() } }),
      { headers: { ETag: '"4"' } },
    );
    await app.settle();

    expect(button(app.root, 'Resume')).not.toBeNull();
    expect(button(app.root, 'Pause')).toBeNull();
    expect(text(app.root.querySelector('.meta'))).toContain('Paused');
    expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual([
      'Monitor paused',
    ]);
  });

  it('shows the state the pause leaves, not an older reload that arrives after it', async () => {
    const app = await openDetail('OWNER');
    (button(app.root, 'Pause') as HTMLButtonElement).click();
    const pause = await app.next(POST('pause'));

    // The 30 s reload starts while the pause is on its way.
    const real = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(real + 31_000);
    document.dispatchEvent(new Event('visibilitychange'));
    const reload = await app.next((r) => r.method === 'GET' && r.url === MONITOR);
    clock.mockRestore();

    pause.flush(monitor({ state: { status: 'PAUSED', statusChangedAt: new Date().toISOString() } }), {
      headers: { ETag: '"4"' },
    });
    await app.settle();
    reload.flush(monitor(), { headers: { ETag: '"3"' } }); // the old state, answered late
    await app.settle();

    expect(button(app.root, 'Resume')).not.toBeNull();
    expect(button(app.root, 'Pause')).toBeNull();
  });

  it('reads the monitor again when the pause is refused because it was already paused', async () => {
    const app = await openDetail('OWNER');

    (button(app.root, 'Pause') as HTMLButtonElement).click();
    await app.answer(POST('pause'), { code: 'conflict', status: 409 }, { status: 409 });
    await app.answer(
      MONITOR,
      monitor({ state: { status: 'PAUSED', statusChangedAt: new Date().toISOString() } }),
      { headers: { ETag: '"4"' } },
    );
    await app.settle();

    expect(button(app.root, 'Resume')).not.toBeNull();
    expect(app.root.querySelector('[role="alert"]')).toBeNull();
    expect(TestBed.inject(ToastService).toasts()).toEqual([]);
  });

  it('reads the monitor again when the resume is refused because it was not paused', async () => {
    const app = await openDetail('OWNER', {
      monitorBody: monitor({ state: { status: 'PAUSED', statusChangedAt: new Date().toISOString() } }),
    });

    (button(app.root, 'Resume') as HTMLButtonElement).click();
    await app.answer(POST('resume'), { code: 'conflict', status: 409 }, { status: 409 });
    await app.answer(MONITOR, monitor(), { headers: { ETag: '"5"' } });
    await app.settle();

    expect(button(app.root, 'Pause')).not.toBeNull();
    expect(app.root.querySelector('[role="alert"]')).toBeNull();
  });

  it('resumes a paused monitor', async () => {
    const app = await openDetail('OWNER', {
      monitorBody: monitor({ state: { status: 'PAUSED', statusChangedAt: new Date().toISOString() } }),
    });

    (button(app.root, 'Resume') as HTMLButtonElement).click();
    await app.answer(POST('resume'), monitor({ state: { status: 'PENDING' } }));
    await app.settle();

    expect(button(app.root, 'Pause')).not.toBeNull();
    expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual([
      'Monitor resumed',
    ]);
  });

  it('shows the alert when the pause is refused', async () => {
    const app = await openDetail('OWNER');

    (button(app.root, 'Pause') as HTMLButtonElement).click();
    await app.answer(
      POST('pause'),
      { code: 'business-rule-violation', status: 422, requestId: 'req-9' },
      { status: 422 },
    );
    await app.settle();

    expect(app.root.querySelector('[role="alert"]')).not.toBeNull();
    expect(button(app.root, 'Pause')).not.toBeNull();
  });

  it('shows the detail of a resume refused by a business rule, without the code or the request ID', async () => {
    const app = await openDetail('OWNER', {
      monitorBody: monitor({ state: { status: 'PAUSED', statusChangedAt: new Date().toISOString() } }),
    });

    (button(app.root, 'Resume') as HTMLButtonElement).click();
    await app.answer(
      POST('resume'),
      {
        code: 'business-rule-violation',
        status: 409,
        detail: 'This monitor is suspended. Create it again to keep checking its URL.',
        requestId: 'req-409',
      },
      { status: 409 },
    );
    await app.settle();

    const alert = app.root.querySelector('[role="alert"]');
    expect(text(alert)).toContain('This monitor is suspended. Create it again to keep checking its URL.');
    expect(text(alert)).not.toContain('business-rule-violation');
    expect(text(alert)).not.toContain('req-409');
    expect(alert?.querySelector('.reference')).toBeNull();
    expect(button(app.root, 'Resume')).not.toBeNull();
  });

  it('shows the generic message when the refused resume has no detail', async () => {
    const app = await openDetail('OWNER', {
      monitorBody: monitor({ state: { status: 'PAUSED', statusChangedAt: new Date().toISOString() } }),
    });

    (button(app.root, 'Resume') as HTMLButtonElement).click();
    await app.answer(
      POST('resume'),
      { code: 'business-rule-violation', status: 409, requestId: 'req-409' },
      { status: 409 },
    );
    await app.settle();

    const alert = app.root.querySelector('[role="alert"]');
    expect(text(alert)).toContain('That action is not allowed in the current state.');
    expect(text(alert)).not.toContain('req-409');
  });

  it('asks before deleting, and goes back to the list with a toast', async () => {
    const app = await openDetail('OWNER');

    (button(app.root, 'Delete') as HTMLButtonElement).click();
    await app.settle();
    const dialog = app.root.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(text(dialog.querySelector('h2'))).toBe('Delete monitor?');
    expect(button(dialog, 'Cancel')).not.toBeNull();

    (button(dialog, 'Delete monitor') as HTMLButtonElement).click();
    const request = await app.next((r) => r.method === 'DELETE' && r.url === MONITOR);
    request.flush(null, { status: 204, statusText: 'No Content' });
    await app.settle();

    expect(TestBed.inject(Router).url).toBe('/orgs/o1/projects/p1/monitors');
    expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual([
      'Monitor deleted',
    ]);
  });

  it('keeps the monitor when the dialog is cancelled', async () => {
    const app = await openDetail('OWNER');
    (button(app.root, 'Delete') as HTMLButtonElement).click();
    await app.settle();

    (button(app.root.querySelector('dialog') as HTMLElement, 'Cancel') as HTMLButtonElement).click();
    await app.settle();

    expect(app.root.querySelector('dialog')).toBeNull();
    expect(TestBed.inject(Router).url).toBe('/orgs/o1/projects/p1/monitors/m1');
  });

  it('says «Monitor not found» for a monitor of another project', async () => {
    const app = await openDetail('OWNER', { monitorBody: monitor({ projectId: 'other' }) });

    expect(heading(app.root)).toBe('Monitor not found');
  });

  it('says «Monitor not found» when the API answers 404', async () => {
    const app = await startApp();
    const navigation = app.harness.navigateByUrl('/orgs/o1/projects/p1/monitors/m1');
    await app.answerDirectory('OWNER');
    await navigation;
    await app.answer(MONITOR, { code: 'resource-not-found', status: 404 }, { status: 404 });
    await app.answer(CHECKS, { code: 'resource-not-found', status: 404 }, { status: 404 });
    for (const window of ['24h', '7d', '30d']) {
      await app.answer(STATS(window), { code: 'resource-not-found', status: 404 }, { status: 404 });
    }
    await app.settle();

    expect(heading(app.root)).toBe('Monitor not found');
  });

  it('keeps the rest of the page when only the checks fail, and retries them', async () => {
    const app = await startApp();
    const navigation = app.harness.navigateByUrl('/orgs/o1/projects/p1/monitors/m1');
    await app.answerDirectory('OWNER');
    await navigation;
    await app.answer(MONITOR, monitor(), { headers: { ETag: '"3"' } });
    await app.answer(CHECKS, { code: 'internal-error', requestId: 'req-5' }, { status: 500 });
    for (const window of ['24h', '7d', '30d']) {
      await app.answer(STATS(window), stats(window));
    }
    await app.settle();

    expect(heading(app.root)).toBe('Payments API');
    expect(app.root.querySelector('table[aria-label="Statistics"]')).not.toBeNull();
    expect(text(section(app, 'Recent checks'))).toContain('Try again');

    (byName(section(app, 'Recent checks'), 'button', 'Try again') as HTMLButtonElement).click();
    await app.answer(CHECKS, { items: checks(5) });
    await app.settle();
    expect(app.root.querySelector('table[aria-label="Recent checks"]')).not.toBeNull();
  });

  it('shows the open incident under the header, with its cause and a link to it', async () => {
    const app = await openDetail('OWNER', { incidents: [incidentSummary({})] });

    const notice = app.root.querySelector('.incident-notice') as HTMLElement;
    expect(text(notice.querySelector('.notice-title'))).toBe('Active incident, open.');
    expect(text(notice.querySelector('.notice-text'))).toMatch(/^Opened \d\d:\d\d, cause TIMEOUT\.$/);
    expect(link(notice, 'View incident')?.getAttribute('href')).toBe('/orgs/o1/incidents/i1');
    expect(notice.querySelector('[role="status"]')).toBeNull();
  });

  it('says who acknowledged the incident and when', async () => {
    const app = await openDetail('OWNER', {
      incidents: [
        incidentSummary({
          status: 'ACKNOWLEDGED',
          acknowledgedAt: new Date(Date.now() - 780_000).toISOString(),
        }),
      ],
    });

    const notice = app.root.querySelector('.incident-notice') as HTMLElement;
    expect(text(notice.querySelector('.notice-title'))).toBe('Active incident, acknowledged.');
    expect(text(notice.querySelector('.notice-text'))).toMatch(
      /^Opened \d\d:\d\d, cause TIMEOUT\. Acknowledged by Ana Ruiz at \d\d:\d\d\.$/,
    );
  });

  it('draws no notice without an active incident, and links to the history for every role', async () => {
    const owner = await openDetail('OWNER');
    expect(owner.root.querySelector('.incident-notice')).toBeNull();
    expect(link(owner.root, 'Incident history')?.getAttribute('href')).toBe(
      '/orgs/o1/incidents?monitorId=m1',
    );

    TestBed.resetTestingModule();
    const viewer = await openDetail('VIEWER');
    expect(link(viewer.root, 'Incident history')?.getAttribute('href')).toBe(
      '/orgs/o1/incidents?monitorId=m1',
    );
  });
});

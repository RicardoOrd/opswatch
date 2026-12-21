import { Router } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppHarness, Role, page, startApp } from '../../testing/app-harness';
import { button, byName, field, heading, link, text, type } from '../../testing/dom';
import { NOW, acknowledgedIncident, incidentSummary, monitor, summary } from '../../testing/fixtures';

const LIST = '/api/v1/projects/p1/monitors?size=100';
const SUMMARY = '/api/v1/projects/p1/monitors/summary';

const MONITORS = [
  monitor({ id: 'm1', name: 'Donor portal', state: { status: 'UP', lastResponseTimeMs: 212, lastHttpStatus: 200, lastCheckedAt: new Date(NOW - 18_000).toISOString(), statusChangedAt: new Date(NOW - 4 * 86_400_000).toISOString() } }),
  monitor({ id: 'm2', name: 'Payments API' }),
  monitor({ id: 'm3', name: 'Public status page', state: { status: 'PENDING', nextCheckAt: new Date(NOW + 41_000).toISOString(), statusChangedAt: new Date(NOW - 60_000).toISOString() } }),
];

async function openList(role: Role, query = ''): Promise<AppHarness> {
  const app = await startApp();
  const navigation = app.harness.navigateByUrl(`/orgs/o1/projects/p1/monitors${query}`);
  await app.answerDirectory(role);
  await navigation;
  return app;
}

async function answerList(app: AppHarness, items = MONITORS, byStatus = { UP: 1, DOWN: 1, PENDING: 1 }) {
  await app.answer(SUMMARY, summary(byStatus));
  await app.answer(LIST, page(items));
  await app.settle();
}

describe('MonitorsPage', () => {
  // The relative times ("18 s ago", "Next check in 41 s") are read against the instant of the fixtures, not the wall clock.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('shows a loading state, then the summary tiles and the table', async () => {
    const app = await openList('OWNER');
    await app.settle();
    expect(app.root.querySelector('[aria-busy="true"] .skeleton')).not.toBeNull();

    await answerList(app);

    expect(heading(app.root)).toBe('Monitors');
    const group = app.root.querySelector('[role="group"][aria-label="Filter by status"]') as HTMLElement;
    const tiles = Array.from(group.querySelectorAll('button'));
    // The name comes from the visible content (a space between the figure and the word), not from an aria-label.
    expect(tiles.every((tile) => !tile.hasAttribute('aria-label'))).toBe(true);
    expect(tiles.map((tile) => tile.textContent)).toEqual([
      '1 Down',
      '0 Degraded',
      '1 Up',
      '0 Paused',
      '1 Pending',
    ]);
    expect(tiles.map((tile) => text(tile))).toEqual([
      '1 Down',
      '0 Degraded',
      '1 Up',
      '0 Paused',
      '1 Pending',
    ]);
    expect(tiles.every((tile) => tile.getAttribute('aria-pressed') === 'false')).toBe(true);

    const table = app.root.querySelector('table[aria-label="Monitors"]') as HTMLElement;
    const headers = Array.from(table.querySelectorAll('thead th')).map((th) => text(th));
    expect(headers).toEqual([
      'Status',
      'Name',
      'URL',
      'Method',
      'Last response',
      'HTTP',
      'Checked',
      'In this state',
    ]);
    expect(table.querySelector('th[aria-sort="ascending"]')?.textContent).toContain('Name');
    const rows = Array.from(table.querySelectorAll('tbody tr'));
    expect(rows.map((row) => text(row.querySelectorAll('td')[0]))).toEqual(['Up', 'Down', 'Pending']);
    expect(link(table, 'Donor portal')?.getAttribute('href')).toBe('/orgs/o1/projects/p1/monitors/m1');
    expect(text(rows[0])).toContain('212 ms');
    expect(text(rows[0])).toContain('18 s ago');
    expect(text(rows[0])).toContain('4 d');
    expect(text(rows[2])).toContain('Next check in 41 s');
    expect(text(app.root.querySelector('.page-sub'))).toContain('3 monitors');
  });

  it('keeps the URL whole when it is split for wrapping', async () => {
    const app = await openList('OWNER');
    await answerList(app);

    const cell = app.root.querySelector('td.url') as HTMLElement;

    expect(cell.textContent?.replace(/\s+/g, '')).toBe('https://api.charitylink.org/payments/health');
    expect(cell.querySelectorAll('wbr').length).toBeGreaterThan(3);
  });

  it('shows New monitor to a member and not to a viewer', async () => {
    const member = await openList('MEMBER');
    await answerList(member);
    expect(link(member.root.querySelector('main') as HTMLElement, 'New monitor')?.getAttribute('href')).toBe(
      '/orgs/o1/projects/p1/monitors/new',
    );
  });

  it('hides every action that would answer 403 from a viewer', async () => {
    const app = await openList('VIEWER');
    await answerList(app);

    const main = app.root.querySelector('main') as HTMLElement;
    expect(link(main, 'New monitor')).toBeNull();
    expect(link(main, 'Donor portal')).not.toBeNull();
  });

  it('filters by status from a tile: the status goes to the API and to the address', async () => {
    const app = await openList('OWNER');
    await answerList(app);

    (byName(app.root, 'button', '1 Down') as HTMLButtonElement).click();
    await app.answer(SUMMARY, summary({ UP: 1, DOWN: 1, PENDING: 1 }));
    await app.answer(`${LIST}&status=DOWN`, page([MONITORS[1]]));
    await app.settle();

    expect(TestBed.inject(Router).url).toBe('/orgs/o1/projects/p1/monitors?status=DOWN');
    expect(byName(app.root, 'button', '1 Down')?.getAttribute('aria-pressed')).toBe('true');
    expect(app.root.querySelectorAll('table[aria-label="Monitors"] tbody tr').length).toBe(1);

    // Pressing the active tile removes the filter.
    (byName(app.root, 'button', '1 Down') as HTMLButtonElement).click();
    await app.answer(SUMMARY, summary({ UP: 1, DOWN: 1, PENDING: 1 }));
    await app.answer(LIST, page(MONITORS));
    await app.settle();
    expect(TestBed.inject(Router).url).toBe('/orgs/o1/projects/p1/monitors');
  });

  it('keeps the filters of the address when the page is opened (a reload)', async () => {
    const app = await startApp();
    const navigation = app.harness.navigateByUrl('/orgs/o1/projects/p1/monitors?status=DOWN&q=pay');
    await app.answerDirectory('OWNER');
    await navigation;
    await app.answer(SUMMARY, summary({ DOWN: 1 }));
    await app.answer(`${LIST}&status=DOWN&q=pay`, page([MONITORS[1]]));
    await app.settle();

    expect(byName(app.root, 'button', '1 Down')?.getAttribute('aria-pressed')).toBe('true');
    expect(field(app.root, 'Search by name')?.value).toBe('pay');
  });

  it('searches by name a moment after the last key, once', async () => {
    const app = await openList('OWNER');
    await answerList(app);

    const search = field(app.root, 'Search by name');
    type(search, 'p');
    type(search, 'pay');
    await new Promise((resolve) => setTimeout(resolve, 100));
    app.http.expectNone((request) => request.urlWithParams.includes('q='));

    await app.answer(SUMMARY, summary({ UP: 1, DOWN: 1, PENDING: 1 }));
    await app.answer(`${LIST}&q=pay`, page([MONITORS[1]]));
    await app.settle();

    expect(TestBed.inject(Router).url).toBe('/orgs/o1/projects/p1/monitors?q=pay');
  });

  it('says so when the filters match nothing, and Clear filters brings everything back', async () => {
    const app = await openList('OWNER', '?q=zzz');
    await app.answer(SUMMARY, summary({ UP: 1 }));
    await app.answer(`${LIST}&q=zzz`, page([]));
    await app.settle();

    expect(text(app.root.querySelector('main'))).toContain('No monitors match these filters.');
    (button(app.root, 'Clear filters') as HTMLButtonElement).click();
    await app.answer(SUMMARY, summary({ UP: 1 }));
    await app.answer(LIST, page(MONITORS));
    await app.settle();

    expect(TestBed.inject(Router).url).toBe('/orgs/o1/projects/p1/monitors');
    expect(field(app.root, 'Search by name')?.value).toBe('');
    expect(app.root.querySelector('table[aria-label="Monitors"]')).not.toBeNull();
  });

  it('searches for the same text again after Clear filters', async () => {
    const app = await openList('OWNER');
    await answerList(app);
    const search = field(app.root, 'Search by name');

    type(search, 'pay');
    await app.answer(SUMMARY, summary({ UP: 1, DOWN: 1, PENDING: 1 }));
    await app.answer(`${LIST}&q=pay`, page([MONITORS[1]]));
    await app.settle();
    (button(app.root, 'Clear filters') as HTMLButtonElement | null)?.click();
    // No matches yet means no Clear filters button: clear through the address instead.
    void TestBed.inject(Router).navigateByUrl('/orgs/o1/projects/p1/monitors');
    await app.answer(SUMMARY, summary({ UP: 1, DOWN: 1, PENDING: 1 }));
    await app.answer(LIST, page(MONITORS));
    await app.settle();
    expect(field(app.root, 'Search by name')?.value).toBe('');

    type(field(app.root, 'Search by name'), 'pay');
    await app.answer(SUMMARY, summary({ UP: 1, DOWN: 1, PENDING: 1 }));
    await app.answer(`${LIST}&q=pay`, page([MONITORS[1]]));
    await app.settle();

    expect(TestBed.inject(Router).url).toBe('/orgs/o1/projects/p1/monitors?q=pay');
  });

  it('keeps the table semantics with explicit roles, since the phone layout turns the rows into grids', async () => {
    const app = await openList('OWNER');
    await answerList(app);
    const table = app.root.querySelector('table[aria-label="Monitors"]') as HTMLElement;

    expect(table.getAttribute('role')).toBe('table');
    expect(table.querySelectorAll('thead[role="rowgroup"] tr[role="row"] th[role="columnheader"]').length).toBe(8);
    expect(table.querySelectorAll('tbody[role="rowgroup"] > tr[role="row"]').length).toBe(3);
    expect(table.querySelectorAll('tbody td[role="cell"]').length).toBe(24);
  });

  it('offers the first monitor when the project has none', async () => {
    const app = await openList('ADMIN');
    await answerList(app, [], {} as never);

    const main = app.root.querySelector('main') as HTMLElement;
    expect(text(main.querySelector('h2'))).toBe('No monitors yet');
    expect(main.querySelectorAll('a[href$="/monitors/new"]').length).toBe(2);
    expect(main.querySelector('[role="group"]')).toBeNull();
  });

  it('explains to a viewer that someone else creates monitors', async () => {
    const app = await openList('VIEWER');
    await answerList(app, [], {} as never);

    const main = app.root.querySelector('main') as HTMLElement;
    expect(text(main.querySelector('h2'))).toBe('No monitors yet');
    expect(main.querySelector('a[href$="/monitors/new"]')).toBeNull();
    expect(text(main)).toContain('Only an owner, an admin or a member');
  });

  it('shows the error with its request ID and tries again', async () => {
    const app = await openList('OWNER');
    await app.answer(SUMMARY, { code: 'internal-error', requestId: 'req-77' }, { status: 500 });
    await app.answer(LIST, { code: 'internal-error', requestId: 'req-77' }, { status: 500 });
    await app.settle();

    expect(app.root.querySelector('[role="alert"]')).not.toBeNull();
    expect(text(app.root)).toContain('req-77');

    (button(app.root, 'Try again') as HTMLButtonElement).click();
    await answerList(app);
    expect(app.root.querySelector('table[aria-label="Monitors"]')).not.toBeNull();
    expect(app.root.querySelector('[role="alert"]')).toBeNull();
  });

  describe('the notices of the active incidents', () => {
    const NOTICES = '/api/v1/organizations/o1/incidents?status=OPEN,ACKNOWLEDGED&projectId=p1&page=0&size=3';
    const incidentsPage = (items: unknown[], total = items.length) => ({
      items,
      page: { number: 0, size: 3, totalElements: total, totalPages: 1 },
    });

    it('shows an open incident above the tiles, with how long ago it opened and a link to it', async () => {
      const app = await openList('MEMBER');
      await answerList(app);
      await app.answer(NOTICES, incidentsPage([incidentSummary({})]));
      await app.settle();

      const notice = app.root.querySelector('.incident-notice') as HTMLElement;
      expect(text(notice.querySelector('.notice-title'))).toBe('Payments API is down.');
      expect(text(notice.querySelector('.notice-text'))).toMatch(
        /^Incident open since \d\d:\d\d, 16 min ago\.$/,
      );
      expect(link(notice, 'View incident')?.getAttribute('href')).toBe('/orgs/o1/incidents/i1');
      expect(notice.querySelector('[role="status"]')).toBeNull();
      expect(notice.compareDocumentPosition(app.root.querySelector('.tiles') as Node)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      expect(app.root.querySelector('.notice-more')).toBeNull();
    });

    it('says who acknowledged it, reading the name from the incident', async () => {
      const app = await openList('MEMBER');
      await answerList(app);
      await app.answer(NOTICES, incidentsPage([incidentSummary({ status: 'ACKNOWLEDGED', acknowledgedAt: new Date(Date.now() - 780_000).toISOString() })]));
      await app.answer('/api/v1/incidents/i1', acknowledgedIncident());
      await app.settle();

      expect(text(app.root.querySelector('.incident-notice .notice-text'))).toMatch(
        /^Incident acknowledged by Ana Ruiz at \d\d:\d\d, opened \d\d:\d\d, 16 min ago\.$/,
      );
    });

    it('shows three at most and a link to all of them when there are more', async () => {
      const app = await openList('MEMBER');
      await answerList(app);
      const four = ['a', 'b', 'c'].map((id) => incidentSummary({ id, monitorName: `Monitor ${id}` }));
      await app.answer(NOTICES, incidentsPage(four, 4));
      await app.settle();

      expect(app.root.querySelectorAll('.incident-notice')).toHaveLength(3);
      expect(link(app.root, 'View all active incidents')?.getAttribute('href')).toBe(
        '/orgs/o1/incidents?status=active&projectId=p1',
      );
    });

    it('shows no notice when the project has no active incident, or when they cannot be read', async () => {
      const none = await openList('MEMBER');
      await answerList(none);
      await none.answer(NOTICES, incidentsPage([]));
      await none.settle();
      expect(none.root.querySelector('.incident-notice')).toBeNull();
      expect(none.root.querySelector('.tiles')).not.toBeNull();

      TestBed.resetTestingModule();
      const failing = await openList('MEMBER');
      await answerList(failing);
      await failing.answer(NOTICES, { code: 'internal-error' }, { status: 500 });
      await failing.settle();
      expect(failing.root.querySelector('.incident-notice')).toBeNull();
      expect(failing.root.querySelector('[role="alert"]')).toBeNull();
      expect(failing.root.querySelector('table[aria-label="Monitors"]')).not.toBeNull();
    });
  });
});

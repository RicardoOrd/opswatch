import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { AppHarness, Role, startApp } from '../../testing/app-harness';
import { button, byName, heading, link, text } from '../../testing/dom';
import { incidentSummary } from '../../testing/fixtures';

const BASE = '/api/v1/organizations/o1/incidents';
const url = (query: string) => `${BASE}?${query}`;

/** The page of the API for a list of incidents: `total` says how many match in all. */
const incidentsPage = (items: unknown[], total = items.length) => ({
  items,
  page: { number: 0, size: 25, totalElements: total, totalPages: Math.ceil(total / 25) },
});

const INCIDENTS = [
  incidentSummary({ id: 'i1', monitorName: 'Payments API', status: 'OPEN' }),
  incidentSummary({
    id: 'i2',
    monitorName: 'Donor portal',
    status: 'ACKNOWLEDGED',
    cause: 'UNEXPECTED_STATUS',
    causeHttpStatus: 503,
  }),
  incidentSummary({
    id: 'i3',
    monitorName: 'Old API',
    projectId: 'gone',
    status: 'RESOLVED',
    resolution: 'AUTO_RECOVERED',
    resolvedAt: new Date().toISOString(),
    durationSeconds: 7500,
  }),
];

async function openList(role: Role, query = ''): Promise<AppHarness> {
  const app = await startApp();
  const navigation = app.harness.navigateByUrl(`/orgs/o1/incidents${query}`);
  await app.answerDirectory(role);
  await navigation;
  return app;
}

describe('IncidentsPage', () => {
  it('shows a loading state, then the table with a status, a monitor, a project, a cause, a time and a duration', async () => {
    const app = await openList('VIEWER');
    await app.settle();
    expect(app.root.querySelector('[aria-busy="true"] .skeleton')).not.toBeNull();

    await app.answer(url('page=0&size=25'), incidentsPage(INCIDENTS));
    await app.settle();

    expect(heading(app.root)).toBe('Incidents');
    const table = app.root.querySelector('table[aria-label="Incidents"]') as HTMLElement;
    expect(Array.from(table.querySelectorAll('thead th')).map((th) => text(th))).toEqual([
      'Status',
      'Monitor',
      'Project',
      'Cause',
      'Opened',
      'Duration',
    ]);
    const rows = Array.from(table.querySelectorAll('tbody tr'));
    expect(rows.map((row) => text(row.querySelectorAll('td')[0]))).toEqual([
      'Open',
      'Acknowledged',
      'Resolved',
    ]);
    expect(link(table, 'Payments API')?.getAttribute('href')).toBe('/orgs/o1/incidents/i1');
    expect(text(rows[0]?.querySelectorAll('td')[2])).toBe('Donations platform');
    expect(text(rows[0]?.querySelectorAll('td')[3])).toBe('TIMEOUT');
    expect(text(rows[1]?.querySelectorAll('td')[3])).toBe('UNEXPECTED_STATUS 503');
    // A project that no longer exists is named as such.
    expect(text(rows[2]?.querySelectorAll('td')[2])).toBe('Deleted project');
    // Active: the time since it opened; resolved: how long it lasted.
    expect(text(rows[0]?.querySelectorAll('td')[5])).toBe('16 min');
    // Duration is data, in the monospace face, whether the incident is active or resolved.
    expect(rows.map((row) => row.querySelectorAll('td')[5]?.classList.contains('mono'))).toEqual([
      true,
      true,
      true,
    ]);
    expect(text(rows[2]?.querySelectorAll('td')[5])).toBe('2 h 5 min');
    expect(text(app.root.querySelector('.page-sub'))).toBe('3 incidents');
  });

  it('has the three status chips with aria-pressed, All first, and the project selector', async () => {
    const app = await openList('MEMBER');
    await app.answer(url('page=0&size=25'), incidentsPage(INCIDENTS));
    await app.settle();

    const group = app.root.querySelector('[role="group"][aria-label="Filter by status"]') as HTMLElement;
    const chips = Array.from(group.querySelectorAll('button'));
    expect(chips.map((chip) => [text(chip), chip.getAttribute('aria-pressed')])).toEqual([
      ['All', 'true'],
      ['Active', 'false'],
      ['Resolved', 'false'],
    ]);
    const select = app.root.querySelector('select') as HTMLSelectElement;
    expect(text(app.root.querySelector(`label[for="${select.id}"]`))).toBe('Project');
    expect(Array.from(select.options).map((option) => text(option))).toEqual([
      'All projects',
      'Donations platform',
    ]);
    expect(button(app.root, 'Clear filters')).toBeNull();
  });

  it('filters by status through the address and asks the API for those statuses', async () => {
    const app = await openList('MEMBER');
    await app.answer(url('page=0&size=25'), incidentsPage(INCIDENTS));
    await app.settle();

    (button(app.root, 'Active') as HTMLButtonElement).click();
    await app.answer(url('status=OPEN,ACKNOWLEDGED&page=0&size=25'), incidentsPage(INCIDENTS.slice(0, 2)));
    await app.settle();

    expect(TestBed.inject(Router).url).toBe('/orgs/o1/incidents?status=active');
    expect(byName(app.root, 'button', 'Active')?.getAttribute('aria-pressed')).toBe('true');
    expect(app.root.querySelectorAll('table[aria-label="Incidents"] tbody tr')).toHaveLength(2);
    expect(button(app.root, 'Clear filters')).not.toBeNull();
    expect(app.root.querySelectorAll('.filters button.btn')).toHaveLength(1);

    (byName(app.root, 'button', 'Resolved') as HTMLButtonElement).click();
    await app.answer(url('status=RESOLVED&page=0&size=25'), incidentsPage(INCIDENTS.slice(2)));
    await app.settle();
    expect(TestBed.inject(Router).url).toBe('/orgs/o1/incidents?status=resolved');

    (byName(app.root, 'button', 'All') as HTMLButtonElement).click();
    await app.answer(url('page=0&size=25'), incidentsPage(INCIDENTS));
    await app.settle();
    expect(TestBed.inject(Router).url).toBe('/orgs/o1/incidents');
  });

  it('keeps the filters of the address on a reload, and filters by project', async () => {
    const app = await openList('MEMBER', '?status=active&projectId=p1');
    await app.answer(
      url('status=OPEN,ACKNOWLEDGED&projectId=p1&page=0&size=25'),
      incidentsPage(INCIDENTS.slice(0, 2)),
    );
    await app.settle();

    expect(byName(app.root, 'button', 'Active')?.getAttribute('aria-pressed')).toBe('true');
    expect((app.root.querySelector('select') as HTMLSelectElement).value).toBe('p1');
  });

  it('shows the monitor of the link and clears every filter, the monitor included', async () => {
    const app = await openList('MEMBER', '?monitorId=m1');
    await app.answer(url('monitorId=m1&page=0&size=25'), incidentsPage(INCIDENTS.slice(0, 1)));
    await app.settle();

    expect(text(app.root.querySelector('.filter-note'))).toBe('Showing the incidents of Payments API.');

    (button(app.root, 'Clear filters') as HTMLButtonElement).click();
    await app.answer(url('page=0&size=25'), incidentsPage(INCIDENTS));
    await app.settle();

    expect(TestBed.inject(Router).url).toBe('/orgs/o1/incidents');
    expect(app.root.querySelector('.filter-note')).toBeNull();
  });

  it('says which monitor it is when the monitor has no incident to name it', async () => {
    const app = await openList('MEMBER', '?monitorId=m9');
    await app.answer(url('monitorId=m9&page=0&size=25'), incidentsPage([]));
    await app.settle();

    expect(text(app.root.querySelector('.filter-note'))).toBe('Showing the incidents of one monitor.');
    expect(text(app.root)).toContain('No incidents match these filters.');
  });

  it('says «No incidents yet» when there are none and no filter', async () => {
    const app = await openList('MEMBER');
    await app.answer(url('page=0&size=25'), incidentsPage([]));
    await app.settle();

    expect(text(app.root.querySelector('h2'))).toBe('No incidents yet');
    expect(app.root.querySelector('table')).toBeNull();
    expect(button(app.root, 'Clear filters')).toBeNull();
  });

  it('offers to clear the filters when they leave nothing', async () => {
    const app = await openList('MEMBER', '?status=resolved');
    await app.answer(url('status=RESOLVED&page=0&size=25'), incidentsPage([]));
    await app.settle();

    expect(text(app.root)).toContain('No incidents match these filters.');
    expect(app.root.querySelector('h2')).toBeNull();
    // One button, the one of the empty state; with results it is the one of the bar.
    expect(
      Array.from(app.root.querySelectorAll('button')).filter((b) => text(b) === 'Clear filters'),
    ).toHaveLength(1);
    expect(app.root.querySelector('.filters button.btn')).toBeNull();
  });

  it('shows 25 at a time and asks again for what is loaded when «Show 25 more» is pressed', async () => {
    const many = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) =>
        incidentSummary({ id: `i${from + i}`, monitorName: `Monitor ${from + i}` }),
      );
    const app = await openList('MEMBER');
    await app.answer(url('page=0&size=25'), incidentsPage(many(0, 25), 30));
    await app.settle();
    const rows = () => app.root.querySelectorAll('table[aria-label="Incidents"] tbody tr').length;

    expect(rows()).toBe(25);
    (button(app.root, 'Show 25 more') as HTMLButtonElement).click();
    await app.answer(url('page=0&size=25'), incidentsPage(many(0, 25), 30));
    await app.answer(url('page=1&size=25'), incidentsPage(many(25, 5), 30));
    await app.settle();

    expect(rows()).toBe(30);
    expect(button(app.root, /^Show/)).toBeNull();
  });

  it('shows the alert and retries when the list fails', async () => {
    const app = await openList('MEMBER');
    await app.answer(url('page=0&size=25'), { code: 'internal-error', requestId: 'req-3' }, { status: 500 });
    await app.settle();

    expect(app.root.querySelector('[role="alert"]')).not.toBeNull();
    (button(app.root, 'Try again') as HTMLButtonElement).click();
    await app.answer(url('page=0&size=25'), incidentsPage(INCIDENTS));
    await app.settle();
    expect(app.root.querySelector('table[aria-label="Incidents"]')).not.toBeNull();
  });

  it('does not say «No incidents yet» while the answer to a cleared filter is on its way', async () => {
    const app = await openList('MEMBER', '?status=resolved');
    await app.answer(url('status=RESOLVED&page=0&size=25'), incidentsPage([]));
    await app.settle();
    expect(text(app.root)).toContain('No incidents match these filters.');

    (button(app.root, 'Clear filters') as HTMLButtonElement).click();
    await app.settle();

    expect(text(app.root)).not.toContain('No incidents yet');
    expect(text(app.root)).not.toContain('No incidents match these filters.');
    expect(app.root.querySelector('[aria-busy="true"] .skeleton')).not.toBeNull();
    await app.answer(url('page=0&size=25'), incidentsPage(INCIDENTS));
    await app.settle();
    expect(app.root.querySelector('table[aria-label="Incidents"]')).not.toBeNull();
  });

  it('shows the alert and keeps what was loaded when «Show 25 more» fails, then tries the same page again', async () => {
    const many = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) =>
        incidentSummary({ id: `i${from + i}`, monitorName: `Monitor ${from + i}` }),
      );
    const app = await openList('MEMBER');
    await app.answer(url('page=0&size=25'), incidentsPage(many(0, 25), 30));
    await app.settle();
    const rows = () => app.root.querySelectorAll('table[aria-label="Incidents"] tbody tr').length;

    (button(app.root, 'Show 25 more') as HTMLButtonElement).click();
    await app.answer(url('page=0&size=25'), incidentsPage(many(0, 25), 30));
    await app.answer(url('page=1&size=25'), { code: 'internal-error', requestId: 'req-4' }, { status: 500 });
    await app.settle();

    expect(rows()).toBe(25);
    expect(app.root.querySelector('[role="alert"]')).not.toBeNull();

    (button(app.root, 'Show 25 more') as HTMLButtonElement).click();
    await app.answer(url('page=0&size=25'), incidentsPage(many(0, 25), 30));
    await app.answer(url('page=1&size=25'), incidentsPage(many(25, 5), 30));
    await app.settle();
    expect(rows()).toBe(30);
    expect(app.root.querySelector('[role="alert"]')).toBeNull();
  });
});

import { HttpRequest } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { ToastService } from '../../core/toast/toast.service';
import { AppHarness, Role, startApp } from '../../testing/app-harness';
import { button, field, heading, link, text, type } from '../../testing/dom';
import { acknowledgedIncident, incident, monitor } from '../../testing/fixtures';

const INCIDENT = '/api/v1/incidents/i1';
const MONITOR = '/api/v1/monitors/m1';
const ACKNOWLEDGE = (request: HttpRequest<unknown>) =>
  request.method === 'POST' && request.url === `${INCIDENT}/acknowledge`;

async function openDetail(
  role: Role,
  body: object = incident(),
  options: { projects?: unknown[]; monitorBody?: object | null } = {},
): Promise<AppHarness> {
  const app = await startApp();
  const navigation = app.harness.navigateByUrl('/orgs/o1/incidents/i1');
  await app.answerDirectory(role, options.projects);
  await navigation;
  await app.answer(INCIDENT, body);
  if ((body as { status?: string }).status === 'ACKNOWLEDGED') {
    await answerMonitor(app, options.monitorBody === undefined ? monitor() : options.monitorBody);
  }
  await app.settle();
  return app;
}

/** The monitor the acknowledged panel reads its recovery threshold from; `null` is a 404. */
async function answerMonitor(app: AppHarness, body: object | null): Promise<void> {
  if (body === null) {
    await app.answer(MONITOR, { code: 'resource-not-found', status: 404 }, { status: 404 });
  } else {
    await app.answer(MONITOR, body, { headers: { ETag: '"3"' } });
  }
}

const section = (app: AppHarness, name: string): HTMLElement => {
  const found = Array.from(app.root.querySelectorAll('section, form')).find(
    (candidate) => text(candidate.querySelector('h2')) === name,
  );
  if (!found) throw new Error(`no section ${name}`);
  return found as HTMLElement;
};

describe('IncidentDetailPage', () => {
  it('shows the header, the breadcrumb, the timeline and the details of an open incident', async () => {
    const app = await openDetail('OWNER');

    expect(heading(app.root)).toBe('Payments API is down');
    const crumbs = app.root.querySelector('nav[aria-label="Breadcrumb"]') as HTMLElement;
    expect(link(crumbs, 'Incidents')?.getAttribute('href')).toBe('/orgs/o1/incidents');
    expect(text(crumbs.querySelector('[aria-current="page"]'))).toBe('Incident');
    const meta = text(app.root.querySelector('.meta'));
    expect(meta).toContain('Open');
    expect(meta).toMatch(/Opened \d\d:\d\d/);
    expect(meta).toContain('16 min so far');
    // The large badge, which has the tone of its state (Open: the one of Down).
    const badge = app.root.querySelector('.meta ow-status') as HTMLElement;
    expect(badge.classList.contains('large')).toBe(true);
    expect(badge.classList.contains('st-open')).toBe(true);
    expect(Array.from(app.root.querySelectorAll('main h2')).map((h) => text(h))).toEqual([
      'Timeline',
      'Acknowledge',
      'Details',
    ]);

    const entries = app.root.querySelectorAll('.timeline li');
    expect(entries).toHaveLength(1);
    expect(text(entries[0]?.querySelector('h3'))).toMatch(/^Opened [A-Z][a-z]{2} \d+, \d\d:\d\d:\d\d$/);
    expect(text(entries[0]?.querySelector('.by'))).toBe('by OpsWatch');

    const details = text(section(app, 'Details'));
    expect(details).toContain('MonitorPayments API');
    expect(details).toContain('ProjectDonations platform');
    expect(details).toContain('CauseTIMEOUT');
    expect(details).toContain('HTTP status none, no response');
    expect(details).toContain('Acknowledgednot yet');
    expect(details).toContain('Open for16 min');
    expect(details).toContain('Resolvednot yet');
    expect(
      link(section(app, 'Details'), 'Payments API')?.getAttribute('href'),
    ).toBe('/orgs/o1/projects/p1/monitors/m1');
  });

  it('gives a member the acknowledge form with a note of 500 characters and a counter', async () => {
    const app = await openDetail('MEMBER');
    const panel = section(app, 'Acknowledge');
    const note = field(panel, 'Note') as HTMLInputElement;

    expect(note.getAttribute('maxlength')).toBe('500');
    expect(text(panel)).toContain('0 / 500');
    type(note, 'Looking');
    await app.settle();
    expect(text(panel)).toContain('7 / 500');
    expect(button(panel, 'Acknowledge incident')).not.toBeNull();
  });

  it('shows a viewer the «Open» panel and no way to acknowledge', async () => {
    const app = await openDetail('VIEWER');

    expect(text(section(app, 'Open'))).toContain('Nobody has acknowledged this incident yet.');
    expect(button(app.root, 'Acknowledge incident')).toBeNull();
    expect(field(app.root, 'Note')).toBeNull();
  });

  it('acknowledges: the badge, the timeline and the panel change without a reload, with a toast', async () => {
    const app = await openDetail('MEMBER');
    type(field(app.root, 'Note'), '  Looking into it  ');

    (button(app.root, 'Acknowledge incident') as HTMLButtonElement).click();
    const request = await app.next(ACKNOWLEDGE);
    expect(request.request.body).toEqual({ note: 'Looking into it' });
    request.flush(acknowledgedIncident({ timeline: [
      { type: 'OPENED', occurredAt: new Date(Date.now() - 960_000).toISOString(), actor: null, note: null },
      {
        type: 'ACKNOWLEDGED',
        occurredAt: new Date().toISOString(),
        actor: { id: 'u1', displayName: 'Ana Ruiz' },
        note: 'Looking into it',
      },
    ] }));
    await app.settle();
    // The panel of an acknowledged incident reads the recovery threshold of the monitor.
    await app.answer(MONITOR, monitor(), { headers: { ETag: '"3"' } });
    await app.settle();

    expect(text(app.root.querySelector('.meta'))).toContain('Acknowledged');
    const entries = Array.from(app.root.querySelectorAll('.timeline li'));
    expect(entries).toHaveLength(2);
    expect(text(entries[1]?.querySelector('h3'))).toMatch(/^Acknowledged /);
    expect(text(entries[1]?.querySelector('.by'))).toBe('by Ana Ruiz');
    expect(text(entries[1]?.querySelector('blockquote'))).toBe('Looking into it');
    expect(button(app.root, 'Acknowledge incident')).toBeNull();
    const panel = text(section(app, 'Acknowledged'));
    expect(panel).toMatch(/^AcknowledgedAna Ruiz acknowledged this incident at \d\d:\d\d\./);
    expect(panel).toContain('There is no manual resolve.');
    expect(panel).toContain('after 2 good checks in a row, or when the monitor is paused.');
    expect(text(section(app, 'Details'))).toMatch(/Acknowledged[A-Z][a-z]{2} \d+, \d\d:\d\d, Ana Ruiz/);
    expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual([
      'Incident acknowledged',
    ]);
    // Nothing asked the incident again: the page took the answer of the acknowledge.
    app.http.expectNone(INCIDENT);
  });

  it('sends no body when the note is empty', async () => {
    const app = await openDetail('MEMBER');

    (button(app.root, 'Acknowledge incident') as HTMLButtonElement).click();
    const request = await app.next(ACKNOWLEDGE);

    expect(request.request.body).toBeNull();
    request.flush(acknowledgedIncident());
    await app.settle();
    await app.answer(MONITOR, monitor());
  });

  it('marks the note when the API refuses it', async () => {
    const app = await openDetail('MEMBER');
    type(field(app.root, 'Note'), 'bad');

    (button(app.root, 'Acknowledge incident') as HTMLButtonElement).click();
    await app.answer(
      ACKNOWLEDGE,
      {
        code: 'validation-error',
        status: 400,
        errors: [{ field: 'note', message: 'must not contain control characters' }],
      },
      { status: 400 },
    );
    await app.settle();

    const note = field(app.root, 'Note') as HTMLInputElement;
    expect(note.getAttribute('aria-invalid')).toBe('true');
    expect(text(app.root.querySelector(`#${CSS.escape(note.id)}-error`))).toBe(
      'must not contain control characters',
    );
    expect(app.root.querySelector('[role="alert"]')).not.toBeNull();
    expect(button(app.root, 'Acknowledge incident')).not.toBeNull();
  });

  it('reloads the incident and shows the alert with its code when the acknowledge gives 409', async () => {
    const app = await openDetail('MEMBER');

    (button(app.root, 'Acknowledge incident') as HTMLButtonElement).click();
    await app.answer(
      ACKNOWLEDGE,
      { code: 'business-rule-violation', status: 409, requestId: 'req-7' },
      { status: 409 },
    );
    await app.answer(
      INCIDENT,
      acknowledgedIncident({ acknowledgedBy: { id: 'u2', displayName: 'Luis Vega' } }),
    );
    await app.answer(MONITOR, monitor(), { headers: { ETag: '"3"' } });
    await app.settle();

    const alert = app.root.querySelector('[role="alert"]') as HTMLElement;
    expect(text(alert)).toContain('business-rule-violation');
    expect(text(alert)).toContain('req-7');
    expect(text(section(app, 'Acknowledged'))).toContain('Luis Vega acknowledged this incident at');
    expect(button(app.root, 'Acknowledge incident')).toBeNull();
    expect(TestBed.inject(ToastService).toasts()).toEqual([]);
  });

  it('says «A deleted account» when nobody is left to name', async () => {
    const app = await openDetail('OWNER', acknowledgedIncident({ acknowledgedBy: null }));

    expect(text(section(app, 'Acknowledged'))).toContain('A deleted account acknowledged this incident at');
  });

  it('says «enough good checks» when the monitor no longer exists', async () => {
    const app = await openDetail('OWNER', acknowledgedIncident(), { monitorBody: null });

    expect(text(section(app, 'Acknowledged'))).toContain(
      'closes by itself after enough good checks in a row',
    );
  });

  it('shows why a resolved incident closed and how long it lasted', async () => {
    const reasons: [string, string][] = [
      ['AUTO_RECOVERED', 'The monitor recovered.'],
      ['MONITOR_PAUSED', 'The monitor was paused.'],
      ['MONITOR_DELETED', 'The monitor was deleted.'],
    ];
    for (const [resolution, sentence] of reasons) {
      TestBed.resetTestingModule();
      const app = await openDetail(
        'MEMBER',
        incident({
          status: 'RESOLVED',
          resolution,
          resolvedAt: new Date().toISOString(),
          durationSeconds: 960,
          timeline: [
            { type: 'OPENED', occurredAt: '2026-12-18T09:14:00Z', actor: null, note: null },
            { type: 'RESOLVED', occurredAt: '2026-12-18T09:30:00Z', actor: null, note: null },
          ],
        }),
      );

      expect(heading(app.root)).toBe('Payments API was down');
      expect(text(app.root.querySelector('.meta'))).toContain('lasted 16 min');
      expect(text(section(app, 'Resolved'))).toContain(sentence);
      expect(button(app.root, 'Acknowledge incident')).toBeNull();
      expect(text(section(app, 'Details'))).toContain('Duration16 min');
      expect(app.root.querySelectorAll('.timeline li')).toHaveLength(2);
    }
  });

  it('shows the note as text: nothing from it becomes an element', async () => {
    const payload = '<img src=x onerror=alert(1)>';
    const app = await openDetail(
      'OWNER',
      acknowledgedIncident({
        timeline: [
          { type: 'OPENED', occurredAt: '2026-12-18T09:14:00Z', actor: null, note: null },
          {
            type: 'ACKNOWLEDGED',
            occurredAt: '2026-12-18T09:17:00Z',
            actor: { id: 'u1', displayName: '<b>Ana</b>' },
            note: payload,
          },
        ],
      }),
    );

    expect(text(app.root.querySelector('.timeline blockquote'))).toBe(payload);
    expect(app.root.querySelector('.timeline img')).toBeNull();
    expect(app.root.querySelector('main img')).toBeNull();
    expect(app.root.querySelector('.timeline b')).toBeNull();
    expect(text(app.root.querySelectorAll('.timeline .by')[1])).toBe('by <b>Ana</b>');
  });

  it('says «Deleted project» and shows the monitor as text when the project is gone', async () => {
    const app = await openDetail('OWNER', incident({ projectId: 'gone' }));
    const details = section(app, 'Details');

    expect(text(details)).toContain('ProjectDeleted project');
    expect(link(details, 'Payments API')).toBeNull();
    expect(text(details)).toContain('Monitor Payments API');
  });

  it('says «Incident not found» for an incident of another organization or a 404', async () => {
    const other = await openDetail('OWNER', incident({ organizationId: 'other' }));
    expect(heading(other.root)).toBe('Incident not found');

    TestBed.resetTestingModule();
    const app = await startApp();
    const navigation = app.harness.navigateByUrl('/orgs/o1/incidents/i1');
    await app.answerDirectory('OWNER');
    await navigation;
    await app.answer(INCIDENT, { code: 'resource-not-found', status: 404 }, { status: 404 });
    await app.settle();

    expect(heading(app.root)).toBe('Incident not found');
  });

  it('keeps the Incidents tab active', async () => {
    const app = await openDetail('OWNER');

    const tab = link(app.root.querySelector('nav[aria-label="Main"]') as HTMLElement, 'Incidents');
    expect(tab?.getAttribute('aria-current')).toBe('page');
  });

  it('ignores a second click while the acknowledge is on its way: one request, no alert', async () => {
    const app = await openDetail('MEMBER');
    const submit = button(app.root, 'Acknowledge incident') as HTMLButtonElement;

    submit.click();
    submit.click();
    const request = await app.next(ACKNOWLEDGE); // expectOne: a second POST would fail here
    request.flush(acknowledgedIncident());
    await app.settle();
    await app.answer(MONITOR, monitor(), { headers: { ETag: '"3"' } });
    await app.settle();

    expect(app.root.querySelector('[role="alert"]')).toBeNull();
    expect(text(app.root.querySelector('.meta'))).toContain('Acknowledged');
    expect(TestBed.inject(ToastService).toasts()).toHaveLength(1);
  });

  it('counts the note in the same units as maxlength (UTF-16), not in code points', async () => {
    const app = await openDetail('MEMBER');

    type(field(app.root, 'Note'), 'a😀');
    await app.settle();

    expect(text(app.root)).toContain('3 / 500');
  });
});

import { HttpRequest } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { AppHarness, Role, page, startApp } from '../../testing/app-harness';
import { button, heading, link, text } from '../../testing/dom';
import { MEMBERS, auditEntry, member } from '../../testing/fixtures';

const MEMBERS_URL = '/api/v1/organizations/o1/members?size=100';
const AUDIT = '/api/v1/organizations/o1/audit-log';
const ACTOR = '0192a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a5b';
const FORMER = '0192ffff-c3d4-4e5f-8a9b-0c1d2e3f4a5b';
/** The members of the tests, plus one whose id is a real UUID, like the ones the API sends. */
const PEOPLE = [...MEMBERS, member({ userId: ACTOR, displayName: 'Rosa Gil', role: 'MEMBER' })];

const isAudit = (r: HttpRequest<unknown>) => r.url === AUDIT;
const withParams = (params: Record<string, string>) => (r: HttpRequest<unknown>) =>
  isAudit(r) && Object.entries(params).every(([name, value]) => r.params.get(name) === value);
const cursorPage = (items: unknown[], nextCursor: string | null = null) => ({ items, nextCursor });

async function open(
  role: Role,
  items: unknown[] = [auditEntry()],
  query = '',
  nextCursor: string | null = null,
): Promise<AppHarness> {
  const app = await startApp();
  const navigation = app.harness.navigateByUrl(`/orgs/o1/audit-log${query}`);
  await app.answerDirectory(role);
  await navigation;
  await app.answer(MEMBERS_URL, page(PEOPLE));
  await app.answer(isAudit, cursorPage(items, nextCursor));
  await app.settle();
  return app;
}

function choose(root: HTMLElement, id: string, value: string): void {
  const control = root.querySelector(`#${id}`) as HTMLInputElement | HTMLSelectElement;
  control.value = value;
  control.dispatchEvent(new Event('change', { bubbles: true }));
}

const url = () => TestBed.inject(Router).url;
const rows = (app: AppHarness) =>
  Array.from(
    (app.root.querySelector('table[aria-label="Audit log"]') as HTMLElement).querySelectorAll('tbody tr'),
  ).map((row) =>
    Array.from(row.querySelectorAll('td')).map((cell) =>
      cell.children.length > 0 ? Array.from(cell.children).map((part) => text(part)).join(' ') : text(cell),
    ),
  );

describe('AuditLogPage', () => {
  it('lists the entries, newest first, with the label, the code and the details of each', async () => {
    const app = await open('OWNER', [
      auditEntry(),
      auditEntry({
        id: 'e2',
        occurredAt: '2026-12-12T10:03:00Z',
        action: 'member.removed',
        target: { type: 'member', id: 'u4' },
        details: { role: 'VIEWER' },
        requestId: null,
      }),
    ]);

    expect(heading(app.root)).toBe('Audit log');
    expect(text(app.root.querySelector('.page-sub'))).toBe('Entries are kept for 365 days.');
    const table = app.root.querySelector('table[aria-label="Audit log"]') as HTMLElement;
    expect(Array.from(table.querySelectorAll('thead th')).map((th) => text(th))).toEqual([
      'When',
      'Actor',
      'Action',
      'Details',
    ]);
    const time = table.querySelector('tbody tr time') as HTMLTimeElement;
    expect(time.getAttribute('datetime')).toBe('2026-12-12T10:06:00.000Z');
    expect(rows(app)[0]?.slice(1)).toEqual([
      'Ana Ruiz',
      'Role changed member.role_changed',
      'Marta Soto: Member → Admin Request ID 5c0e8f3a-0000-4000-8000-000000000001',
    ]);
    expect(rows(app)[1]?.slice(1)).toEqual([
      'Ana Ruiz',
      'Member removed member.removed',
      'Iker Pons, was Viewer',
    ]);
    expect(table.querySelector('.action-code')?.classList.contains('mono')).toBe(true);
  });

  it('asks for 50 entries and the members, and nothing else', async () => {
    const app = await startApp();
    const navigation = app.harness.navigateByUrl('/orgs/o1/audit-log');
    await app.answerDirectory('ADMIN');
    await navigation;
    const request = await app.next(isAudit);
    expect(request.request.params.get('limit')).toBe('50');
    expect(request.request.params.keys().sort()).toEqual(['limit']);
    request.flush(cursorPage([]));
    await app.answer(MEMBERS_URL, page(PEOPLE));
  });

  it('names who acts when nobody does, an account that is gone, and a member who left', async () => {
    const app = await open('OWNER', [
      auditEntry({ id: 'a', action: 'recipient.confirmed', actor: null, target: { type: 'recipient', id: 'r1' }, details: {}, requestId: null }),
      auditEntry({ id: 'b', action: 'project.deleted', actor: null, target: { type: 'project', id: 'p1' }, details: { name: 'Web', cause: 'organization-deleted' }, requestId: null }),
      auditEntry({ id: 'c', actor: { id: 'u9', displayName: null }, target: { type: 'member', id: 'gone' }, details: { from: 'MEMBER', to: 'VIEWER' }, requestId: null }),
    ]);

    expect(rows(app).map((row) => row.slice(1))).toEqual([
      ['Email recipient', 'Recipient confirmed recipient.confirmed', ''],
      ['OpsWatch', 'Project deleted project.deleted', '"Web", with the organization'],
      ['Deleted account', 'Role changed member.role_changed', 'A former member: Member → Viewer'],
    ]);
  });

  it('links a paused monitor, and shows only the code of an action it does not know', async () => {
    const app = await open('OWNER', [
      auditEntry({ id: 'a', action: 'monitor.paused', target: { type: 'monitor', id: 'm1' }, details: { projectId: 'p1' }, requestId: null }),
      auditEntry({ id: 'b', action: 'widget.exploded', target: null, details: { size: 3 }, requestId: null }),
    ]);

    const cells = Array.from(app.root.querySelectorAll('tbody tr'));
    expect(link(cells[0] as HTMLElement, 'View monitor')?.getAttribute('href')).toBe(
      '/orgs/o1/projects/p1/monitors/m1',
    );
    expect(text(cells[1]?.querySelector('.c-action'))).toBe('widget.exploded');
    expect(text(cells[1]?.querySelector('.c-details'))).toBe('');
  });

  it('says why a monitor was paused by the system, keeps its link, and names OpsWatch as the actor', async () => {
    const app = await open('OWNER', [
      auditEntry({ id: 'a', action: 'monitor.paused', actor: null, target: { type: 'monitor', id: 'm1' }, details: { projectId: 'p1', cause: 'account-disabled' }, requestId: null }),
      auditEntry({ id: 'b', action: 'monitor.paused', target: { type: 'monitor', id: 'm2' }, details: { projectId: 'p1', cause: 'request' }, requestId: null }),
      auditEntry({ id: 'c', action: 'monitor.paused', target: { type: 'monitor', id: 'm3' }, details: { projectId: 'p1' }, requestId: null }),
      auditEntry({ id: 'd', action: 'monitor.resumed', target: { type: 'monitor', id: 'm4' }, details: { projectId: 'p1', cause: 'account-disabled' }, requestId: null }),
    ]);

    expect(rows(app).map((row) => [row[1], row[3]])).toEqual([
      ['OpsWatch', 'Paused because an account is disabled View monitor'],
      ['Ana Ruiz', 'View monitor'],
      ['Ana Ruiz', 'View monitor'],
      ['Ana Ruiz', 'View monitor'],
    ]);
    const first = app.root.querySelector('tbody tr') as HTMLElement;
    expect(link(first, 'View monitor')?.getAttribute('href')).toBe('/orgs/o1/projects/p1/monitors/m1');
  });

  it('draws what the API sends as plain text', async () => {
    const hostile = '<img src=x onerror=alert(1)>';
    const app = await open('OWNER', [
      auditEntry({ actor: { id: 'u1', displayName: hostile }, action: 'channel.created', target: { type: 'channel', id: 'c1' }, details: { name: hostile, type: 'EMAIL' } }),
    ]);

    expect(text(app.root.querySelector('tbody'))).toContain(hostile);
    expect(app.root.querySelector('main img')).toBeNull();
  });

  describe('filters', () => {
    it('offers All actions first, one group per kind of action, and the members as actors', async () => {
      const app = await open('OWNER');

      const action = app.root.querySelector('#audit-action') as HTMLSelectElement;
      expect(text(action.querySelector(':scope > option'))).toBe('All actions');
      expect(Array.from(action.querySelectorAll(':scope > optgroup')).map((g) => g.getAttribute('label'))).toEqual([
        'Organization',
        'Invitations',
        'Members',
        'Projects',
        'Monitors',
        'Channels',
        'Recipients',
      ]);
      expect(action.querySelectorAll('option')).toHaveLength(20);
      const actor = app.root.querySelector('#audit-actor') as HTMLSelectElement;
      expect(Array.from(actor.querySelectorAll('option')).map((o) => text(o))).toEqual([
        'Anyone',
        'Ana Ruiz',
        'Luis Vega',
        'Marta Soto',
        'Iker Pons',
        'Rosa Gil',
      ]);
      const day = app.root.querySelector('#audit-from') as HTMLInputElement;
      expect(day.type).toBe('date');
      expect((app.root.querySelector('#audit-to') as HTMLInputElement).type).toBe('date');
      expect(button(app.root, 'Clear filters')).toBeNull();
    });

    it('applies an action as it changes, in the address and in the request', async () => {
      const app = await open('OWNER');

      choose(app.root, 'audit-action', 'member.role_changed');
      const request = await app.next(withParams({ action: 'member.role_changed' }));
      request.flush(cursorPage([auditEntry()]));
      await app.settle();

      expect(url()).toBe('/orgs/o1/audit-log?action=member.role_changed');
      expect((app.root.querySelector('#audit-action') as HTMLSelectElement).value).toBe('member.role_changed');
      expect(button(app.root, 'Clear filters')).not.toBeNull();
    });

    it('applies the actor', async () => {
      const app = await open('OWNER');

      choose(app.root, 'audit-actor', ACTOR);
      (await app.next(withParams({ actorId: ACTOR }))).flush(cursorPage([auditEntry()]));
      await app.settle();

      expect(url()).toBe(`/orgs/o1/audit-log?actorId=${ACTOR}`);
      expect(text(app.root.querySelector('#audit-actor option:checked'))).toBe('Rosa Gil');
    });

    it('turns the days into the start of From and the start of the day after To, in local time', async () => {
      const app = await open('OWNER');

      choose(app.root, 'audit-from', '2026-12-01');
      (await app.next(withParams({ from: new Date(2026, 11, 1).toISOString() }))).flush(cursorPage([auditEntry()]));
      await app.settle();
      choose(app.root, 'audit-to', '2026-12-21');
      const request = await app.next(
        withParams({
          from: new Date(2026, 11, 1).toISOString(),
          to: new Date(2026, 11, 22).toISOString(),
        }),
      );
      request.flush(cursorPage([auditEntry()]));
      await app.settle();

      expect(url()).toBe('/orgs/o1/audit-log?from=2026-12-01&to=2026-12-21');
    });

    it('says To must be on or after From, and asks for nothing', async () => {
      const app = await open('OWNER');

      choose(app.root, 'audit-from', '2026-12-21');
      (await app.next(withParams({ from: new Date(2026, 11, 21).toISOString() }))).flush(cursorPage([]));
      await app.settle();
      choose(app.root, 'audit-to', '2026-12-01');
      await app.settle();

      const to = app.root.querySelector('#audit-to') as HTMLInputElement;
      expect(to.getAttribute('aria-invalid')).toBe('true');
      expect(text(app.root.querySelector(`#${to.getAttribute('aria-describedby')}`))).toBe(
        'Must be on or after From.',
      );
      app.http.expectNone(isAudit);
      expect(app.root.querySelector('table[aria-label="Audit log"]')).toBeNull();
      expect(button(app.root, 'Clear filters')).not.toBeNull();
    });

    it('keeps the filters of the address when the page opens', async () => {
      const app = await startApp();
      const navigation = app.harness.navigateByUrl(
        `/orgs/o1/audit-log?action=member.role_changed&actorId=${FORMER}&from=2026-12-01&to=2026-12-21`,
      );
      await app.answerDirectory('OWNER');
      await navigation;
      await app.answer(MEMBERS_URL, page(PEOPLE));
      const request = await app.next(
        withParams({
          action: 'member.role_changed',
          actorId: FORMER,
          from: new Date(2026, 11, 1).toISOString(),
          to: new Date(2026, 11, 22).toISOString(),
        }),
      );
      request.flush(cursorPage([auditEntry()]));
      await app.settle();

      expect((app.root.querySelector('#audit-action') as HTMLSelectElement).value).toBe('member.role_changed');
      expect((app.root.querySelector('#audit-from') as HTMLInputElement).value).toBe('2026-12-01');
      expect((app.root.querySelector('#audit-to') as HTMLInputElement).value).toBe('2026-12-21');
      // A member who is no longer in the list is still a filter, as «A former member».
      expect(text(app.root.querySelector('#audit-actor option:checked'))).toBe(
        'A former member',
      );
    });

    it('clears them all with the button, which is the only one when nothing matches', async () => {
      const app = await open('OWNER', [auditEntry()], '?action=member.left');

      expect(button(app.root, 'Clear filters')).not.toBeNull();
      choose(app.root, 'audit-action', 'member.joined');
      (await app.next(withParams({ action: 'member.joined' }))).flush(cursorPage([]));
      await app.settle();

      expect(text(app.root.querySelector('.empty'))).toContain('No entries match these filters.');
      expect(
        Array.from(app.root.querySelectorAll('button')).filter((b) => text(b) === 'Clear filters'),
      ).toHaveLength(1);

      (button(app.root, 'Clear filters') as HTMLButtonElement).click();
      const request = await app.next((r) => isAudit(r) && r.params.keys().join() === 'limit');
      request.flush(cursorPage([auditEntry()]));
      await app.settle();
      expect(url()).toBe('/orgs/o1/audit-log');
    });
  });

  it('says there are no entries yet when nothing is filtered', async () => {
    const app = await open('OWNER', []);

    expect(text(app.root.querySelector('h2'))).toBe('No entries yet');
    expect(text(app.root.querySelector('.empty'))).toContain(
      'Changes to members, invitations, projects, monitors and channels show up here.',
    );
    expect(button(app.root, 'Clear filters')).toBeNull();
  });

  describe('cursor', () => {
    it('shows 50 more with the cursor, adds them, and hides the button on the last page', async () => {
      const app = await open('OWNER', [auditEntry()], '', 'cursor-1');

      const more = button(app.root, 'Show 50 more') as HTMLButtonElement;
      more.click();
      more.click();
      const requests = app.http.match(withParams({ cursor: 'cursor-1', limit: '50' }));
      expect(requests).toHaveLength(1);
      requests[0]?.flush(cursorPage([auditEntry({ id: 'e2', action: 'member.left', details: { role: 'MEMBER' } })]));
      await app.settle();

      expect(rows(app)).toHaveLength(2);
      expect(button(app.root, 'Show 50 more')).toBeNull();
    });

    it('keeps the entries and says so when the next page fails', async () => {
      const app = await open('OWNER', [auditEntry()], '', 'cursor-1');

      (button(app.root, 'Show 50 more') as HTMLButtonElement).click();
      await app.answer(withParams({ cursor: 'cursor-1' }), { code: 'internal-error', status: 500 }, { status: 500 });
      await app.settle();

      expect(rows(app)).toHaveLength(1);
      expect(app.root.querySelector('[role="alert"]')).not.toBeNull();
      expect(button(app.root, 'Show 50 more')).not.toBeNull();
    });
  });

  for (const role of ['MEMBER', 'VIEWER'] as const) {
    it(`tells a ${role.toLowerCase()} there is no access, and calls neither the audit log nor the members`, async () => {
      const app = await startApp();
      const navigation = app.harness.navigateByUrl('/orgs/o1/audit-log');
      await app.answerDirectory(role);
      await navigation;
      await app.settle();

      expect(heading(app.root)).toBe("You don't have access to the audit log.");
      app.http.expectNone((r) => r.url.includes('audit-log'));
      app.http.expectNone((r) => r.url.includes('/members'));
    });
  }

  it('shows a skeleton, then an error with a way to try again', async () => {
    const app = await startApp();
    const navigation = app.harness.navigateByUrl('/orgs/o1/audit-log');
    await app.answerDirectory('OWNER');
    await navigation;
    await app.settle();
    expect(app.root.querySelector('[aria-busy="true"] .skeleton')).not.toBeNull();

    await app.answer(MEMBERS_URL, page(PEOPLE));
    await app.answer(isAudit, { code: 'internal-error', requestId: 'req-1', status: 500 }, { status: 500 });
    await app.settle();
    expect(app.root.querySelector('[role="alert"]')).not.toBeNull();

    (button(app.root, 'Try again') as HTMLButtonElement).click();
    await app.answer(isAudit, cursorPage([auditEntry()]));
    await app.settle();
    expect(app.root.querySelector('[role="alert"]')).toBeNull();
    expect(rows(app)).toHaveLength(1);
  });

  describe('what is typed in a date field', () => {
    const change = (input: HTMLInputElement, value: string, badInput = false) => {
      input.value = value;
      Object.defineProperty(input, 'validity', { value: { badInput }, configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };

    it('does not empty the field, change the address or ask while the year is still being typed', async () => {
      const app = await open('OWNER', [auditEntry()], '?from=2026-12-01');
      const from = app.root.querySelector('#audit-from') as HTMLInputElement;
      expect(from.value).toBe('2026-12-01');

      for (const typing of ['0002-12-01', '0020-12-01', '0202-12-01']) {
        change(from, typing);
        await app.settle();
        expect(from.value).toBe(typing);
        expect(url()).toBe('/orgs/o1/audit-log?from=2026-12-01');
      }
      // An incomplete date reads as empty, with badInput set: that is not «clear the filter» either.
      change(from, '', true);
      await app.settle();
      expect(url()).toBe('/orgs/o1/audit-log?from=2026-12-01');
      app.http.expectNone(isAudit);

      change(from, '2025-12-01');
      (await app.next(withParams({ from: new Date(2025, 11, 1).toISOString() }))).flush(cursorPage([]));
      await app.settle();
      expect(url()).toBe('/orgs/o1/audit-log?from=2025-12-01');
    });

    it('clears the filter when the field is emptied on purpose', async () => {
      const app = await open('OWNER', [auditEntry()], '?from=2026-12-01');

      change(app.root.querySelector('#audit-from') as HTMLInputElement, '', false);
      (await app.next((r) => isAudit(r) && r.params.keys().join() === 'limit')).flush(cursorPage([auditEntry()]));
      await app.settle();

      expect(url()).toBe('/orgs/o1/audit-log');
    });

    it('sends no `to` for the last day the API accepts', async () => {
      const app = await open('OWNER');

      change(app.root.querySelector('#audit-to') as HTMLInputElement, '9999-12-31');
      const request = await app.next((r) => isAudit(r) && r.params.get('from') === null);
      expect(request.request.params.has('to')).toBe(false);
      request.flush(cursorPage([]));
    });
  });

  it('shows the error of the members and the entries, with no skeleton under it', async () => {
    const app = await startApp();
    const navigation = app.harness.navigateByUrl('/orgs/o1/audit-log');
    await app.answerDirectory('OWNER');
    await navigation;
    await app.answer(MEMBERS_URL, { code: 'internal-error', requestId: 'r2', status: 500 }, { status: 500 });
    await app.answer(isAudit, cursorPage([auditEntry()]));
    await app.settle();

    expect(app.root.querySelector('[role="alert"]')).not.toBeNull();
    expect(button(app.root, 'Try again')).not.toBeNull();
    expect(app.root.querySelector('[aria-busy="true"]')).toBeNull();
    expect(text(app.root.querySelector('main'))).not.toContain('Loading');
  });
});

import { HttpRequest } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { ToastService } from '../../core/toast/toast.service';
import { AppHarness, Role, startApp } from '../../testing/app-harness';
import { button, byName, heading, link, text } from '../../testing/dom';
import { delivery, emailChannel, webhookChannel } from '../../testing/fixtures';

const channelUrl = (id: string) => `/api/v1/notification-channels/${id}`;
const deliveriesUrl = (id: string, pageNumber = 0) =>
  `${channelUrl(id)}/deliveries?page=${pageNumber}&size=25`;
const POST = (id: string, action: string) => (request: HttpRequest<unknown>) =>
  request.method === 'POST' && request.url === `${channelUrl(id)}/${action}`;
const PATCH = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'PATCH' && request.url === channelUrl(id);

const deliveryPage = (items: unknown[], total = items.length) => ({
  items,
  page: { number: 0, size: 25, totalElements: total, totalPages: Math.ceil(total / 25) },
});

type Setup = { body?: object; id?: string; deliveries?: object };

async function openDetail(role: Role, setup: Setup = {}): Promise<AppHarness> {
  const id = setup.id ?? 'c1';
  const app = await startApp();
  const navigation = app.harness.navigateByUrl(`/orgs/o1/channels/${id}`);
  await app.answerDirectory(role);
  await navigation;
  await app.answer(channelUrl(id), setup.body ?? emailChannel(), { headers: { ETag: '"2"' } });
  await app.answer(deliveriesUrl(id), setup.deliveries ?? deliveryPage([delivery()]));
  await app.settle();
  return app;
}

const section = (app: AppHarness, name: string): HTMLElement => {
  const found = Array.from(app.root.querySelectorAll('section')).find(
    (candidate) => text(candidate.querySelector('h2')) === name,
  );
  if (!found) throw new Error(`no section ${name}`);
  return found as HTMLElement;
};

const toasts = () => TestBed.inject(ToastService).toasts().map((toast) => toast.message);

describe('ChannelDetailPage (email)', () => {
  it('shows the header, the configuration, the recipients and the deliveries', async () => {
    const app = await openDetail('OWNER');

    expect(heading(app.root)).toBe('On call');
    expect(text(app.root.querySelector('.meta'))).toBe('Enabled');
    const crumbs = app.root.querySelector('nav[aria-label="Breadcrumb"]') as HTMLElement;
    expect(link(crumbs, 'Notification channels')?.getAttribute('href')).toBe('/orgs/o1/channels');
    expect(Array.from(app.root.querySelectorAll('main h2')).map((h) => text(h))).toEqual([
      'Configuration',
      'Recipients',
      'Deliveries',
    ]);
    expect(text(section(app, 'Configuration'))).toContain('TypeEmail');
    expect(text(section(app, 'Configuration'))).toContain('ProjectAll projects');

    const table = app.root.querySelector('table[aria-label="Recipients"]') as HTMLElement;
    expect(Array.from(table.querySelectorAll('thead th')).map((th) => text(th))).toEqual(['Address', 'Status']);
    expect(Array.from(table.querySelectorAll('tbody tr')).map((row) => text(row))).toEqual([
      'a***@example.comConfirmed',
      'b***@example.comPending',
      'c***@example.comUnsubscribed',
    ]);
    expect(text(section(app, 'Recipients'))).toContain('only go to the addresses that are confirmed');
    // Each state has its shape and color: up circle, pending dashes, paused bars.
    expect(
      Array.from(table.querySelectorAll('tbody .state')).map(
        (state) => ['st-up', 'st-pending', 'st-paused'].find((name) => state.classList.contains(name)),
      ),
    ).toEqual(['st-up', 'st-pending', 'st-paused']);
    expect(table.querySelectorAll('tbody .state svg')).toHaveLength(3);
    const tab = link(app.root.querySelector('nav[aria-label="Main"]') as HTMLElement, 'Notification channels');
    expect(tab?.getAttribute('aria-current')).toBe('page');
  });

  it('gives an owner Send test, Disable, Edit, Delete and Resend confirmations', async () => {
    const app = await openDetail('ADMIN');
    const actions = app.root.querySelector('.page-actions') as HTMLElement;

    expect(button(actions, 'Send test')).not.toBeNull();
    expect(button(actions, 'Disable')).not.toBeNull();
    expect(link(actions, 'Edit')?.getAttribute('href')).toBe('/orgs/o1/channels/c1/edit');
    expect(button(actions, 'Delete')).not.toBeNull();
    expect(button(app.root, 'Resend confirmations')).not.toBeNull();
  });

  it('shows a member the data and none of the write actions', async () => {
    const app = await openDetail('MEMBER');

    expect(app.root.querySelector('table[aria-label="Recipients"]')).not.toBeNull();
    expect(app.root.querySelector('table[aria-label="Deliveries"]')).not.toBeNull();
    expect(app.root.querySelector('.page-actions')).toBeNull();
    for (const name of ['Send test', 'Disable', 'Delete', 'Resend confirmations']) {
      expect(button(app.root, name)).toBeNull();
    }
    expect(link(app.root, 'Edit')).toBeNull();
  });

  it('tells a viewer there is no access and never calls the channels API', async () => {
    const app = await startApp();
    const navigation = app.harness.navigateByUrl('/orgs/o1/channels/c1');
    await app.answerDirectory('VIEWER');
    await navigation;
    await app.settle();

    expect(text(app.root.querySelector('main'))).toContain("You don't have access to notification channels.");
    app.http.expectNone((request) => request.url.includes('notification-channels'));
  });

  it('leaves Resend confirmations out when no address is pending', async () => {
    const app = await openDetail('OWNER', {
      body: emailChannel({ email: { recipients: [{ address: 'a***@example.com', confirmed: true }] } }),
    });

    expect(button(app.root, 'Resend confirmations')).toBeNull();
  });

  it('resends the confirmations and says so', async () => {
    const app = await openDetail('OWNER');

    (button(app.root, 'Resend confirmations') as HTMLButtonElement).click();
    await app.answer(POST('c1', 'recipients/resend'), null, { status: 202 });
    await app.answer(channelUrl('c1'), emailChannel(), { headers: { ETag: '"2"' } });
    await app.settle();

    expect(toasts()).toEqual(['Confirmations requested']);
  });

  it('tells when to try again after a 429 from the resend, from Retry-After', async () => {
    const app = await openDetail('OWNER');

    (button(app.root, 'Resend confirmations') as HTMLButtonElement).click();
    await app.answer(
      POST('c1', 'recipients/resend'),
      { code: 'rate-limited', status: 429 },
      { status: 429, headers: { 'Retry-After': '42' } },
    );
    await app.settle();

    expect(text(app.root.querySelector('[role="alert"]'))).toContain('Try again in 42 s.');
    expect(toasts()).toEqual([]);
  });

  it('sends a test, says so and reloads the deliveries', async () => {
    const app = await openDetail('OWNER');

    (button(app.root, 'Send test') as HTMLButtonElement).click();
    await app.answer(POST('c1', 'test'), delivery({ eventType: 'TEST', status: 'PENDING' }), { status: 202 });
    await app.answer(
      deliveriesUrl('c1'),
      deliveryPage([delivery({ id: 'd2', eventType: 'TEST', status: 'PENDING', sentAt: null }), delivery()]),
    );
    await app.settle();

    expect(toasts()).toEqual(['Test notification queued']);
    expect(app.root.querySelectorAll('table[aria-label="Deliveries"] tbody tr')).toHaveLength(2);
  });

  it('queues one test, not two, when Send test is clicked twice at once', async () => {
    const app = await openDetail('OWNER');
    const send = button(app.root, 'Send test') as HTMLButtonElement;

    send.click();
    send.click();
    const request = await app.next(POST('c1', 'test')); // expectOne: a second POST would fail here

    request.flush(delivery({ eventType: 'TEST', status: 'PENDING' }), { status: 202, statusText: 'Accepted' });
    await app.answer(deliveriesUrl('c1'), deliveryPage([delivery()]));
    await app.settle();
    expect(toasts()).toEqual(['Test notification queued']);
  });

  it('sends one PATCH, with the ETag it has, when Disable is clicked twice at once', async () => {
    const app = await openDetail('OWNER');
    const disable = button(app.root, 'Disable') as HTMLButtonElement;

    disable.click();
    disable.click();
    const request = await app.next(PATCH('c1'));

    request.flush(emailChannel({ enabled: false }), { headers: { ETag: '"3"' } });
    await app.settle();
    expect(app.root.querySelector('[role="alert"]')).toBeNull();
    expect(toasts()).toEqual(['Channel disabled']);
  });

  it('tells when to try again after a 429 from the test', async () => {
    const app = await openDetail('OWNER');

    (button(app.root, 'Send test') as HTMLButtonElement).click();
    await app.answer(
      POST('c1', 'test'),
      { code: 'rate-limited', status: 429 },
      { status: 429, headers: { 'Retry-After': '30' } },
    );
    await app.settle();

    expect(text(app.root.querySelector('[role="alert"]'))).toContain('Try again in 30 s.');
  });

  it('disables with If-Match and offers Enable, then enables again', async () => {
    const app = await openDetail('OWNER');

    (button(app.root, 'Disable') as HTMLButtonElement).click();
    const request = await app.next(PATCH('c1'));
    expect(request.request.body).toEqual({ enabled: false });
    expect(request.request.headers.get('If-Match')).toBe('"2"');
    request.flush(emailChannel({ enabled: false }), { headers: { ETag: '"3"' } });
    await app.settle();

    expect(text(app.root.querySelector('.meta'))).toBe('Disabled');
    expect(button(app.root, 'Disable')).toBeNull();
    expect(toasts()).toEqual(['Channel disabled']);

    (button(app.root, 'Enable') as HTMLButtonElement).click();
    const second = await app.next(PATCH('c1'));
    expect(second.request.body).toEqual({ enabled: true });
    expect(second.request.headers.get('If-Match')).toBe('"3"');
    second.flush(emailChannel(), { headers: { ETag: '"4"' } });
    await app.settle();
    expect(toasts()).toEqual(['Channel disabled', 'Channel enabled']);
  });

  it('asks before deleting, and goes back to the list with a toast', async () => {
    const app = await openDetail('OWNER');

    (button(app.root, 'Delete') as HTMLButtonElement).click();
    await app.settle();
    const dialog = app.root.querySelector('dialog') as HTMLDialogElement;
    expect(text(dialog.querySelector('h2'))).toBe('Delete channel?');
    expect(button(dialog, 'Cancel')).not.toBeNull();

    (button(dialog, 'Delete channel') as HTMLButtonElement).click();
    const request = await app.next((r) => r.method === 'DELETE' && r.url === channelUrl('c1'));
    request.flush(null, { status: 204, statusText: 'No Content' });
    await app.settle();

    expect(TestBed.inject(Router).url).toBe('/orgs/o1/channels');
    expect(toasts()).toEqual(['Channel deleted']);
  });

  it('says «Channel not found» for a channel of another organization', async () => {
    const app = await openDetail('OWNER', { body: emailChannel({ organizationId: 'other' }) });

    expect(heading(app.root)).toBe('Channel not found');
  });
});

describe('ChannelDetailPage (webhook)', () => {
  const SECRET = 'whsec_' + '1'.repeat(43);

  it('shows the URL, the signing secret section and no recipients', async () => {
    const app = await openDetail('OWNER', { id: 'c2', body: webhookChannel() });

    expect(Array.from(app.root.querySelectorAll('main h2')).map((h) => text(h))).toEqual([
      'Configuration',
      'Signing secret',
      'Deliveries',
    ]);
    expect(text(section(app, 'Configuration'))).toContain('TypeWebhook');
    expect(text(section(app, 'Configuration'))).toContain('ProjectDonations platform');
    expect(text(section(app, 'Configuration'))).toContain('URLhttps://hooks.example.com/…');
    expect(text(section(app, 'Signing secret'))).toContain('shown once');
    expect(app.root.querySelector('table[aria-label="Recipients"]')).toBeNull();
    expect(button(app.root, 'Resend confirmations')).toBeNull();
    expect(app.root.querySelector('input#signing-secret')).toBeNull();
  });

  it('keeps Rotate secret from a member', async () => {
    const app = await openDetail('MEMBER', { id: 'c2', body: webhookChannel() });

    expect(button(app.root, 'Rotate secret')).toBeNull();
  });

  it('asks before rotating, then shows the new secret in the section, with nothing stored', async () => {
    const app = await openDetail('OWNER', { id: 'c2', body: webhookChannel() });

    (button(section(app, 'Signing secret'), 'Rotate secret') as HTMLButtonElement).click();
    await app.settle();
    const dialog = app.root.querySelector('dialog') as HTMLDialogElement;
    expect(text(dialog.querySelector('h2'))).toBe('Rotate signing secret?');
    expect(text(dialog)).toContain('stops working at once');
    expect(button(dialog, 'Cancel')).not.toBeNull();

    (button(dialog, 'Rotate secret') as HTMLButtonElement).click();
    await app.answer(
      POST('c2', 'rotate-secret'),
      webhookChannel({ webhook: { url: 'https://hooks.example.com/…', signingSecret: SECRET } }),
      { headers: { ETag: '"1"' } },
    );
    await app.settle();

    const panel = section(app, 'Signing secret');
    const box = panel.querySelector('input#signing-secret') as HTMLInputElement;
    expect(box.value).toBe(SECRET);
    expect(box.readOnly).toBe(true);
    expect(button(panel, 'Copy secret')).not.toBeNull();
    expect(text(panel)).toContain("It won't be shown again.");
    expect(app.root.querySelector('dialog')).toBeNull();
    expect(toasts()).toEqual(['Signing secret rotated']);
    expect(JSON.stringify(history.state ?? null)).not.toContain(SECRET);
    expect(location.href).not.toContain(SECRET);
    expect(JSON.stringify({ ...localStorage })).not.toContain(SECRET);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(SECRET);
  });

  it('rotates once when Rotate secret is confirmed twice at once', async () => {
    const app = await openDetail('OWNER', { id: 'c2', body: webhookChannel() });
    (button(section(app, 'Signing secret'), 'Rotate secret') as HTMLButtonElement).click();
    await app.settle();
    const confirm = button(app.root.querySelector('dialog') as HTMLElement, 'Rotate secret') as HTMLButtonElement;

    confirm.click();
    confirm.click();
    const request = await app.next(POST('c2', 'rotate-secret'));

    request.flush(
      webhookChannel({ webhook: { url: 'https://hooks.example.com/…', signingSecret: 'whsec_' + '2'.repeat(43) } }),
      { headers: { ETag: '"1"' } },
    );
    await app.settle();
    expect(toasts()).toEqual(['Signing secret rotated']);
  });

  it('keeps the old secret when the dialog is cancelled', async () => {
    const app = await openDetail('OWNER', { id: 'c2', body: webhookChannel() });
    (button(section(app, 'Signing secret'), 'Rotate secret') as HTMLButtonElement).click();
    await app.settle();

    (button(app.root.querySelector('dialog') as HTMLElement, 'Cancel') as HTMLButtonElement).click();
    await app.settle();

    expect(app.root.querySelector('dialog')).toBeNull();
    app.http.expectNone(POST('c2', 'rotate-secret'));
  });
});

describe('the deliveries of a channel', () => {
  it('shows their columns, event, status, attempts and last error as text', async () => {
    const app = await openDetail('OWNER', {
      deliveries: deliveryPage([
        delivery({ id: 'd1', eventType: 'INCIDENT_OPENED', status: 'SENT' }),
        delivery({
          id: 'd2',
          eventType: 'INCIDENT_RESOLVED',
          status: 'FAILED',
          attempts: 5,
          lastError: '<b>SMTP server unreachable</b>',
          sentAt: null,
        }),
        delivery({ id: 'd3', eventType: 'TEST', status: 'PENDING', attempts: 0, sentAt: null }),
      ]),
    });

    const table = app.root.querySelector('table[aria-label="Deliveries"]') as HTMLElement;
    expect(Array.from(table.querySelectorAll('thead th')).map((th) => text(th))).toEqual([
      'Created',
      'Event',
      'Status',
      'Attempts',
      'Last error',
      'Sent',
    ]);
    const rows = Array.from(table.querySelectorAll('tbody tr')).map((row) =>
      Array.from(row.querySelectorAll('td')).map((cell) => text(cell)),
    );
    expect(rows.map((row) => [row[1], row[2]])).toEqual([
      ['Incident opened', 'Sent'],
      ['Incident resolved', 'Failed'],
      ['Test', 'Pending'],
    ]);
    expect(rows[1]?.[3]).toBe('5');
    expect(rows[1]?.[4]).toBe('<b>SMTP server unreachable</b>');
    expect(table.querySelector('b')).toBeNull();
  });

  it('says there are no deliveries yet', async () => {
    const app = await openDetail('OWNER', { deliveries: deliveryPage([]) });

    expect(text(section(app, 'Deliveries'))).toContain('No deliveries yet.');
    expect(app.root.querySelector('table[aria-label="Deliveries"]')).toBeNull();
  });

  it('shows 25 at a time with «Show 25 more»', async () => {
    const many = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => delivery({ id: `d${from + i}` }));
    const app = await openDetail('OWNER', { deliveries: deliveryPage(many(0, 25), 30) });
    const rows = () => app.root.querySelectorAll('table[aria-label="Deliveries"] tbody tr').length;

    expect(rows()).toBe(25);
    (button(app.root, 'Show 25 more') as HTMLButtonElement).click();
    await app.answer(deliveriesUrl('c1'), deliveryPage(many(0, 25), 30));
    await app.answer(deliveriesUrl('c1', 1), deliveryPage(many(25, 5), 30));
    await app.settle();

    expect(rows()).toBe(30);
    expect(byName(app.root, 'button', /^Show/)).toBeNull();
  });

  it('shows the alert and keeps the rows when «Show 25 more» fails', async () => {
    const many = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => delivery({ id: `d${from + i}` }));
    const app = await openDetail('OWNER', { deliveries: deliveryPage(many(0, 25), 30) });
    const rows = () => app.root.querySelectorAll('table[aria-label="Deliveries"] tbody tr').length;

    (button(app.root, 'Show 25 more') as HTMLButtonElement).click();
    await app.answer(deliveriesUrl('c1'), deliveryPage(many(0, 25), 30));
    await app.answer(deliveriesUrl('c1', 1), { code: 'internal-error', requestId: 'req-6' }, { status: 500 });
    await app.settle();

    expect(rows()).toBe(25);
    expect(text(section(app, 'Deliveries')).includes('Show 25 more')).toBe(true);
    expect(section(app, 'Deliveries').querySelector('[role="alert"]')).not.toBeNull();

    (button(app.root, 'Show 25 more') as HTMLButtonElement).click();
    await app.answer(deliveriesUrl('c1'), deliveryPage(many(0, 25), 30));
    await app.answer(deliveriesUrl('c1', 1), deliveryPage(many(25, 5), 30));
    await app.settle();
    expect(rows()).toBe(30);
  });

  /** Moves the clock `seconds` forward and lets the tab «come back»: what the timers would do. */
  async function later(app: AppHarness, seconds: number): Promise<void> {
    const real = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(real + seconds * 1000);
    document.dispatchEvent(new Event('visibilitychange'));
    await app.settle();
  }

  const isDeliveries = (request: HttpRequest<unknown>) => request.url === channelUrl('c1') + '/deliveries';

  it('reloads every 5 s while one delivery is pending', async () => {
    const app = await openDetail('OWNER', {
      deliveries: deliveryPage([delivery({ status: 'PENDING', sentAt: null })]),
    });

    await later(app, 6);
    const reload = app.http.expectOne(isDeliveries);
    reload.flush(deliveryPage([delivery({ status: 'SENT' })]));
    app.http.match((request) => request.url === channelUrl('c1')).forEach((r) => r.flush(emailChannel()));
    await app.settle();

    vi.restoreAllMocks();
    expect(text(app.root.querySelector('table[aria-label="Deliveries"] tbody tr'))).toContain('Sent');
  });

  it('reloads every 30 s, and not at 6 s, when none is pending', async () => {
    const app = await openDetail('OWNER');

    await later(app, 6);
    app.http.expectNone(isDeliveries);

    vi.restoreAllMocks();
    await later(app, 31);
    const reload = app.http.expectOne(isDeliveries);
    reload.flush(deliveryPage([delivery()]));
    app.http.match((request) => request.url === channelUrl('c1')).forEach((r) => r.flush(emailChannel()));
    await app.settle();
    vi.restoreAllMocks();
  });
});

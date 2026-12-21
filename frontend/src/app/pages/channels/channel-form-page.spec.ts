import { HttpRequest } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { ToastService } from '../../core/toast/toast.service';
import { AppHarness, Role, startApp } from '../../testing/app-harness';
import { button, field, heading, link, text, type } from '../../testing/dom';
import { emailChannel, webhookChannel } from '../../testing/fixtures';

const POST = (request: HttpRequest<unknown>) =>
  request.method === 'POST' && request.url === '/api/v1/organizations/o1/notification-channels';
const PATCH = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'PATCH' && request.url === `/api/v1/notification-channels/${id}`;
const created = { status: 201, statusText: 'Created', headers: { ETag: '"0"' } };

async function openNew(role: Role = 'ADMIN'): Promise<AppHarness> {
  const app = await startApp();
  const navigation = app.harness.navigateByUrl('/orgs/o1/channels/new');
  await app.answerDirectory(role);
  await navigation;
  await app.settle();
  return app;
}

async function openEdit(body: object, id = 'c1', role: Role = 'ADMIN'): Promise<AppHarness> {
  const app = await startApp();
  const navigation = app.harness.navigateByUrl(`/orgs/o1/channels/${id}/edit`);
  await app.answerDirectory(role);
  await navigation;
  await app.answer(`/api/v1/notification-channels/${id}`, body, { headers: { ETag: '"2"' } });
  await app.settle();
  return app;
}

const radio = (app: AppHarness, value: string) =>
  app.root.querySelector(`input[type="radio"][value="${value}"]`) as HTMLInputElement;

const messageOf = (app: AppHarness, input: HTMLInputElement | null) => {
  const ids = (input?.getAttribute('aria-describedby') ?? '').split(' ');
  const error = ids.find((id) => id.endsWith('-error'));
  return error ? text(app.root.querySelector(`#${CSS.escape(error)}`)) : '';
};

describe('ChannelFormPage (new)', () => {
  it('starts as an email channel with one recipient row and the labels of the contract', async () => {
    const app = await openNew();

    expect(heading(app.root)).toBe('New channel');
    expect(field(app.root, 'Name')?.value).toBe('');
    expect(radio(app, 'EMAIL').checked).toBe(true);
    expect(radio(app, 'WEBHOOK').checked).toBe(false);
    expect(Array.from(app.root.querySelectorAll('input[type="radio"]')).map((r) => text(r.closest('label')))).toEqual([
      'Email',
      'Webhook',
    ]);
    const select = app.root.querySelector('select') as HTMLSelectElement;
    expect(text(app.root.querySelector(`label[for="${select.id}"]`))).toBe('Project');
    expect(Array.from(select.options).map((option) => text(option))).toEqual([
      'All projects',
      'Donations platform',
    ]);
    expect(text(app.root.querySelector('fieldset.headers legend'))).toContain('Recipients');
    expect(field(app.root, 'Recipient 1')).not.toBeNull();
    expect(button(app.root, 'Remove recipient 1')).not.toBeNull();
    expect(button(app.root, 'Add recipient')).not.toBeNull();
    expect(field(app.root, 'URL')).toBeNull();
    expect(link(app.root, 'Cancel')?.getAttribute('href')).toBe('/orgs/o1/channels');
    expect(button(app.root, 'Create channel')).not.toBeNull();
  });

  it('says what the channel receives according to the project chosen', async () => {
    const app = await openNew();
    const hint = () => text(app.root.querySelector('#channel-project')?.parentElement?.querySelector('.field-help'));
    const select = app.root.querySelector('select') as HTMLSelectElement;

    expect(hint()).toBe('The channel receives the incidents of every project.');
    select.value = 'p1';
    select.dispatchEvent(new Event('change'));
    await app.settle();
    expect(hint()).toBe('The channel receives the incidents of this project only.');
    select.value = '';
    select.dispatchEvent(new Event('change'));
    await app.settle();
    expect(hint()).toBe('The channel receives the incidents of every project.');
  });

  it('takes from 1 to 10 recipient rows', async () => {
    const app = await openNew();
    const rows = () => app.root.querySelectorAll('.recipient-row').length;

    expect((button(app.root, 'Remove recipient 1') as HTMLButtonElement).disabled).toBe(true);
    for (let i = 0; i < 9; i++) {
      (button(app.root, 'Add recipient') as HTMLButtonElement).click();
      await app.settle();
    }
    expect(rows()).toBe(10);
    expect(field(app.root, 'Recipient 10')).not.toBeNull();
    expect((button(app.root, 'Add recipient') as HTMLButtonElement).disabled).toBe(true);

    (button(app.root, 'Remove recipient 3') as HTMLButtonElement).click();
    await app.settle();
    expect(rows()).toBe(9);
    expect(field(app.root, 'Recipient 10')).toBeNull();
    expect((button(app.root, 'Add recipient') as HTMLButtonElement).disabled).toBe(false);
  });

  it('creates an email channel, sends the trimmed addresses and opens the detail with a toast', async () => {
    const app = await openNew();
    type(field(app.root, 'Name'), ' On call ');
    type(field(app.root, 'Recipient 1'), ' ana@example.com ');
    (button(app.root, 'Add recipient') as HTMLButtonElement).click();
    await app.settle();
    type(field(app.root, 'Recipient 2'), 'luis@example.com');

    (button(app.root, 'Create channel') as HTMLButtonElement).click();
    await app.settle();
    const request = await app.next(POST);

    expect(request.request.body).toEqual({
      name: 'On call',
      type: 'EMAIL',
      email: { recipients: ['ana@example.com', 'luis@example.com'] },
    });
    request.flush(emailChannel({ id: 'c9' }), created);
    await app.settle();

    expect(TestBed.inject(Router).url).toBe('/orgs/o1/channels/c9');
    expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual([
      'Channel created',
    ]);
  });

  it('ignores a second click on Create channel while the first is on its way', async () => {
    const app = await openNew();
    type(field(app.root, 'Name'), 'On call');
    type(field(app.root, 'Recipient 1'), 'ana@example.com');
    const submit = button(app.root, 'Create channel') as HTMLButtonElement;

    submit.click();
    submit.click();
    const request = await app.next(POST); // expectOne: a second POST would fail here

    request.flush(emailChannel({ id: 'c9' }), created);
    await app.settle();
    expect(TestBed.inject(ToastService).toasts()).toHaveLength(1);
    expect(app.root.querySelector('[role="alert"]')).toBeNull();
  });

  it('marks the empty and the repeated rows before sending anything', async () => {
    const app = await openNew();
    type(field(app.root, 'Name'), 'On call');
    (button(app.root, 'Add recipient') as HTMLButtonElement).click();
    await app.settle();
    type(field(app.root, 'Recipient 1'), 'ana@example.com');
    type(field(app.root, 'Recipient 2'), 'ANA@example.com');

    (button(app.root, 'Create channel') as HTMLButtonElement).click();
    await app.settle();

    const second = field(app.root, 'Recipient 2');
    expect(second?.getAttribute('aria-invalid')).toBe('true');
    expect(messageOf(app, second)).toBe('This address is already in the list.');
    app.http.expectNone(POST);
  });

  it('shows the URL with its hint when Webhook is chosen, and refuses a non-https address', async () => {
    const app = await openNew();
    radio(app, 'WEBHOOK').click();
    await app.settle();

    expect(field(app.root, 'Recipient 1')).toBeNull();
    const url = field(app.root, 'URL') as HTMLInputElement;
    expect(text(app.root.querySelector(`#${CSS.escape(url.id)}-hint`))).toBe('Must start with https://.');
    type(field(app.root, 'Name'), 'Slack');
    type(url, 'http://hooks.example.com/x');
    (button(app.root, 'Create channel') as HTMLButtonElement).click();
    await app.settle();

    expect(url.getAttribute('aria-invalid')).toBe('true');
    expect(messageOf(app, url)).toBe('Use an address that starts with https://.');
    app.http.expectNone(POST);
  });

  it('shows the signing secret once, in the page, with no navigation and nothing stored', async () => {
    const app = await openNew();
    radio(app, 'WEBHOOK').click();
    await app.settle();
    type(field(app.root, 'Name'), 'Slack bridge');
    type(field(app.root, 'URL'), 'https://hooks.example.com/opswatch');

    (button(app.root, 'Create channel') as HTMLButtonElement).click();
    await app.settle();
    const request = await app.next(POST);
    expect(request.request.body).toEqual({
      name: 'Slack bridge',
      type: 'WEBHOOK',
      webhook: { url: 'https://hooks.example.com/opswatch' },
    });
    const secret = 'whsec_' + '0'.repeat(43);
    request.flush(
      webhookChannel({ id: 'c7', webhook: { url: 'https://hooks.example.com/…', signingSecret: secret } }),
      created,
    );
    await app.settle();

    expect(text(app.root.querySelector('h2'))).toBe('Save the signing secret');
    const box = field(app.root, 'Signing secret') as HTMLInputElement;
    expect(box.value).toBe(secret);
    expect(box.readOnly).toBe(true);
    expect(button(app.root, 'Copy secret')).not.toBeNull();
    expect(text(app.root)).toContain("It won't be shown again.");
    expect(link(app.root, 'Continue to channel')?.getAttribute('href')).toBe('/orgs/o1/channels/c7');
    expect(app.root.querySelector('form')).toBeNull();
    expect(TestBed.inject(Router).url).toBe('/orgs/o1/channels/new');
    expect(JSON.stringify(history.state ?? null)).not.toContain(secret);
    expect(location.href).not.toContain(secret);
    expect(JSON.stringify({ ...localStorage })).not.toContain(secret);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(secret);
    expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual([
      'Channel created',
    ]);
  });

  it('marks the URL with the detail of a 422 target-not-allowed', async () => {
    const app = await openNew();
    radio(app, 'WEBHOOK').click();
    await app.settle();
    type(field(app.root, 'Name'), 'Internal');
    type(field(app.root, 'URL'), 'https://intranet.example.com/hook');

    (button(app.root, 'Create channel') as HTMLButtonElement).click();
    await app.answer(
      POST,
      {
        code: 'target-not-allowed',
        status: 422,
        detail: 'The address resolves to a private network.',
        requestId: 'req-8',
      },
      { status: 422 },
    );
    await app.settle();

    const url = field(app.root, 'URL');
    expect(url?.getAttribute('aria-invalid')).toBe('true');
    expect(messageOf(app, url)).toBe('The address resolves to a private network.');
    expect(app.root.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('puts a 422 quota-exceeded in the alert, with its code and request ID', async () => {
    const app = await openNew();
    type(field(app.root, 'Name'), 'On call');
    type(field(app.root, 'Recipient 1'), 'ana@example.com');

    (button(app.root, 'Create channel') as HTMLButtonElement).click();
    await app.answer(POST, { code: 'quota-exceeded', status: 422, requestId: 'req-9' }, { status: 422 });
    await app.settle();

    const alert = app.root.querySelector('[role="alert"]') as HTMLElement;
    expect(text(alert)).toContain('quota-exceeded');
    expect(text(alert)).toContain('req-9');
    expect(app.root.querySelector('[aria-invalid="true"]')).toBeNull();
  });

  it('tells a member that channels are changed by an owner or an admin, and a viewer that there is no access', async () => {
    const member = await openNew('MEMBER');
    expect(text(member.root.querySelector('main'))).toContain("You can't change notification channels.");
    expect(member.root.querySelector('form')).toBeNull();

    TestBed.resetTestingModule();
    const viewer = await openNew('VIEWER');
    expect(text(viewer.root.querySelector('main'))).toContain("You don't have access to notification channels.");
    viewer.http.expectNone((request) => request.url.includes('notification-channels'));
  });
});

describe('ChannelFormPage (edit)', () => {
  it('shows the masked recipients with their state, and no Type', async () => {
    const app = await openEdit(emailChannel());

    expect(heading(app.root)).toBe('Edit channel');
    expect(field(app.root, 'Name')?.value).toBe('On call');
    expect(app.root.querySelector('input[type="radio"]')).toBeNull();
    const items = Array.from(app.root.querySelectorAll('.header-list li')).map((li) => text(li));
    expect(items).toEqual([
      'a***@example.comConfirmed',
      'b***@example.comPending',
      'c***@example.comUnsubscribed',
    ]);
    expect(button(app.root, 'Replace recipients')).not.toBeNull();
    expect(field(app.root, 'Recipient 1')).toBeNull();
    expect(button(app.root, 'Save changes')).not.toBeNull();
    expect(link(app.root, 'Cancel')?.getAttribute('href')).toBe('/orgs/o1/channels/c1');
  });

  it('sends only the name, with If-Match, when nothing else changed; then opens the detail', async () => {
    const app = await openEdit(emailChannel());
    type(field(app.root, 'Name'), 'Pager');

    (button(app.root, 'Save changes') as HTMLButtonElement).click();
    await app.settle();
    const request = await app.next(PATCH('c1'));

    expect(request.request.body).toEqual({ name: 'Pager' });
    expect(request.request.headers.get('If-Match')).toBe('"2"');
    request.flush(emailChannel({ name: 'Pager' }), { headers: { ETag: '"3"' } });
    await app.settle();

    expect(TestBed.inject(Router).url).toBe('/orgs/o1/channels/c1');
    expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual(['Channel saved']);
  });

  it('opens the editor with one empty row on «Replace recipients», and goes back on «Keep current recipients»', async () => {
    const app = await openEdit(emailChannel());

    (button(app.root, 'Replace recipients') as HTMLButtonElement).click();
    await app.settle();
    expect(app.root.querySelector('.header-list')).toBeNull();
    expect(field(app.root, 'Recipient 1')?.value).toBe('');
    expect(field(app.root, 'Recipient 2')).toBeNull();

    (button(app.root, 'Keep current recipients') as HTMLButtonElement).click();
    await app.settle();
    expect(field(app.root, 'Recipient 1')).toBeNull();
    expect(button(app.root, 'Replace recipients')).not.toBeNull();
  });

  it('sends the recipients only after they are replaced, and not the name that did not change', async () => {
    const app = await openEdit(emailChannel());
    (button(app.root, 'Replace recipients') as HTMLButtonElement).click();
    await app.settle();
    type(field(app.root, 'Recipient 1'), 'new@example.com');

    (button(app.root, 'Save changes') as HTMLButtonElement).click();
    await app.settle();
    const request = await app.next(PATCH('c1'));

    expect(request.request.body).toEqual({ email: { recipients: ['new@example.com'] } });
    request.flush(emailChannel());
  });

  it('does not send the empty replacement of the recipients: it marks the row', async () => {
    const app = await openEdit(emailChannel());
    (button(app.root, 'Replace recipients') as HTMLButtonElement).click();
    await app.settle();

    (button(app.root, 'Save changes') as HTMLButtonElement).click();
    await app.settle();

    expect(field(app.root, 'Recipient 1')?.getAttribute('aria-invalid')).toBe('true');
    app.http.expectNone(PATCH('c1'));
  });

  it('goes back to the detail without a request when nothing changed', async () => {
    const app = await openEdit(emailChannel());

    (button(app.root, 'Save changes') as HTMLButtonElement).click();
    await app.settle();

    app.http.expectNone(PATCH('c1'));
    expect(TestBed.inject(Router).url).toBe('/orgs/o1/channels/c1');
  });

  it('shows the origin of a webhook and replaces only the URL, which keeps the secret', async () => {
    const app = await openEdit(webhookChannel(), 'c2');

    expect(text(app.root.querySelector('.static-value'))).toBe('https://hooks.example.com/…');
    expect(field(app.root, 'URL')).toBeNull();
    (button(app.root, 'Replace URL') as HTMLButtonElement).click();
    await app.settle();
    expect(field(app.root, 'URL')?.value).toBe('');
    expect(button(app.root, 'Keep current URL')).not.toBeNull();
    type(field(app.root, 'URL'), 'https://hooks.example.com/other');

    (button(app.root, 'Save changes') as HTMLButtonElement).click();
    await app.settle();
    const request = await app.next(PATCH('c2'));

    expect(request.request.body).toEqual({ webhook: { url: 'https://hooks.example.com/other' } });
    request.flush(webhookChannel());
  });

  it('sends a project changed to «All projects» as null', async () => {
    const app = await openEdit(webhookChannel(), 'c2');
    const select = app.root.querySelector('select') as HTMLSelectElement;
    expect(select.value).toBe('p1');
    select.value = '';
    select.dispatchEvent(new Event('change'));

    (button(app.root, 'Save changes') as HTMLButtonElement).click();
    await app.settle();
    const request = await app.next(PATCH('c2'));

    expect(request.request.body).toEqual({ projectId: null });
    request.flush(webhookChannel({ projectId: null }));
  });

  it('offers to reload when the write is stale (412)', async () => {
    const app = await openEdit(emailChannel());
    type(field(app.root, 'Name'), 'Pager');

    (button(app.root, 'Save changes') as HTMLButtonElement).click();
    await app.answer(PATCH('c1'), { code: 'precondition-failed', status: 412, requestId: 'req-2' }, { status: 412 });
    await app.settle();

    expect(app.root.querySelector('[role="alert"]')).not.toBeNull();
    (button(app.root, 'Reload') as HTMLButtonElement).click();
    await app.answer('/api/v1/notification-channels/c1', emailChannel({ name: 'Other' }), {
      headers: { ETag: '"4"' },
    });
    await app.settle();
    expect(field(app.root, 'Name')?.value).toBe('Other');
  });

  it('does not even read the channel for a member, who only gets the «can\'t change» page', async () => {
    const app = await startApp();
    const navigation = app.harness.navigateByUrl('/orgs/o1/channels/c1/edit');
    await app.answerDirectory('MEMBER');
    await navigation;
    await app.settle();

    expect(text(app.root.querySelector('main'))).toContain("You can't change notification channels.");
    app.http.expectNone((request) => request.url.includes('notification-channels'));
  });

  it('ignores a second click on Save changes while the first is on its way', async () => {
    const app = await openEdit(emailChannel());
    type(field(app.root, 'Name'), 'Pager');
    const submit = button(app.root, 'Save changes') as HTMLButtonElement;

    submit.click();
    submit.click();
    const request = await app.next(PATCH('c1'));

    request.flush(emailChannel({ name: 'Pager' }), { headers: { ETag: '"3"' } });
    await app.settle();
    expect(TestBed.inject(ToastService).toasts()).toHaveLength(1);
  });

  it('says «Channel not found» for a channel of another organization', async () => {
    const app = await openEdit(emailChannel({ organizationId: 'other' }));

    expect(heading(app.root)).toBe('Channel not found');
  });
});

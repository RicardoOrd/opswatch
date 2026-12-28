import { HttpRequest } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { AppHarness, Role, startApp } from '../../testing/app-harness';
import { button, field, heading, link, text, type } from '../../testing/dom';
import { monitor } from '../../testing/fixtures';
import { ToastService } from '../../core/toast/toast.service';

const POST = (request: HttpRequest<unknown>) =>
  request.method === 'POST' && request.url === '/api/v1/projects/p1/monitors';
const PATCH = (request: HttpRequest<unknown>) =>
  request.method === 'PATCH' && request.url === '/api/v1/monitors/m1';
const GET = '/api/v1/monitors/m1';

async function openNew(role: Role = 'MEMBER'): Promise<AppHarness> {
  const app = await startApp();
  const navigation = app.harness.navigateByUrl('/orgs/o1/projects/p1/monitors/new');
  await app.answerDirectory(role);
  await navigation;
  await app.settle();
  return app;
}

async function openEdit(role: Role = 'MEMBER', body: object = monitor()): Promise<AppHarness> {
  const app = await startApp();
  const navigation = app.harness.navigateByUrl('/orgs/o1/projects/p1/monitors/m1/edit');
  await app.answerDirectory(role);
  await navigation;
  await app.answer(GET, body, { headers: { ETag: '"3"' } });
  await app.settle();
  return app;
}

const submit = async (app: AppHarness, label: string) => {
  (button(app.root, label) as HTMLButtonElement).click();
  await app.settle();
};

/** The error message tied to a field by `aria-describedby` (the hint is tied too, and is not an error). */
const messageOf = (app: AppHarness, input: HTMLInputElement | null) => {
  const ids = (input?.getAttribute('aria-describedby') ?? '').split(' ');
  const error = ids.find((id) => id.endsWith('-error'));
  return error ? text(app.root.querySelector(`#${CSS.escape(error)}`)) : '';
};

describe('MonitorFormPage (new)', () => {
  it('starts with the defaults of the API and the labels of the contract', async () => {
    const app = await openNew();

    expect(heading(app.root)).toBe('New monitor');
    expect(field(app.root, 'Name')?.value).toBe('');
    expect(field(app.root, 'Expected status from')?.value).toBe('200');
    expect(field(app.root, 'Expected status to')?.value).toBe('299');
    expect(field(app.root, 'Interval')?.value).toBe('60');
    expect(field(app.root, 'Timeout')?.value).toBe('10000');
    expect(field(app.root, 'Degraded above')?.value).toBe('');
    expect(field(app.root, 'Down after')?.value).toBe('3');
    expect(field(app.root, 'Recovered after')?.value).toBe('2');
    const radios = Array.from(app.root.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    expect(radios.map((radio) => [radio.value, radio.checked])).toEqual([
      ['GET', true],
      ['HEAD', false],
    ]);
    expect((app.root.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(true);
    expect(app.root.querySelector('nav[aria-label="Breadcrumb"]')).not.toBeNull();
    expect(link(app.root, 'Cancel')?.getAttribute('href')).toBe('/orgs/o1/projects/p1/monitors');
  });

  it('sends the defaults and the typed fields, and opens the detail with a toast', async () => {
    const app = await openNew();
    type(field(app.root, 'Name'), ' Payments API ');
    type(field(app.root, 'URL'), 'https://api.example.org/health');

    await submit(app, 'Create monitor');
    const request = await app.next(POST);

    expect(request.request.body).toEqual({
      name: 'Payments API',
      url: 'https://api.example.org/health',
      httpMethod: 'GET',
      followRedirects: true,
      expectedStatus: { min: 200, max: 299 },
      intervalSeconds: 60,
      timeoutMs: 10000,
      failureThreshold: 3,
      recoveryThreshold: 2,
    });
    request.flush(monitor({ id: 'm9' }), {
      status: 201,
      statusText: 'Created',
      headers: { ETag: '"1"' },
    });
    await app.settle();

    expect(TestBed.inject(Router).url).toBe('/orgs/o1/projects/p1/monitors/m9');
    expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual([
      'Monitor created',
    ]);
  });

  it('does not send a box that was emptied, and sends «Degraded above» and the headers', async () => {
    const app = await openNew();
    type(field(app.root, 'Name'), 'Payments');
    type(field(app.root, 'URL'), 'https://api.example.org/');
    type(field(app.root, 'Interval'), '');
    type(field(app.root, 'Down after'), '');
    type(field(app.root, 'Degraded above'), '1500');
    (button(app.root, 'Add header') as HTMLButtonElement).click();
    await app.settle();
    type(field(app.root, 'Header 1 name'), 'X-Api-Key');
    type(field(app.root, 'Header 1 value'), 'k-123');

    await submit(app, 'Create monitor');
    const body = (await app.next(POST)).request.body as Record<string, unknown>;

    expect(body).not.toHaveProperty('intervalSeconds');
    expect(body).not.toHaveProperty('failureThreshold');
    expect(body['degradedThresholdMs']).toBe(1500);
    expect(body['headers']).toEqual([{ name: 'X-Api-Key', value: 'k-123' }]);
  });

  it('does not send anything when a field breaks a range of the API, and marks the field', async () => {
    const app = await openNew();
    type(field(app.root, 'Name'), 'Payments');
    type(field(app.root, 'URL'), 'https://api.example.org/');
    type(field(app.root, 'Interval'), '10');

    await submit(app, 'Create monitor');

    app.http.expectNone(POST);
    const interval = field(app.root, 'Interval');
    expect(interval?.getAttribute('aria-invalid')).toBe('true');
    expect(messageOf(app, interval)).toContain('30 to 3,600');
    expect(document.activeElement).toBe(interval);
  });

  it('asks for the name and the address', async () => {
    const app = await openNew();

    await submit(app, 'Create monitor');

    expect(messageOf(app, field(app.root, 'Name'))).toBe('Enter a name.');
    expect(messageOf(app, field(app.root, 'URL'))).toBe('Enter an address.');
  });

  it('adds and removes header rows with numbered names, up to ten', async () => {
    const app = await openNew();
    const add = () => button(app.root, 'Add header') as HTMLButtonElement;

    add().click();
    add().click();
    await app.settle();
    expect(field(app.root, 'Header 2 name')).not.toBeNull();
    expect(button(app.root, 'Remove header 2')).not.toBeNull();

    (button(app.root, 'Remove header 1') as HTMLButtonElement).click();
    await app.settle();
    expect(field(app.root, 'Header 2 name')).toBeNull();

    for (let i = 0; i < 12; i++) {
      add().click();
      await app.settle();
    }
    expect(app.root.querySelectorAll('[aria-label^="Remove header"]').length).toBe(10);
    expect(add().disabled).toBe(true);
    expect(text(app.root.querySelector('fieldset.headers legend'))).toBe('Headers');
  });

  it('marks the URL with the detail of a 422 target-not-allowed and shows the alert with the request ID', async () => {
    const app = await openNew();
    type(field(app.root, 'Name'), 'Cloud metadata');
    type(field(app.root, 'URL'), 'http://169.254.169.254/latest/meta-data/');

    await submit(app, 'Create monitor');
    (await app.next(POST)).flush(
      {
        code: 'target-not-allowed',
        status: 422,
        detail: 'The host is not allowed.',
        requestId: 'req-422',
      },
      { status: 422, statusText: 'Unprocessable Entity' },
    );
    await app.settle();

    const url = field(app.root, 'URL');
    expect(url?.getAttribute('aria-invalid')).toBe('true');
    expect(messageOf(app, url)).toBe('The host is not allowed.');
    const alert = app.root.querySelector('[role="alert"]');
    expect(text(alert)).toContain('target-not-allowed');
    expect(text(alert)).toContain('req-422');
    expect(TestBed.inject(Router).url).toBe('/orgs/o1/projects/p1/monitors/new');
  });

  it('translates the fields of a validation error from the API, headers included', async () => {
    const app = await openNew();
    type(field(app.root, 'Name'), 'Payments');
    type(field(app.root, 'URL'), 'https://api.example.org/');
    (button(app.root, 'Add header') as HTMLButtonElement).click();
    (button(app.root, 'Add header') as HTMLButtonElement).click();
    await app.settle();
    type(field(app.root, 'Header 1 name'), 'Host');
    type(field(app.root, 'Header 1 value'), 'example.org');
    type(field(app.root, 'Header 2 name'), 'X-Ok');
    type(field(app.root, 'Header 2 value'), 'v');

    await submit(app, 'Create monitor');
    (await app.next(POST)).flush(
      {
        code: 'validation-error',
        status: 400,
        errors: [
          { field: 'headers[0].name', code: 'forbidden', message: 'x' },
          { field: 'timeoutMs', code: 'not-below-interval', message: 'x' },
          { field: 'expectedStatus', code: 'min-above-max', message: 'x' },
        ],
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await app.settle();

    expect(messageOf(app, field(app.root, 'Header 1 name'))).toBe('OpsWatch does not send this header.');
    expect(field(app.root, 'Header 2 name')?.getAttribute('aria-invalid')).toBeNull();
    expect(messageOf(app, field(app.root, 'Timeout'))).toBe('The timeout must be less than the interval.');
    expect(messageOf(app, field(app.root, 'Expected status from'))).toContain('must not be greater');
  });

  it('marks the name when the API says it is taken', async () => {
    const app = await openNew();
    type(field(app.root, 'Name'), 'Payments');
    type(field(app.root, 'URL'), 'https://api.example.org/');

    await submit(app, 'Create monitor');
    (await app.next(POST)).flush(
      { code: 'conflict', status: 409 },
      { status: 409, statusText: 'Conflict' },
    );
    await app.settle();

    expect(messageOf(app, field(app.root, 'Name'))).toContain('already exists');
  });

  it('shows the detail of a 409 business-rule-violation in the alert and marks no field', async () => {
    const app = await openNew();
    type(field(app.root, 'Name'), 'Payments');
    type(field(app.root, 'URL'), 'https://api.example.org/');

    await submit(app, 'Create monitor');
    (await app.next(POST)).flush(
      {
        code: 'business-rule-violation',
        status: 409,
        detail: 'This account cannot start monitors.',
        requestId: 'req-rule',
      },
      { status: 409, statusText: 'Conflict' },
    );
    await app.settle();

    const alert = app.root.querySelector('[role="alert"]');
    expect(text(alert)).toContain('This account cannot start monitors.');
    expect(text(alert)).not.toContain('business-rule-violation');
    expect(text(alert)).not.toContain('req-rule');
    expect(app.root.querySelector('[aria-invalid="true"]')).toBeNull();
    expect(TestBed.inject(Router).url).toBe('/orgs/o1/projects/p1/monitors/new');
  });

  it('shows the generic message for a 409 business-rule-violation without detail', async () => {
    const app = await openNew();
    type(field(app.root, 'Name'), 'Payments');
    type(field(app.root, 'URL'), 'https://api.example.org/');

    await submit(app, 'Create monitor');
    (await app.next(POST)).flush(
      { code: 'business-rule-violation', status: 409, requestId: 'req-rule' },
      { status: 409, statusText: 'Conflict' },
    );
    await app.settle();

    const alert = app.root.querySelector('[role="alert"]');
    expect(text(alert)).toContain('That action is not allowed in the current state.');
    expect(text(alert)).not.toContain('req-rule');
    expect(app.root.querySelector('[aria-invalid="true"]')).toBeNull();
  });

  it('does not offer the form to a viewer', async () => {
    const app = await openNew('VIEWER');

    expect(field(app.root, 'Name')).toBeNull();
    expect(text(app.root.querySelector('main'))).toContain('You cannot change monitors here');
  });
});

describe('MonitorFormPage (edit)', () => {
  it('loads the monitor into the form and lists the headers by name only', async () => {
    const app = await openEdit();

    expect(heading(app.root)).toBe('Edit monitor');
    expect(field(app.root, 'Name')?.value).toBe('Payments API');
    expect(field(app.root, 'Degraded above')?.value).toBe('2000');
    const headers = app.root.querySelector('fieldset.headers') as HTMLElement;
    expect(text(headers)).toContain('Authorization');
    expect(text(headers)).toContain('value set, hidden');
    expect(button(headers, 'Replace headers')).not.toBeNull();
    expect(field(app.root, 'Header 1 name')).toBeNull();
    expect(button(app.root, 'Save changes')).not.toBeNull();
  });

  it('sends only what changed, with the ETag in If-Match, and goes back to the detail', async () => {
    const app = await openEdit();
    type(field(app.root, 'Name'), 'Payments');
    type(field(app.root, 'Interval'), '120');

    await submit(app, 'Save changes');
    const request = await app.next(PATCH);

    expect(request.request.body).toEqual({ name: 'Payments', intervalSeconds: 120 });
    expect(request.request.headers.get('If-Match')).toBe('"3"');
    request.flush(monitor({ name: 'Payments' }), { headers: { ETag: '"4"' } });
    await app.settle();

    expect(TestBed.inject(Router).url).toBe('/orgs/o1/projects/p1/monitors/m1');
    expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual([
      'Monitor saved',
    ]);
  });

  it('sends null for «Degraded above» when it is emptied', async () => {
    const app = await openEdit();
    type(field(app.root, 'Degraded above'), '');

    await submit(app, 'Save changes');
    const request = await app.next(PATCH);

    expect(request.request.body).toEqual({ degradedThresholdMs: null });
  });

  it('sends nothing and goes back to the detail when nothing changed', async () => {
    const app = await openEdit();

    await submit(app, 'Save changes');

    app.http.expectNone(PATCH);
    expect(TestBed.inject(Router).url).toBe('/orgs/o1/projects/p1/monitors/m1');
  });

  it('does not send the headers while they are not replaced', async () => {
    const app = await openEdit();
    type(field(app.root, 'Name'), 'Payments');

    await submit(app, 'Save changes');
    expect((await app.next(PATCH)).request.body).toEqual({ name: 'Payments' });
  });

  it('opens the editor on «Replace headers» and then the PATCH carries the new list', async () => {
    const app = await openEdit();

    (button(app.root, 'Replace headers') as HTMLButtonElement).click();
    await app.settle();
    expect(field(app.root, 'Header 1 name')?.value).toBe('Authorization');
    expect(field(app.root, 'Header 1 value')?.value).toBe('');
    expect(button(app.root, 'Replace headers')).toBeNull();

    type(field(app.root, 'Header 1 value'), 'Bearer new');
    await submit(app, 'Save changes');
    const request = await app.next(PATCH);

    expect(request.request.body).toEqual({
      headers: [{ name: 'Authorization', value: 'Bearer new' }],
    });
  });

  it('does not save a replaced header whose value was left empty, and says so', async () => {
    const app = await openEdit();
    type(field(app.root, 'Name'), 'Payments');
    (button(app.root, 'Replace headers') as HTMLButtonElement).click();
    await app.settle();

    await submit(app, 'Save changes');

    app.http.expectNone(PATCH);
    const value = field(app.root, 'Header 1 value');
    expect(value?.getAttribute('aria-invalid')).toBe('true');
    expect(messageOf(app, value)).toBe(
      'Enter the value again: OpsWatch does not show the current one.',
    );
  });

  it('does not create a monitor with a header that has no value', async () => {
    const app = await openNew();
    type(field(app.root, 'Name'), 'Payments');
    type(field(app.root, 'URL'), 'https://api.example.org/');
    (button(app.root, 'Add header') as HTMLButtonElement).click();
    await app.settle();
    type(field(app.root, 'Header 1 name'), 'X-Api-Key');

    await submit(app, 'Create monitor');

    app.http.expectNone(POST);
    expect(messageOf(app, field(app.root, 'Header 1 value'))).toBe('Enter the header value.');
  });

  it('removes every header with an empty list after replacing them', async () => {
    const app = await openEdit();
    (button(app.root, 'Replace headers') as HTMLButtonElement).click();
    await app.settle();
    (button(app.root, 'Remove header 1') as HTMLButtonElement).click();
    await app.settle();

    await submit(app, 'Save changes');

    expect((await app.next(PATCH)).request.body).toEqual({ headers: [] });
  });

  it('offers Reload after a 412 and reads the monitor again', async () => {
    const app = await openEdit();
    type(field(app.root, 'Name'), 'Payments');

    await submit(app, 'Save changes');
    (await app.next(PATCH)).flush(
      { code: 'precondition-failed', status: 412, requestId: 'req-412' },
      { status: 412, statusText: 'Precondition Failed' },
    );
    await app.settle();

    expect(text(app.root.querySelector('[role="alert"]'))).toContain('Reload');
    (button(app.root, 'Reload') as HTMLButtonElement).click();
    await app.answer(GET, monitor({ name: 'Renamed elsewhere' }), { headers: { ETag: '"5"' } });
    await app.settle();

    expect(app.root.querySelector('[role="alert"]')).toBeNull();
    expect(field(app.root, 'Name')?.value).toBe('Renamed elsewhere');
  });

  it('offers Reload after a 409 concurrent-modification too', async () => {
    const app = await openEdit();
    type(field(app.root, 'Name'), 'Payments');

    await submit(app, 'Save changes');
    (await app.next(PATCH)).flush(
      { code: 'concurrent-modification', status: 409 },
      { status: 409, statusText: 'Conflict' },
    );
    await app.settle();

    expect(button(app.root, 'Reload')).not.toBeNull();
    expect(messageOf(app, field(app.root, 'Name'))).toBe('');
  });

  it('says «Monitor not found» for a monitor that does not exist or belongs to another project', async () => {
    const missing = await startApp();
    const navigation = missing.harness.navigateByUrl('/orgs/o1/projects/p1/monitors/m1/edit');
    await missing.answerDirectory('OWNER');
    await navigation;
    await missing.answer(GET, { code: 'resource-not-found', status: 404 }, { status: 404 });
    await missing.settle();
    expect(heading(missing.root)).toBe('Monitor not found');
  });

  it('says «Monitor not found» when the monitor belongs to another project', async () => {
    const app = await openEdit('OWNER', monitor({ projectId: 'other' }));

    expect(heading(app.root)).toBe('Monitor not found');
  });
});

import { HttpRequest } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { ToastService } from '../../core/toast/toast.service';
import { AppHarness, Role, org, page, startApp } from '../../testing/app-harness';
import { button, field, heading, link, text, type } from '../../testing/dom';

const ORGS = '/api/v1/organizations?size=100';
const toasts = () => TestBed.inject(ToastService).toasts().map((toast) => toast.message);

async function open(url: string, role: Role): Promise<AppHarness> {
  const app = await startApp();
  const navigation = app.harness.navigateByUrl(url);
  await app.answerDirectory(role);
  await navigation;
  await app.settle();
  return app;
}

describe('OrgsPage', () => {
  it('lists the organizations with the role of the user in each one', async () => {
    const app = await open('/orgs', 'ADMIN');

    expect(heading(app.root)).toBe('Organizations');
    const table = app.root.querySelector('table[aria-label="Organizations"]') as HTMLElement;
    expect(Array.from(table.querySelectorAll('th')).map((th) => text(th))).toEqual([
      'Name',
      'Your role',
      'Created',
    ]);
    const row = table.querySelector('tbody tr') as HTMLElement;
    expect(link(row, 'CharityLink')?.getAttribute('href')).toBe('/orgs/o1');
    expect(text(row)).toContain('Admin');
    expect(text(row)).toContain('Nov 2, 2026');
    expect(link(app.root.querySelector('main') as HTMLElement, 'New organization')?.getAttribute('href')).toBe(
      '/orgs/new',
    );
  });
});

describe('OrgNewPage', () => {
  it('creates the organization, reloads the lists, shows a toast and opens the new project form', async () => {
    const app = await open('/orgs/new', 'OWNER');
    expect(heading(app.root)).toBe('New organization');
    expect(link(app.root.querySelector('main') as HTMLElement, 'Cancel')).not.toBeNull();

    type(field(app.root, 'Name'), ' Acme ');
    (button(app.root, 'Create organization') as HTMLButtonElement).click();
    const request = await app.next((r) => r.method === 'POST' && r.url === '/api/v1/organizations');
    expect(request.request.body).toEqual({ name: 'Acme' });
    request.flush(
      { id: 'o2', name: 'Acme', myRole: 'OWNER' },
      { status: 201, statusText: 'Created', headers: { ETag: '"0"' } },
    );
    await app.answer(ORGS, page([org('OWNER'), { id: 'o2', name: 'Acme', myRole: 'OWNER' }]));
    await app.answer('/api/v1/organizations/o2/projects?size=100', page([]));
    await app.settle();

    expect(toasts()).toEqual(['Organization created']);
    expect(TestBed.inject(Router).url).toBe('/orgs/o2/projects/new');
    expect(heading(app.root)).toBe('New project');
  });

  it('asks for a name and sends nothing without it', async () => {
    const app = await open('/orgs/new', 'OWNER');

    (button(app.root, 'Create organization') as HTMLButtonElement).click();
    await app.settle();

    app.http.expectNone((r: HttpRequest<unknown>) => r.method === 'POST');
    expect(field(app.root, 'Name')?.getAttribute('aria-invalid')).toBe('true');
  });

  it('shows the alert when the quota is exceeded', async () => {
    const app = await open('/orgs/new', 'OWNER');
    type(field(app.root, 'Name'), 'Sixth');

    (button(app.root, 'Create organization') as HTMLButtonElement).click();
    await app.answer(
      (r) => r.method === 'POST',
      { code: 'quota-exceeded', status: 422, requestId: 'req-q' },
      { status: 422 },
    );
    await app.settle();

    expect(text(app.root.querySelector('[role="alert"]'))).toContain('limit');
    expect(TestBed.inject(Router).url).toBe('/orgs/new');
  });
});

describe('OrgSettingsPage', () => {
  it('lets an admin rename the organization but not delete it', async () => {
    const app = await open('/orgs/o1/settings', 'ADMIN');

    expect(heading(app.root)).toBe('Organization settings');
    expect(field(app.root, 'Name')?.value).toBe('CharityLink');
    expect(button(app.root, 'Save changes')).not.toBeNull();
    expect(button(app.root, 'Delete organization')).toBeNull();
    expect(Array.from(app.root.querySelectorAll('main h2')).map((h) => text(h))).not.toContain(
      'Delete organization',
    );
  });

  it('shows only the name to a member', async () => {
    const app = await open('/orgs/o1/settings', 'MEMBER');

    expect(field(app.root, 'Name')).toBeNull();
    expect(button(app.root, 'Save changes')).toBeNull();
    expect(text(app.root.querySelector('main'))).toContain('CharityLink');
    expect(button(app.root, 'Delete organization')).toBeNull();
  });

  it('renames: sends only the name, reloads the lists and shows a toast', async () => {
    const app = await open('/orgs/o1/settings', 'OWNER');
    type(field(app.root, 'Name'), 'Charity Link');

    (button(app.root, 'Save changes') as HTMLButtonElement).click();
    const request = await app.next((r) => r.method === 'PATCH' && r.url === '/api/v1/organizations/o1');
    expect(request.request.body).toEqual({ name: 'Charity Link' });
    request.flush({ id: 'o1', name: 'Charity Link', myRole: 'OWNER' });
    await app.answer(ORGS, page([{ ...org('OWNER'), name: 'Charity Link' }]));
    await app.settle();

    expect(toasts()).toEqual(['Organization saved']);
    expect(text(app.root.querySelector('header [aria-haspopup]'))).toContain('Charity Link');
  });

  it('sends nothing when the name did not change', async () => {
    const app = await open('/orgs/o1/settings', 'OWNER');

    (button(app.root, 'Save changes') as HTMLButtonElement).click();
    await app.settle();

    app.http.expectNone((r: HttpRequest<unknown>) => r.method === 'PATCH');
  });

  it('deletes only after the exact name is typed in the dialog, then leaves for the start page', async () => {
    const app = await open('/orgs/o1/settings', 'OWNER');
    expect(text(app.root.querySelector('section.danger-zone h2'))).toBe('Delete organization');

    (button(app.root, 'Delete organization') as HTMLButtonElement).click();
    await app.settle();
    const dialog = app.root.querySelector('dialog') as HTMLDialogElement;
    expect(text(dialog.querySelector('h2'))).toBe('Delete organization?');
    const confirm = button(dialog, 'Delete organization') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    type(field(dialog, 'Organization name'), 'CharityLin');
    await app.settle();
    expect(confirm.disabled).toBe(true);
    type(field(dialog, 'Organization name'), 'CharityLink');
    await app.settle();
    expect(confirm.disabled).toBe(false);

    confirm.click();
    (await app.next((r) => r.method === 'DELETE' && r.url === '/api/v1/organizations/o1')).flush(
      null,
      { status: 204, statusText: 'No Content' },
    );
    await app.answer(ORGS, page([]));
    await app.settle();

    expect(toasts()).toEqual(['Organization deleted']);
    expect(TestBed.inject(Router).url).toBe('/');
    expect(heading(app.root)).toBe('No organizations yet');
  });
});

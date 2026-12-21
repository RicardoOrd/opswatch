import { HttpRequest } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { ToastService } from '../../core/toast/toast.service';
import { AppHarness, PROJECT, Role, page, startApp } from '../../testing/app-harness';
import { button, field, heading, link, text, type } from '../../testing/dom';

const PROJECTS = '/api/v1/organizations/o1/projects?size=100';
const toasts = () => TestBed.inject(ToastService).toasts().map((toast) => toast.message);

async function open(url: string, role: Role, projects: unknown[] = [PROJECT]): Promise<AppHarness> {
  const app = await startApp();
  const navigation = app.harness.navigateByUrl(url);
  await app.answerDirectory(role, projects);
  await navigation;
  await app.settle();
  return app;
}

const main = (app: AppHarness) => app.root.querySelector('main') as HTMLElement;

describe('ProjectsPage', () => {
  it('lists the projects, each one linking to its monitors', async () => {
    const app = await open('/orgs/o1/projects', 'ADMIN');

    expect(heading(app.root)).toBe('Projects');
    const table = app.root.querySelector('table[aria-label="Projects"]') as HTMLElement;
    expect(Array.from(table.querySelectorAll('th')).map((th) => text(th))).toEqual([
      'Name',
      'Description',
      'Created',
    ]);
    expect(link(table, 'Donations platform')?.getAttribute('href')).toBe('/orgs/o1/projects/p1/monitors');
    expect(text(table)).toContain('Public site and payments');
    expect(link(main(app), 'New project')?.getAttribute('href')).toBe('/orgs/o1/projects/new');
  });

  it('does not offer New project to a member', async () => {
    const app = await open('/orgs/o1/projects', 'MEMBER');

    expect(link(main(app), 'New project')).toBeNull();
  });

  it('says there are no projects yet, with the way out that fits the role', async () => {
    const admin = await open('/orgs/o1/projects', 'ADMIN', []);
    expect(text(admin.root.querySelector('main h2'))).toBe('No projects yet');
    expect(link(main(admin), 'New project')).not.toBeNull();
  });

  it('tells a member that an owner or an admin creates the project', async () => {
    const app = await open('/orgs/o1/projects', 'MEMBER', []);

    expect(text(main(app))).toContain('Only an owner or an admin can create a project.');
    expect(link(main(app), 'New project')).toBeNull();
  });
});

describe('ProjectNewPage', () => {
  it('creates a project without an empty description and opens its monitors', async () => {
    const app = await open('/orgs/o1/projects/new', 'ADMIN');
    expect(heading(app.root)).toBe('New project');

    type(field(app.root, 'Name'), ' Staging ');
    (button(app.root, 'Create project') as HTMLButtonElement).click();
    const request = await app.next((r) => r.method === 'POST' && r.url === '/api/v1/organizations/o1/projects');
    expect(request.request.body).toEqual({ name: 'Staging' });
    request.flush(
      { id: 'p2', organizationId: 'o1', name: 'Staging' },
      { status: 201, statusText: 'Created', headers: { ETag: '"0"' } },
    );
    await app.answer(PROJECTS, page([PROJECT, { id: 'p2', name: 'Staging' }]));
    await app.settle();

    expect(toasts()).toEqual(['Project created']);
    expect(TestBed.inject(Router).url).toBe('/orgs/o1/projects/p2/monitors');
  });

  it('sends the description when there is one', async () => {
    const app = await open('/orgs/o1/projects/new', 'OWNER');
    type(field(app.root, 'Name'), 'Staging');
    type(field(app.root, 'Description'), 'Pre-production');

    (button(app.root, 'Create project') as HTMLButtonElement).click();
    const request = await app.next((r) => r.method === 'POST');

    expect(request.request.body).toEqual({ name: 'Staging', description: 'Pre-production' });
  });

  it('marks the name when another project already has it', async () => {
    const app = await open('/orgs/o1/projects/new', 'OWNER');
    type(field(app.root, 'Name'), 'Donations platform');

    (button(app.root, 'Create project') as HTMLButtonElement).click();
    await app.answer((r) => r.method === 'POST', { code: 'conflict', status: 409 }, { status: 409 });
    await app.settle();

    const name = field(app.root, 'Name');
    expect(name?.getAttribute('aria-invalid')).toBe('true');
    expect(text(app.root.querySelector('.field-error'))).toContain('already exists');
  });

  it('does not offer the form to a member', async () => {
    const app = await open('/orgs/o1/projects/new', 'MEMBER');

    expect(field(app.root, 'Name')).toBeNull();
    expect(text(main(app))).toContain('You cannot create projects here');
  });
});

describe('ProjectSettingsPage', () => {
  const GET = '/api/v1/projects/p1';
  const PATCH = (r: HttpRequest<unknown>) => r.method === 'PATCH' && r.url === GET;

  async function openSettings(role: Role): Promise<AppHarness> {
    const app = await startApp();
    const navigation = app.harness.navigateByUrl('/orgs/o1/projects/p1/settings');
    await app.answerDirectory(role);
    await navigation;
    await app.answer(GET, PROJECT, { headers: { ETag: '"1"' } });
    await app.settle();
    return app;
  }

  it('shows the form and the delete section to an admin', async () => {
    const app = await openSettings('ADMIN');

    expect(heading(app.root)).toBe('Project settings');
    expect(field(app.root, 'Name')?.value).toBe('Donations platform');
    expect(field(app.root, 'Description')?.value).toBe('Public site and payments');
    expect(text(app.root.querySelector('section.danger-zone h2'))).toBe('Delete project');
    expect(button(app.root, 'Delete project')).not.toBeNull();
  });

  it('shows the values as text, with no actions, to a member', async () => {
    const app = await openSettings('MEMBER');

    expect(field(app.root, 'Name')).toBeNull();
    expect(button(app.root, 'Save changes')).toBeNull();
    expect(button(app.root, 'Delete project')).toBeNull();
    expect(text(main(app))).toContain('Donations platform');
  });

  it('sends only what changed, with the ETag, and null to clear the description', async () => {
    const app = await openSettings('ADMIN');
    type(field(app.root, 'Name'), 'Production');
    type(field(app.root, 'Description'), '');

    (button(app.root, 'Save changes') as HTMLButtonElement).click();
    const request = await app.next(PATCH);

    expect(request.request.body).toEqual({ name: 'Production', description: null });
    expect(request.request.headers.get('If-Match')).toBe('"1"');
    request.flush({ ...PROJECT, name: 'Production', description: null }, { headers: { ETag: '"2"' } });
    await app.answer(PROJECTS, page([{ ...PROJECT, name: 'Production' }]));
    await app.settle();
    expect(toasts()).toEqual(['Project saved']);
  });

  it('sends nothing when nothing changed', async () => {
    const app = await openSettings('ADMIN');

    (button(app.root, 'Save changes') as HTMLButtonElement).click();
    await app.settle();

    app.http.expectNone(PATCH);
  });

  it('offers Reload after a 412', async () => {
    const app = await openSettings('ADMIN');
    type(field(app.root, 'Name'), 'Production');

    (button(app.root, 'Save changes') as HTMLButtonElement).click();
    (await app.next(PATCH)).flush(
      { code: 'precondition-failed', status: 412 },
      { status: 412, statusText: 'Precondition Failed' },
    );
    await app.settle();
    (button(app.root, 'Reload') as HTMLButtonElement).click();
    await app.answer(GET, { ...PROJECT, name: 'Changed elsewhere' }, { headers: { ETag: '"2"' } });
    await app.settle();

    expect(field(app.root, 'Name')?.value).toBe('Changed elsewhere');
    expect(app.root.querySelector('[role="alert"]')).toBeNull();
  });

  it('asks before deleting and leaves for the organization', async () => {
    const app = await openSettings('ADMIN');

    (button(app.root, 'Delete project') as HTMLButtonElement).click();
    await app.settle();
    const dialog = app.root.querySelector('dialog') as HTMLElement;
    expect(text(dialog.querySelector('h2'))).toBe('Delete project?');
    (button(dialog, 'Delete project') as HTMLButtonElement).click();
    (await app.next((r) => r.method === 'DELETE' && r.url === GET)).flush(null, {
      status: 204,
      statusText: 'No Content',
    });
    await app.answer(PROJECTS, page([]));
    await app.settle();

    expect(toasts()).toEqual(['Project deleted']);
    expect(heading(app.root)).toBe('No projects yet');
  });

  it('after deleting one of two projects, opens the other and never lands on the deleted one', async () => {
    const second = { id: 'p2', name: 'Staging', organizationId: 'o1' };
    const app = await startApp();
    const navigation = app.harness.navigateByUrl('/orgs/o1/projects/p1/settings');
    await app.answerDirectory('ADMIN', [PROJECT, second]);
    await navigation;
    await app.answer(GET, PROJECT, { headers: { ETag: '"1"' } });
    await app.settle();

    (button(app.root, 'Delete project') as HTMLButtonElement).click();
    await app.settle();
    (button(app.root.querySelector('dialog') as HTMLElement, 'Delete project') as HTMLButtonElement).click();
    (await app.next((r) => r.method === 'DELETE' && r.url === GET)).flush(null, {
      status: 204,
      statusText: 'No Content',
    });
    await app.answer(PROJECTS, page([second]));
    await app.settle();

    expect(TestBed.inject(Router).url).toBe('/orgs/o1/projects/p2/monitors');
  });

  it('says «Project not found» when the project belongs to another organization', async () => {
    const app = await startApp();
    const navigation = app.harness.navigateByUrl('/orgs/o1/projects/p1/settings');
    await app.answerDirectory('ADMIN');
    await navigation;
    await app.answer(GET, { ...PROJECT, organizationId: 'other' });
    await app.settle();

    expect(heading(app.root)).toBe('Project not found');
  });
});

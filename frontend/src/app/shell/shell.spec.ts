import { HttpRequest, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../app.routes';
import { authInterceptor } from '../core/session/auth.interceptor';
import { InvitationToken } from '../core/invitations/invitation-token';
import { SessionService } from '../core/session/session.service';
import { byName, button, heading, link, settle, text } from '../testing/dom';

const ORG = { id: 'o1', name: 'CharityLink', myRole: 'OWNER' };
const PROJECT = { id: 'p1', name: 'Donations platform' };
const page = (items: unknown[]) => ({
  items,
  page: { number: 0, size: 100, totalElements: items.length, totalPages: 1 },
});

describe('Shell', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let root: HTMLElement;

  beforeEach(async () => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    root = harness.fixture.nativeElement as HTMLElement;
    await signIn();
  });

  afterEach(() => {
    // The pages of members and of the audit log load their lists as soon as they open. These tests
    // are about the shell, not about those lists (`members-page.spec.ts` and `audit-log-page.spec.ts` are).
    http.match((request) => /\/(members|invitations|audit-log)(\?|$)/.test(request.urlWithParams));
    http.verify();
  });

  async function signIn(): Promise<void> {
    const login = TestBed.inject(SessionService).login('ana@example.com', 'a long enough password');
    (await vi.waitFor(() => http.expectOne('/api/v1/auth/login'))).flush({ accessToken: 't' });
    (await vi.waitFor(() => http.expectOne('/api/v1/me'))).flush({
      id: 'u1',
      email: 'ana@example.com',
      displayName: 'Ana Ruiz',
    });
    await login;
  }

  const listOf = (url: string) => (request: HttpRequest<unknown>) => request.url === url;

  /** Answers the two lists the shell asks for. */
  async function answerLists(orgs: unknown[], projects: unknown[] | null): Promise<void> {
    (await vi.waitFor(() => http.expectOne(listOf('/api/v1/organizations')))).flush(page(orgs));
    if (projects !== null) {
      (await vi.waitFor(() => http.expectOne(listOf('/api/v1/organizations/o1/projects')))).flush(
        page(projects),
      );
    }
    await settle(harness.fixture);
  }

  /** Answers the two requests of the list of monitors with an empty project. */
  async function answerMonitors(): Promise<void> {
    (await vi.waitFor(() => http.expectOne(listOf('/api/v1/projects/p1/monitors/summary')))).flush({
      total: 0,
      byStatus: {},
    });
    (await vi.waitFor(() => http.expectOne(listOf('/api/v1/projects/p1/monitors')))).flush(page([]));
    // The notices of the active incidents of the project.
    (await vi.waitFor(() => http.expectOne(listOf('/api/v1/organizations/o1/incidents')))).flush(
      page([]),
    );
  }

  async function openMonitors(): Promise<void> {
    const navigation = harness.navigateByUrl('/orgs/o1/projects/p1/monitors');
    await answerLists([ORG], [PROJECT]);
    await navigation;
    await answerMonitors();
    await settle(harness.fixture);
  }

  it('shows the banner, the two selectors, the user menu and the main navigation', async () => {
    await openMonitors();

    const banner = root.querySelector('header');
    expect(banner).not.toBeNull();
    expect(byName(banner as HTMLElement, 'button', 'Organization: CharityLink')).not.toBeNull();
    expect(byName(banner as HTMLElement, 'button', 'Project: Donations platform')).not.toBeNull();
    expect(button(banner as HTMLElement, /account menu$/i)?.getAttribute('aria-label')).toBe(
      'Ana Ruiz, account menu',
    );

    const nav = root.querySelector('nav[aria-label="Main"]') as HTMLElement;
    const labels = Array.from(nav.querySelectorAll('a')).map((a) => text(a));
    expect(labels).toEqual([
      'Monitors',
      'Incidents',
      'Notification channels',
      'Members',
      'Audit log',
    ]);
    expect(link(nav, 'Monitors')?.getAttribute('aria-current')).toBe('page');
    expect(link(nav, 'Incidents')?.getAttribute('href')).toBe('/orgs/o1/incidents');

    expect(root.querySelector('main')?.id).toBe('content');
    expect(heading(root)).toBe('Monitors');
    expect(text(root.querySelector('.skip-link'))).toBe('Skip to content');
  });

  it('leaves the Notification channels tab out for a viewer', async () => {
    const navigation = harness.navigateByUrl('/orgs/o1/members');
    await answerLists([{ ...ORG, myRole: 'VIEWER' }], [PROJECT]);
    await navigation;
    await settle(harness.fixture);

    const nav = root.querySelector('nav[aria-label="Main"]') as HTMLElement;
    expect(Array.from(nav.querySelectorAll('a')).map((a) => text(a))).toEqual([
      'Monitors',
      'Incidents',
      'Members',
    ]);
  });

  it('leaves the Audit log tab out for a member, who keeps the channels', async () => {
    const navigation = harness.navigateByUrl('/orgs/o1/members');
    await answerLists([{ ...ORG, myRole: 'MEMBER' }], [PROJECT]);
    await navigation;
    await settle(harness.fixture);

    const nav = root.querySelector('nav[aria-label="Main"]') as HTMLElement;
    expect(Array.from(nav.querySelectorAll('a')).map((a) => text(a))).toEqual([
      'Monitors',
      'Incidents',
      'Notification channels',
      'Members',
    ]);
  });

  it('keeps the Audit log tab for an admin', async () => {
    const navigation = harness.navigateByUrl('/orgs/o1/members');
    await answerLists([{ ...ORG, myRole: 'ADMIN' }], [PROJECT]);
    await navigation;
    await settle(harness.fixture);

    const nav = root.querySelector('nav[aria-label="Main"]') as HTMLElement;
    expect(link(nav, 'Audit log')?.getAttribute('href')).toBe('/orgs/o1/audit-log');
    expect(link(nav, 'Members')?.getAttribute('aria-current')).toBe('page');
  });

  it('puts Account settings in the user menu, before Sign out', async () => {
    await openMonitors();
    (button(root, /account menu$/i) as HTMLButtonElement).click();
    await settle(harness.fixture);

    const items = Array.from(root.querySelectorAll('[role="menu"] [role="menuitem"]')).map((item) =>
      text(item),
    );
    expect(items.slice(-2)).toEqual(['Account settings', 'Sign out']);
    expect(byName(root, '[role="menuitem"]', 'Account settings')?.getAttribute('href')).toBe(
      '/account',
    );
  });

  it('has no project selector outside the project pages', async () => {
    const navigation = harness.navigateByUrl('/orgs/o1/members');
    await answerLists([ORG], [PROJECT]);
    await navigation;
    await settle(harness.fixture);

    expect(byName(root, 'button', 'Organization: CharityLink')).not.toBeNull();
    expect(byName(root, 'button', /^Project:/)).toBeNull();
    expect(heading(root)).toBe('Members');
  });

  it('opens the user menu with name, email, the theme group and Sign out; Esc closes it and returns the focus', async () => {
    await openMonitors();
    const trigger = button(root, /account menu$/i) as HTMLButtonElement;

    trigger.focus();
    trigger.click();
    await settle(harness.fixture);

    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const menu = root.querySelector('[role="menu"]') as HTMLElement;
    const radios = Array.from(menu.querySelectorAll('[role="menuitemradio"]'));
    expect(radios.map((r) => text(r))).toEqual(['System', 'Light', 'Dark']);
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    expect(byName(menu, '[role="menuitem"]', 'Sign out')).not.toBeNull();
    expect(text(root.querySelector('.menu-heading'))).toContain('ana@example.com');
    expect(document.activeElement).toBe(radios[0]);

    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle(harness.fixture);

    expect(root.querySelector('[role="menu"]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  it('moves between items with the arrow keys', async () => {
    await openMonitors();
    (button(root, /account menu$/i) as HTMLButtonElement).click();
    await settle(harness.fixture);
    const items = Array.from(root.querySelectorAll<HTMLElement>('[role^="menuitem"]'));
    const press = (key: string) =>
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

    press('ArrowDown');
    expect(document.activeElement).toBe(items[1]);
    press('End');
    expect(document.activeElement).toBe(items[items.length - 1]);
    press('ArrowDown');
    expect(document.activeElement).toBe(items[0]);
    press('ArrowUp');
    expect(document.activeElement).toBe(items[items.length - 1]);
  });

  it('changes the theme with the radios and keeps only ow-theme in storage', async () => {
    await openMonitors();
    (button(root, /account menu$/i) as HTMLButtonElement).click();
    await settle(harness.fixture);

    byName(root, '[role="menuitemradio"]', 'Dark')?.click();
    await settle(harness.fixture);

    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem('ow-theme')).toBe('dark');
    expect(Object.keys(localStorage)).toEqual(['ow-theme']);
    expect(root.querySelector('[role="menu"]')).toBeNull();

    (button(root, /account menu$/i) as HTMLButtonElement).click();
    await settle(harness.fixture);
    expect(byName(root, '[role="menuitemradio"]', 'Dark')?.getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('switches organization from the menu, staying in the same section', async () => {
    const navigation = harness.navigateByUrl('/orgs/o1/members');
    await answerLists([ORG, { id: 'o2', name: 'Acme', myRole: 'ADMIN' }], [PROJECT]);
    await navigation;
    await settle(harness.fixture);

    (byName(root, 'button', 'Organization: CharityLink') as HTMLButtonElement).click();
    await settle(harness.fixture);
    byName(root, '[role="menuitemradio"]', 'Acme')?.click();
    (await vi.waitFor(() => http.expectOne(listOf('/api/v1/organizations/o2/projects')))).flush(
      page([{ id: 'p9', name: 'Web' }]),
    );
    await settle(harness.fixture);

    expect(TestBed.inject(Router).url).toBe('/orgs/o2/members');
  });

  it('signs out: POST logout, no session and the login page', async () => {
    await openMonitors();
    TestBed.inject(InvitationToken).keep('oit_left_in_memory');
    (button(root, /account menu$/i) as HTMLButtonElement).click();
    await settle(harness.fixture);

    byName(root, '[role="menuitem"]', 'Sign out')?.click();
    (await vi.waitFor(() => http.expectOne('/api/v1/auth/logout'))).flush(null, {
      status: 204,
      statusText: 'No Content',
    });
    await settle(harness.fixture);

    expect(TestBed.inject(SessionService).authenticated()).toBe(false);
    expect(TestBed.inject(InvitationToken).token).toBeNull();
    expect(TestBed.inject(Router).url).toBe('/login');
    expect(heading(root)).toBe('Sign in');
  });

  it('on / goes to the monitors of the first project of the first organization', async () => {
    const navigation = harness.navigateByUrl('/');
    await answerLists([ORG], [PROJECT]);
    await navigation;
    await answerMonitors();
    await settle(harness.fixture);

    expect(TestBed.inject(Router).url).toBe('/orgs/o1/projects/p1/monitors');
  });

  it('shows "No organizations yet" when the user has none', async () => {
    const navigation = harness.navigateByUrl('/');
    await answerLists([], null);
    await navigation;
    await settle(harness.fixture);

    expect(heading(root)).toBe('No organizations yet');
    expect(root.querySelector('nav[aria-label="Main"]')).toBeNull();
    expect(button(root, /account menu$/i)).not.toBeNull();
  });

  it('shows "No projects yet" when the organization has none', async () => {
    const navigation = harness.navigateByUrl('/');
    await answerLists([ORG], []);
    await navigation;
    await settle(harness.fixture);

    expect(heading(root)).toBe('No projects yet');
  });

  it('shows a loading skeleton, then an error with a retry when the organizations fail', async () => {
    const navigation = harness.navigateByUrl('/');
    await navigation;
    await settle(harness.fixture);
    expect(root.querySelector('[aria-busy="true"] .skeleton')).not.toBeNull();

    (await vi.waitFor(() => http.expectOne(listOf('/api/v1/organizations')))).flush(
      { code: 'internal-error', requestId: 'req-9', status: 500 },
      { status: 500, statusText: 'Error' },
    );
    await settle(harness.fixture);

    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    expect(text(root)).toContain('req-9');
    expect(button(root, 'Copy request ID')).not.toBeNull();

    button(root, 'Try again')?.click();
    await settle(harness.fixture);
    (await vi.waitFor(() => http.expectOne(listOf('/api/v1/organizations')))).flush(page([]));
    await settle(harness.fixture);
    expect(heading(root)).toBe('No organizations yet');
  });

  it('shows "Organization not found" for an organization the user does not belong to', async () => {
    const navigation = harness.navigateByUrl('/orgs/other/members');
    await answerLists([ORG], null);
    await navigation;
    await settle(harness.fixture);

    expect(heading(root)).toBe('Organization not found');
  });

  it('collapses the navigation under a Navigation button on a phone-sized toggle', async () => {
    await openMonitors();
    const toggle = button(root, 'Navigation') as HTMLButtonElement;
    const nav = root.querySelector('nav') as HTMLElement;

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(nav.classList.contains('open')).toBe(false);
    toggle.click();
    await settle(harness.fixture);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(nav.classList.contains('open')).toBe(true);
  });

  it('adds the links of the organizations to its menu, after the list', async () => {
    await openMonitors();

    (byName(root, 'button', 'Organization: CharityLink') as HTMLButtonElement).click();
    await settle(harness.fixture);
    const menu = root.querySelector('[role="menu"]') as HTMLElement;
    const items = Array.from(menu.querySelectorAll('[role^="menuitem"]'));

    expect(items.map((item) => text(item))).toEqual([
      'CharityLink',
      'All organizations',
      'New organization',
      'Organization settings',
    ]);
    expect(link(menu, 'All organizations')?.getAttribute('href')).toBe('/orgs');
    expect(link(menu, 'New organization')?.getAttribute('href')).toBe('/orgs/new');
    expect(link(menu, 'Organization settings')?.getAttribute('href')).toBe('/orgs/o1/settings');
  });

  it('adds the links of the projects to its menu, with New project for an owner', async () => {
    await openMonitors();

    (byName(root, 'button', 'Project: Donations platform') as HTMLButtonElement).click();
    await settle(harness.fixture);
    const menu = root.querySelector('[role="menu"]') as HTMLElement;

    expect(Array.from(menu.querySelectorAll('[role^="menuitem"]')).map((item) => text(item))).toEqual([
      'Donations platform',
      'All projects',
      'New project',
      'Project settings',
    ]);
    expect(link(menu, 'All projects')?.getAttribute('href')).toBe('/orgs/o1/projects');
    expect(link(menu, 'New project')?.getAttribute('href')).toBe('/orgs/o1/projects/new');
    expect(link(menu, 'Project settings')?.getAttribute('href')).toBe('/orgs/o1/projects/p1/settings');
  });

  it('leaves New project out of the menu for a member', async () => {
    const navigation = harness.navigateByUrl('/orgs/o1/projects/p1/monitors');
    await answerLists([{ ...ORG, myRole: 'MEMBER' }], [PROJECT]);
    await navigation;
    await answerMonitors();
    await settle(harness.fixture);

    (byName(root, 'button', 'Project: Donations platform') as HTMLButtonElement).click();
    await settle(harness.fixture);
    const menu = root.querySelector('[role="menu"]') as HTMLElement;

    expect(link(menu, 'All projects')).not.toBeNull();
    expect(link(menu, 'New project')).toBeNull();
  });

  it('keeps the Monitors tab active on the new, detail and edit pages', async () => {
    await openMonitors();
    const router = TestBed.inject(Router);
    const active = () => link(root.querySelector('nav[aria-label="Main"]') as HTMLElement, 'Monitors');

    for (const url of ['monitors/new', 'monitors/m1', 'monitors/m1/edit']) {
      void router.navigateByUrl(`/orgs/o1/projects/p1/${url}`);
      await vi.waitFor(() => expect(router.url).toBe(`/orgs/o1/projects/p1/${url}`));
      await settle(harness.fixture);
      expect(active()?.getAttribute('aria-current')).toBe('page');
      // Whatever the page asks for is not what this test is about.
      http.match(() => true);
    }
  });

  it('has a toast region in the shell that announces politely', async () => {
    await openMonitors();

    const region = root.querySelector('[role="status"][aria-live="polite"]');
    expect(region).not.toBeNull();
  });

  it('offers a link to create the first organization when there is none', async () => {
    const navigation = harness.navigateByUrl('/');
    await answerLists([], null);
    await navigation;
    await settle(harness.fixture);

    expect(link(root, 'New organization')?.getAttribute('href')).toBe('/orgs/new');
  });

  it('offers New project to an owner on «No projects yet»', async () => {
    const navigation = harness.navigateByUrl('/');
    await answerLists([ORG], []);
    await navigation;
    await settle(harness.fixture);
    expect(link(root.querySelector('main') as HTMLElement, 'New project')?.getAttribute('href')).toBe(
      '/orgs/o1/projects/new',
    );
  });

  it('tells a member that an owner or an admin creates the first project', async () => {
    const navigation = harness.navigateByUrl('/');
    await answerLists([{ ...ORG, myRole: 'MEMBER' }], []);
    await navigation;
    await settle(harness.fixture);

    expect(link(root.querySelector('main') as HTMLElement, 'New project')).toBeNull();
    expect(text(root.querySelector('main'))).toContain('Only an owner or an admin can create a project.');
  });

  it('does not keep the section when switching organization from a page that belongs to one project', async () => {
    const navigation = harness.navigateByUrl('/orgs/o1/projects/p1/settings');
    await answerLists([ORG, { id: 'o2', name: 'Acme', myRole: 'ADMIN' }], [PROJECT]);
    await navigation;
    http.match(() => true);
    await settle(harness.fixture);

    (byName(root, 'button', 'Organization: CharityLink') as HTMLButtonElement).click();
    await settle(harness.fixture);
    byName(root, '[role="menuitemradio"]', 'Acme')?.click();
    await settle(harness.fixture);

    expect(TestBed.inject(Router).url).toBe('/orgs/o2');
    http.match(() => true);
  });
});

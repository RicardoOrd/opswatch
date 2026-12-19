import { HttpRequest, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../app.routes';
import { authInterceptor } from '../core/session/auth.interceptor';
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

  afterEach(() => http.verify());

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

  async function openMonitors(): Promise<void> {
    const navigation = harness.navigateByUrl('/orgs/o1/projects/p1/monitors');
    await answerLists([ORG], [PROJECT]);
    await navigation;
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

  it('has no project selector outside the project pages', async () => {
    const navigation = harness.navigateByUrl('/orgs/o1/incidents');
    await answerLists([ORG], [PROJECT]);
    await navigation;
    await settle(harness.fixture);

    expect(byName(root, 'button', 'Organization: CharityLink')).not.toBeNull();
    expect(byName(root, 'button', /^Project:/)).toBeNull();
    expect(heading(root)).toBe('Incidents');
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
    const navigation = harness.navigateByUrl('/orgs/o1/incidents');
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

    expect(TestBed.inject(Router).url).toBe('/orgs/o2/incidents');
  });

  it('signs out: POST logout, no session and the login page', async () => {
    await openMonitors();
    (button(root, /account menu$/i) as HTMLButtonElement).click();
    await settle(harness.fixture);

    byName(root, '[role="menuitem"]', 'Sign out')?.click();
    (await vi.waitFor(() => http.expectOne('/api/v1/auth/logout'))).flush(null, {
      status: 204,
      statusText: 'No Content',
    });
    await settle(harness.fixture);

    expect(TestBed.inject(SessionService).authenticated()).toBe(false);
    expect(TestBed.inject(Router).url).toBe('/login');
    expect(heading(root)).toBe('Sign in');
  });

  it('on / goes to the monitors of the first project of the first organization', async () => {
    const navigation = harness.navigateByUrl('/');
    await answerLists([ORG], [PROJECT]);
    await navigation;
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
    const navigation = harness.navigateByUrl('/orgs/other/incidents');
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
});

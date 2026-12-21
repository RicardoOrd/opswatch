import { HttpRequest, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { vi } from 'vitest';
import { routes } from '../app.routes';
import { authInterceptor } from '../core/session/auth.interceptor';
import { SessionService } from '../core/session/session.service';
import { settle } from './dom';

export type Role = 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';

/** The page of a list as the API gives it. */
export const page = (items: unknown[]) => ({
  items,
  page: { number: 0, size: 100, totalElements: items.length, totalPages: 1 },
});

export const org = (role: Role) => ({
  id: 'o1',
  name: 'CharityLink',
  myRole: role,
  createdAt: '2026-11-02T10:00:00Z',
});
export const PROJECT = {
  id: 'p1',
  organizationId: 'o1',
  name: 'Donations platform',
  description: 'Public site and payments',
  createdAt: '2026-11-02T10:05:00Z',
  version: 1,
};

type Matcher = string | ((request: HttpRequest<unknown>) => boolean);

/**
 * The whole application with a fake backend: the real routes and the shell, a signed-in user, and
 * helpers to answer the requests the pages make.
 */
export class AppHarness {
  constructor(
    readonly http: HttpTestingController,
    readonly harness: RouterTestingHarness,
  ) {}

  get root(): HTMLElement {
    return this.harness.fixture.nativeElement as HTMLElement;
  }

  /** Waits for one request that matches and answers it. */
  async answer(
    matcher: Matcher,
    body: object | null,
    init: { status?: number; headers?: Record<string, string> } = {},
  ): Promise<HttpRequest<unknown>> {
    const test = typeof matcher === 'string' ? (r: HttpRequest<unknown>) => r.urlWithParams === matcher : matcher;
    const request = await vi.waitFor(() => this.http.expectOne(test));
    request.flush(body, {
      status: init.status ?? 200,
      statusText: init.status && init.status >= 400 ? 'Error' : 'OK',
      headers: init.headers,
    });
    return request.request;
  }

  /** The request, still open, to look at its body or headers before answering it. */
  async next(matcher: Matcher) {
    const test = typeof matcher === 'string' ? (r: HttpRequest<unknown>) => r.urlWithParams === matcher : matcher;
    return vi.waitFor(() => this.http.expectOne(test));
  }

  settle(): Promise<void> {
    return settle(this.harness.fixture);
  }

  /** The organizations and the projects that the shell asks for as soon as it opens. */
  async answerDirectory(role: Role, projects: unknown[] = [PROJECT]): Promise<void> {
    await this.answer('/api/v1/organizations?size=100', page([org(role)]));
    await this.answer('/api/v1/organizations/o1/projects?size=100', page(projects));
    await this.settle();
  }
}

/** `signedIn: false` leaves the app without a session, as a visitor from an email link has it. */
export async function startApp(options: { signedIn?: boolean } = {}): Promise<AppHarness> {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  TestBed.configureTestingModule({
    providers: [
      provideRouter(routes),
      provideHttpClient(withInterceptors([authInterceptor])),
      provideHttpClientTesting(),
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  const app = new AppHarness(http, harness);
  if (options.signedIn === false) {
    return app;
  }
  const login = TestBed.inject(SessionService).login('ana@example.com', 'a long enough password');
  await app.answer('/api/v1/auth/login', { accessToken: 't' });
  await app.answer('/api/v1/me', { id: 'u1', email: 'ana@example.com', displayName: 'Ana Ruiz' });
  await login;
  return app;
}

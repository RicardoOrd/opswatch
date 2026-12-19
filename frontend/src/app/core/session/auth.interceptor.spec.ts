import {
  HttpClient,
  HttpErrorResponse,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authInterceptor } from './auth.interceptor';
import { SessionService } from './session.service';

@Component({ template: '' })
class Blank {}

const UNAUTHORIZED = { status: 401, statusText: 'Unauthorized' };

describe('authInterceptor', () => {
  let http: HttpTestingController;
  let client: HttpClient;
  let session: SessionService;
  let router: Router;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: Blank }]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    client = TestBed.inject(HttpClient);
    session = TestBed.inject(SessionService);
    router = TestBed.inject(Router);
    await signIn('token-1');
  });

  afterEach(() => {
    http.verify();
    vi.unstubAllGlobals();
  });

  async function signIn(token: string): Promise<void> {
    const login = session.login('ana@example.com', 'a long enough password');
    (await vi.waitFor(() => http.expectOne('/api/v1/auth/login'))).flush({ accessToken: token });
    (await vi.waitFor(() => http.expectOne('/api/v1/me'))).flush({
      id: 'u',
      email: 'e',
      displayName: 'n',
    });
    await login;
  }

  const refreshCalls = () => http.match('/api/v1/auth/refresh');

  it('adds the bearer token to same-origin requests under /api/', async () => {
    const result = firstValueFrom(client.get('/api/v1/organizations'));

    const call = await vi.waitFor(() => http.expectOne('/api/v1/organizations'));
    expect(call.request.headers.get('Authorization')).toBe('Bearer token-1');
    call.flush({});
    await result;
  });

  it('also adds it to an absolute URL of the same origin', async () => {
    const result = firstValueFrom(client.get(`${location.origin}/api/v1/organizations`));

    const call = await vi.waitFor(() => http.expectOne(`${location.origin}/api/v1/organizations`));
    expect(call.request.headers.get('Authorization')).toBe('Bearer token-1');
    call.flush({});
    await result;
  });

  it.each([
    '/api/v1/auth/login',
    '/api/v1/auth/refresh',
    '/api/v1/auth/register',
    '/api/v1/auth/verify-email',
  ])('never adds it to %s', async (url) => {
    const result = firstValueFrom(client.post(url, {}));

    const call = await vi.waitFor(() => http.expectOne(url));
    expect(call.request.headers.has('Authorization')).toBe(false);
    call.flush({});
    await result;
  });

  it.each(['https://other.example/api/v1/organizations', '/assets/logo.svg', '/apix/v1/me'])(
    'does not add it to %s',
    async (url) => {
      const result = firstValueFrom(client.get(url));

      const call = await vi.waitFor(() => http.expectOne(url));
      expect(call.request.headers.has('Authorization')).toBe(false);
      call.flush({});
      await result;
    },
  );

  it('on a 401 refreshes once and retries once with the new token', async () => {
    const result = firstValueFrom(client.get('/api/v1/organizations'));

    (await vi.waitFor(() => http.expectOne('/api/v1/organizations'))).flush(null, UNAUTHORIZED);
    const refresh = await vi.waitFor(() => http.expectOne('/api/v1/auth/refresh'));
    expect(refresh.request.method).toBe('POST');
    expect(refresh.request.body).toEqual({});
    refresh.flush({ accessToken: 'token-2' });
    const retry = await vi.waitFor(() => http.expectOne('/api/v1/organizations'));
    expect(retry.request.headers.get('Authorization')).toBe('Bearer token-2');
    retry.flush({ ok: true });

    await expect(result).resolves.toEqual({ ok: true });
    expect(session.accessToken()).toBe('token-2');
  });

  it('shares one refresh between requests that fail with 401 at the same time', async () => {
    const a = firstValueFrom(client.get('/api/v1/a'));
    const b = firstValueFrom(client.get('/api/v1/b'));
    const c = firstValueFrom(client.get('/api/v1/c'));

    for (const path of ['a', 'b', 'c']) {
      (await vi.waitFor(() => http.expectOne(`/api/v1/${path}`))).flush(null, UNAUTHORIZED);
    }
    const refreshes = await vi.waitFor(() => {
      const calls = refreshCalls();
      expect(calls.length).toBeGreaterThan(0);
      return calls;
    });
    expect(refreshes).toHaveLength(1);
    refreshes[0]?.flush({ accessToken: 'token-2' });
    for (const path of ['a', 'b', 'c']) {
      const retry = await vi.waitFor(() => http.expectOne(`/api/v1/${path}`));
      expect(retry.request.headers.get('Authorization')).toBe('Bearer token-2');
      retry.flush(path);
    }

    await expect(Promise.all([a, b, c])).resolves.toEqual(['a', 'b', 'c']);
    expect(refreshCalls()).toHaveLength(0);
  });

  it('retries without a new refresh when another request already replaced the token', async () => {
    const late = firstValueFrom(client.get('/api/v1/late'));
    const lateCall = await vi.waitFor(() => http.expectOne('/api/v1/late'));
    // Meanwhile another request refreshed the session.
    const refreshing = session.refresh();
    (await vi.waitFor(() => http.expectOne('/api/v1/auth/refresh'))).flush({
      accessToken: 'token-2',
    });
    await refreshing;

    lateCall.flush(null, UNAUTHORIZED);
    const retry = await vi.waitFor(() => http.expectOne('/api/v1/late'));
    expect(retry.request.headers.get('Authorization')).toBe('Bearer token-2');
    retry.flush('done');

    await expect(late).resolves.toBe('done');
    expect(refreshCalls()).toHaveLength(0);
  });

  it('takes the refresh lock of the browser before refreshing', async () => {
    const held: string[] = [];
    vi.stubGlobal('navigator', {
      locks: {
        request: vi.fn(async (name: string, task: () => Promise<unknown>) => {
          held.push(name);
          return task();
        }),
      },
    });
    const result = firstValueFrom(client.get('/api/v1/organizations'));

    (await vi.waitFor(() => http.expectOne('/api/v1/organizations'))).flush(null, UNAUTHORIZED);
    (await vi.waitFor(() => http.expectOne('/api/v1/auth/refresh'))).flush({
      accessToken: 'token-2',
    });
    (await vi.waitFor(() => http.expectOne('/api/v1/organizations'))).flush({});
    await result;

    expect(held).toEqual(['ow-refresh']);
  });

  it('closes the session and goes to /login?returnUrl=… when the refresh answers 401, with no loop', async () => {
    await router.navigateByUrl('/orgs/1/incidents');
    const result = firstValueFrom(client.get('/api/v1/organizations'));
    const failure = expect(result).rejects.toBeInstanceOf(HttpErrorResponse);

    (await vi.waitFor(() => http.expectOne('/api/v1/organizations'))).flush(null, UNAUTHORIZED);
    (await vi.waitFor(() => http.expectOne('/api/v1/auth/refresh'))).flush(null, UNAUTHORIZED);
    await failure;
    await vi.waitFor(() => expect(router.url).toContain('/login'));

    expect(session.authenticated()).toBe(false);
    expect(router.url).toBe('/login?returnUrl=%2Forgs%2F1%2Fincidents');
    // Neither another refresh nor another retry.
    http.expectNone('/api/v1/auth/refresh');
    http.expectNone('/api/v1/organizations');
  });

  it('navigates once when several requests lose the session together', async () => {
    await router.navigateByUrl('/orgs/1/members');
    const navigate = vi.spyOn(router, 'navigate');
    const requests = ['a', 'b'].map((path) => {
      const result = firstValueFrom(client.get(`/api/v1/${path}`));
      return expect(result).rejects.toBeInstanceOf(HttpErrorResponse);
    });

    for (const path of ['a', 'b']) {
      (await vi.waitFor(() => http.expectOne(`/api/v1/${path}`))).flush(null, UNAUTHORIZED);
    }
    (await vi.waitFor(() => http.expectOne('/api/v1/auth/refresh'))).flush(null, UNAUTHORIZED);
    await Promise.all(requests);

    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('does not retry a second 401 and does not refresh again', async () => {
    const result = firstValueFrom(client.get('/api/v1/organizations'));
    const failure = expect(result).rejects.toMatchObject({ status: 401 });

    (await vi.waitFor(() => http.expectOne('/api/v1/organizations'))).flush(null, UNAUTHORIZED);
    (await vi.waitFor(() => http.expectOne('/api/v1/auth/refresh'))).flush({
      accessToken: 'token-2',
    });
    (await vi.waitFor(() => http.expectOne('/api/v1/organizations'))).flush(null, UNAUTHORIZED);
    await failure;

    http.expectNone('/api/v1/auth/refresh');
    expect(session.authenticated()).toBe(true);
  });

  it('keeps the session and the original error when the refresh fails for another reason', async () => {
    const result = firstValueFrom(client.get('/api/v1/organizations'));
    const failure = expect(result).rejects.toMatchObject({ status: 401 });

    (await vi.waitFor(() => http.expectOne('/api/v1/organizations'))).flush(null, UNAUTHORIZED);
    (await vi.waitFor(() => http.expectOne('/api/v1/auth/refresh'))).flush(null, {
      status: 503,
      statusText: 'Unavailable',
    });
    await failure;

    expect(session.authenticated()).toBe(true);
  });

  it('does not touch errors that are not 401', async () => {
    const result = firstValueFrom(client.get('/api/v1/organizations'));
    const failure = expect(result).rejects.toMatchObject({ status: 403 });

    (await vi.waitFor(() => http.expectOne('/api/v1/organizations'))).flush(null, {
      status: 403,
      statusText: 'Forbidden',
    });
    await failure;

    http.expectNone('/api/v1/auth/refresh');
  });

  it('does not refresh when there is no session', async () => {
    session.clearLocal();
    const result = firstValueFrom(client.get('/api/v1/organizations'));
    const failure = expect(result).rejects.toMatchObject({ status: 401 });

    const call = await vi.waitFor(() => http.expectOne('/api/v1/organizations'));
    expect(call.request.headers.has('Authorization')).toBe(false);
    call.flush(null, UNAUTHORIZED);
    await failure;

    http.expectNone('/api/v1/auth/refresh');
  });
});

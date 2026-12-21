import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InvitationToken } from '../invitations/invitation-token';
import { authInterceptor } from './auth.interceptor';
import { SessionService } from './session.service';

const ME = { id: 'u1', email: 'ana@example.com', displayName: 'Ana' };

describe('SessionService', () => {
  let http: HttpTestingController;
  let session: SessionService;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', children: [] }]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    session = TestBed.inject(SessionService);
  });

  afterEach(() => {
    http.verify();
    vi.unstubAllGlobals();
  });

  async function request(url: string) {
    return vi.waitFor(() => http.expectOne(url));
  }

  it('starts without a session', () => {
    expect(session.authenticated()).toBe(false);
    expect(session.accessToken()).toBeNull();
    expect(session.user()).toBeNull();
  });

  it('restores the session with a refresh (POST with {}) and then loads the account', async () => {
    const restoring = session.restore();

    const refresh = await request('/api/v1/auth/refresh');
    expect(refresh.request.method).toBe('POST');
    expect(refresh.request.body).toEqual({});
    expect(refresh.request.headers.has('Authorization')).toBe(false);
    refresh.flush({ accessToken: 'token-1', tokenType: 'Bearer', expiresIn: 900 });

    const me = await request('/api/v1/me');
    expect(me.request.headers.get('Authorization')).toBe('Bearer token-1');
    me.flush(ME);
    await restoring;

    expect(session.authenticated()).toBe(true);
    expect(session.user()).toEqual(ME);
  });

  it('has no session when the refresh answers 401', async () => {
    const restoring = session.restore();

    (await request('/api/v1/auth/refresh')).flush(
      { code: 'unauthenticated' },
      { status: 401, statusText: 'Unauthorized' },
    );
    await restoring;

    expect(session.authenticated()).toBe(false);
    expect(session.user()).toBeNull();
  });

  it('has no session when the refresh fails for another reason, and does not throw', async () => {
    const restoring = session.restore();

    (await request('/api/v1/auth/refresh')).flush(null, { status: 500, statusText: 'Error' });
    await restoring;

    expect(session.authenticated()).toBe(false);
  });

  it('logs in, keeps the token only in memory and loads the account', async () => {
    const login = session.login('ana@example.com', 'a long enough password');

    const call = await request('/api/v1/auth/login');
    expect(call.request.body).toEqual({
      email: 'ana@example.com',
      password: 'a long enough password',
    });
    expect(call.request.headers.has('Authorization')).toBe(false);
    call.flush({ accessToken: 'secret-token', tokenType: 'Bearer', expiresIn: 900 });
    (await request('/api/v1/me')).flush(ME);
    await login;

    expect(session.accessToken()).toBe('secret-token');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).not.toContain('secret-token');
  });

  it('rejects a failed login and leaves no session', async () => {
    const login = session.login('ana@example.com', 'wrong');
    const outcome = expect(login).rejects.toMatchObject({ status: 401 });

    (await request('/api/v1/auth/login')).flush(
      { code: 'invalid-credentials' },
      { status: 401, statusText: 'Unauthorized' },
    );
    await outcome;

    expect(session.authenticated()).toBe(false);
  });

  it('logs out: POST with {}, forgets the session and goes to /login', async () => {
    const login = session.login('ana@example.com', 'a long enough password');
    (await request('/api/v1/auth/login')).flush({ accessToken: 't' });
    (await request('/api/v1/me')).flush(ME);
    await login;

    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl');
    const closing = session.logout();
    const call = await request('/api/v1/auth/logout');
    expect(call.request.method).toBe('POST');
    expect(call.request.body).toEqual({});
    call.flush(null, { status: 204, statusText: 'No Content' });
    await closing;

    expect(session.authenticated()).toBe(false);
    expect(session.user()).toBeNull();
    expect(navigate).toHaveBeenCalledWith('/login');
  });

  it('logs out locally even if the server cannot be reached', async () => {
    const login = session.login('ana@example.com', 'a long enough password');
    (await request('/api/v1/auth/login')).flush({ accessToken: 't' });
    (await request('/api/v1/me')).flush(ME);
    await login;

    const closing = session.logout();
    (await request('/api/v1/auth/logout')).error(new ProgressEvent('error'));
    await closing;

    expect(session.authenticated()).toBe(false);
  });

  it('shares one refresh between callers that ask while it runs', async () => {
    const first = session.refresh();
    const second = session.refresh();

    const calls = await vi.waitFor(() => http.match('/api/v1/auth/refresh'));
    expect(calls).toHaveLength(1);
    calls[0]?.flush({ accessToken: 'shared' });

    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(session.accessToken()).toBe('shared');
  });
  it('whenKnown resolves at once when no recovery ever ran', async () => {
    await expect(session.whenKnown()).resolves.toBeUndefined();
  });

  it('whenKnown waits for the recovery of the start-up', async () => {
    const restoring = session.restore();
    let known = false;
    void session.whenKnown().then(() => (known = true));
    await Promise.resolve();
    expect(known).toBe(false);

    (await request('/api/v1/auth/refresh')).flush({ accessToken: 't1' });
    (await request('/api/v1/me')).flush(ME);
    await restoring;
    await session.whenKnown();

    expect(known).toBe(true);
    expect(session.authenticated()).toBe(true);
  });

  it('endLocal forgets the session without calling the server and goes where it is told', async () => {
    const login = session.login('ana@example.com', 'a long enough password');
    (await request('/api/v1/auth/login')).flush({ accessToken: 't1' });
    (await request('/api/v1/me')).flush(ME);
    await login;

    await session.endLocal('/login?reason=password-changed');

    expect(session.authenticated()).toBe(false);
    expect(session.user()).toBeNull();
    expect(TestBed.inject(Router).url).toBe('/login?reason=password-changed');
    http.expectNone('/api/v1/auth/logout');
  });

  it('setProfile changes the account that the menu shows', async () => {
    const login = session.login('ana@example.com', 'a long enough password');
    (await request('/api/v1/auth/login')).flush({ accessToken: 't1' });
    (await request('/api/v1/me')).flush(ME);
    await login;

    session.setProfile({ id: 'u1', email: 'ana@example.com', displayName: 'Ana M.' });

    expect(session.user()?.displayName).toBe('Ana M.');
  });

  async function signIn(): Promise<void> {
    const login = session.login('ana@example.com', 'a long enough password');
    (await request('/api/v1/auth/login')).flush({ accessToken: 't1' });
    (await request('/api/v1/me')).flush(ME);
    await login;
  }

  it('expire keeps the fragment of the page out of the returnUrl, and forgets the invitation token', async () => {
    await signIn();
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/invitations/accept#token=oit_secret');
    TestBed.inject(InvitationToken).keep('oit_secret');

    session.expire();
    await vi.waitFor(() => expect(router.url).toContain('/login'));

    expect(router.url).toBe('/login?returnUrl=%2Finvitations%2Faccept');
    expect(TestBed.inject(InvitationToken).token).toBeNull();
  });

  it('logout forgets the invitation token unless it is told to keep it', async () => {
    const store = TestBed.inject(InvitationToken);
    await signIn();
    store.keep('oit_a');
    const first = session.logout();
    (await request('/api/v1/auth/logout')).flush(null, { status: 204, statusText: 'No Content' });
    await first;
    expect(store.token).toBeNull();

    await signIn();
    store.keep('oit_b');
    const second = session.logout('/login', { keepInvitationToken: true });
    (await request('/api/v1/auth/logout')).flush(null, { status: 204, statusText: 'No Content' });
    await second;
    expect(store.token).toBe('oit_b');
  });
});

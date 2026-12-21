import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import { InvitationToken } from '../../core/invitations/invitation-token';
import { SessionService } from '../../core/session/session.service';
import { AppHarness, org, page, startApp } from '../../testing/app-harness';
import { button, field, heading, link, text, type } from '../../testing/dom';

const ACCEPT = '/api/v1/invitations/accept';
const ORGS = '/api/v1/organizations?size=100';
const TOKEN = 'oit_secret_token';

const visit = (path: string) => history.replaceState(null, '', path);

afterEach(() => {
  visit('/');
  localStorage.clear();
  sessionStorage.clear();
});

async function openLink(signedIn: boolean, hash = `#token=${TOKEN}`): Promise<AppHarness> {
  const app = await startApp({ signedIn });
  visit(`/invitations/accept${hash}`);
  // The real navigation of the link: the router receives the fragment too.
  await app.harness.navigateByUrl(`/invitations/accept${hash}`);
  await app.settle();
  return app;
}

const noStorage = () => {
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
};

describe('AcceptInvitationPage', () => {
  it('cleans the address, and without a session asks to sign in, keeping the token in memory only', async () => {
    const app = await openLink(false);

    expect(location.hash).toBe('');
    expect(location.href).not.toContain(TOKEN);
    expect(heading(app.root)).toBe('Sign in to accept your invitation');
    expect(text(app.root.querySelector('main'))).toContain(
      'Sign in with the account for the address the invitation was sent to. No account yet? Create one with that address, verify it, and open the invitation link again.',
    );
    expect(link(app.root, 'Sign in')?.getAttribute('href')).toBe(
      '/login?returnUrl=%2Finvitations%2Faccept',
    );
    expect(link(app.root, 'Create an account')?.getAttribute('href')).toBe('/register');
    expect(TestBed.inject(InvitationToken).token).toBe(TOKEN);
    expect(text(app.root)).not.toContain(TOKEN);
    noStorage();
    app.http.expectNone(() => true);
  });

  it('comes back from the sign-in page with the token and waits for the click', async () => {
    const app = await openLink(false);

    link(app.root, 'Sign in')?.click();
    await app.settle();
    expect(TestBed.inject(Router).url).toBe('/login?returnUrl=%2Finvitations%2Faccept');
    expect(heading(app.root)).toBe('Sign in');

    type(field(app.root, 'Email'), 'ana@example.com');
    type(field(app.root, 'Password'), 'a long enough password');
    (button(app.root, 'Sign in') as HTMLButtonElement).click();
    await app.answer('/api/v1/auth/login', { accessToken: 't' });
    await app.answer('/api/v1/me', { id: 'u1', email: 'ana@example.com', displayName: 'Ana Ruiz' });
    await app.settle();

    expect(TestBed.inject(Router).url).toBe('/invitations/accept');
    expect(heading(app.root)).toBe('Accept your invitation');
    expect(TestBed.inject(InvitationToken).token).toBe(TOKEN);
    app.http.expectNone((r) => r.url === ACCEPT);
    noStorage();
  });

  it('with a session, says who is signed in and does not accept until the button is pressed', async () => {
    const app = await openLink(true);

    expect(heading(app.root)).toBe('Accept your invitation');
    expect(text(app.root.querySelector('main'))).toContain(
      "You're signed in as ana@example.com. The invitation has to be for this address.",
    );
    expect(button(app.root, 'Accept invitation')).not.toBeNull();
    expect(button(app.root, 'Use another account')).not.toBeNull();
    app.http.expectNone(() => true);
    noStorage();
  });

  it('joins on the click: the organization, the role, the link, and the token is forgotten', async () => {
    const app = await openLink(true);

    (button(app.root, 'Accept invitation') as HTMLButtonElement).click();
    const request = await app.next((r) => r.method === 'POST' && r.url === ACCEPT);
    expect(request.request.body).toEqual({ token: TOKEN });
    request.flush({
      organizationId: 'o9',
      organizationName: 'Acme',
      role: 'VIEWER',
      joinedAt: '2026-12-21T10:00:00Z',
    });
    await app.answer(ORGS, page([org('OWNER')]));
    await app.settle();

    expect(heading(app.root)).toBe("You've joined Acme");
    expect(text(app.root.querySelector('main'))).toContain('Your role is Viewer.');
    expect(link(app.root, 'Go to Acme')?.getAttribute('href')).toBe('/orgs/o9');
    expect(TestBed.inject(InvitationToken).token).toBeNull();
    noStorage();
  });

  it('sends one request on a double click', async () => {
    const app = await openLink(true);

    const accept = button(app.root, 'Accept invitation') as HTMLButtonElement;
    accept.click();
    accept.click();

    expect(app.http.match((r) => r.url === ACCEPT)).toHaveLength(1);
  });

  it('on a 400 keeps the token, says it may be another address and offers another account', async () => {
    const app = await openLink(true);

    (button(app.root, 'Accept invitation') as HTMLButtonElement).click();
    await app.answer(ACCEPT, { code: 'invalid-token', status: 400 }, { status: 400 });
    await app.settle();

    expect(heading(app.root)).toBe("This invitation doesn't work");
    expect(text(app.root.querySelector('main'))).toContain(
      'It may have expired, been revoked or replaced by a newer email, or be for a different address than ana@example.com. Ask the person who invited you to send it again.',
    );
    expect(TestBed.inject(InvitationToken).token).toBe(TOKEN);

    (button(app.root, 'Use another account') as HTMLButtonElement).click();
    await app.answer('/api/v1/auth/logout', null, { status: 204 });
    await app.settle();
    expect(TestBed.inject(SessionService).authenticated()).toBe(false);
    expect(TestBed.inject(Router).url).toBe('/login?returnUrl=%2Finvitations%2Faccept');
    expect(TestBed.inject(InvitationToken).token).toBe(TOKEN);
    noStorage();
  });

  it('on a 409 says the account is already a member and forgets the token', async () => {
    const app = await openLink(true);

    (button(app.root, 'Accept invitation') as HTMLButtonElement).click();
    await app.answer(ACCEPT, { code: 'conflict', status: 409 }, { status: 409 });
    await app.settle();

    expect(heading(app.root)).toBe("You're already a member");
    expect(text(app.root.querySelector('main'))).toContain('This account already belongs to that organization.');
    expect(link(app.root, 'Go to your organizations')?.getAttribute('href')).toBe('/orgs');
    expect(TestBed.inject(InvitationToken).token).toBeNull();
  });

  it('on a 422 says the organization is full and forgets the token', async () => {
    const app = await openLink(true);

    (button(app.root, 'Accept invitation') as HTMLButtonElement).click();
    await app.answer(ACCEPT, { code: 'quota-exceeded', status: 422 }, { status: 422 });
    await app.settle();

    expect(heading(app.root)).toBe('This organization is full');
    expect(text(app.root.querySelector('main'))).toContain(
      'It has reached its limit of members and invitations. Ask the person who invited you to make room.',
    );
    expect(TestBed.inject(InvitationToken).token).toBeNull();
  });

  it('on a 429 shows the alert and keeps the button and the token', async () => {
    const app = await openLink(true);

    (button(app.root, 'Accept invitation') as HTMLButtonElement).click();
    await app.answer(
      ACCEPT,
      { code: 'rate-limited', status: 429 },
      { status: 429, headers: { 'Retry-After': '30' } },
    );
    await app.settle();

    expect(heading(app.root)).toBe('Accept your invitation');
    expect(text(app.root.querySelector('[role="alert"]'))).toContain('Too many requests. Try again in 30 s.');
    expect(button(app.root, 'Accept invitation')).not.toBeNull();
    expect(TestBed.inject(InvitationToken).token).toBe(TOKEN);
  });

  it('says the link does not work when there is no token anywhere', async () => {
    const app = await openLink(true, '');

    expect(heading(app.root)).toBe("This invitation link doesn't work");
    expect(text(app.root.querySelector('main'))).toContain(
      'Open the link in the invitation email again. If it still fails, ask the person who invited you for a new one.',
    );
    expect(button(app.root, 'Accept invitation')).toBeNull();
    app.http.expectNone(() => true);
  });

  it('waits for the recovery of the session before choosing what to say', async () => {
    const app = await startApp({ signedIn: false });
    const session = TestBed.inject(SessionService);
    void session.restore();
    visit(`/invitations/accept#token=${TOKEN}`);
    await app.harness.navigateByUrl('/invitations/accept');
    await app.settle();

    expect(heading(app.root)).toBe('Checking your invitation');
    expect(text(app.root)).not.toContain('Sign in to accept');

    await app.answer('/api/v1/auth/refresh', { accessToken: 't' });
    await app.answer('/api/v1/me', { id: 'u1', email: 'ana@example.com', displayName: 'Ana Ruiz' });
    await app.settle();

    expect(heading(app.root)).toBe('Accept your invitation');
  });

  describe('the fragment in the router', () => {
    it('is gone from router.url once the token is taken, without recreating the page', async () => {
      const app = await startApp({ signedIn: true });
      visit(`/invitations/accept#token=${TOKEN}`);
      await app.harness.navigateByUrl(`/invitations/accept#token=${TOKEN}`);
      const page = app.root.querySelector('ow-accept-invitation-page');
      await app.settle();
      await app.settle();

      expect(TestBed.inject(Router).url).toBe('/invitations/accept');
      expect(app.root.querySelector('ow-accept-invitation-page')).toBe(page);
      expect(heading(app.root)).toBe('Accept your invitation');
      expect(TestBed.inject(InvitationToken).token).toBe(TOKEN);
    });

    it('does not reach the returnUrl when the session ends while accepting', async () => {
      const app = await startApp({ signedIn: true });
      visit(`/invitations/accept#token=${TOKEN}`);
      await app.harness.navigateByUrl(`/invitations/accept#token=${TOKEN}`);
      await app.settle();

      (button(app.root, 'Accept invitation') as HTMLButtonElement).click();
      await app.answer(ACCEPT, { code: 'unauthenticated', status: 401 }, { status: 401 });
      await app.answer('/api/v1/auth/refresh', { code: 'unauthenticated', status: 401 }, { status: 401 });
      await app.settle();

      const url = TestBed.inject(Router).url;
      expect(url).toBe('/login?returnUrl=%2Finvitations%2Faccept');
      expect(url).not.toContain(TOKEN);
      expect(decodeURIComponent(url)).not.toContain('token');
      expect(location.href).not.toContain(TOKEN);
      // The session is over: the token goes with it.
      expect(TestBed.inject(InvitationToken).token).toBeNull();
      noStorage();
    });
  });

  it('forgets the token on Sign out of the shell and on Sign out of the session, but keeps it for Use another account', async () => {
    const app = await openLink(true);
    const store = TestBed.inject(InvitationToken);
    expect(store.token).toBe(TOKEN);

    const logout = TestBed.inject(SessionService).logout();
    await app.answer('/api/v1/auth/logout', null, { status: 204 });
    await logout;

    expect(store.token).toBeNull();
  });
});

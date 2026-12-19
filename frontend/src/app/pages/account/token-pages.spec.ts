import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { button, field, heading, link, settle, text, type } from '../../testing/dom';
import { ResetPasswordPage } from './reset-password-page';
import { VerifyEmailPage } from './verify-email-page';

/** What the address looked like when each API call left, to prove the fragment was gone by then. */
const seen: { url: string; href: string }[] = [];

function configure(): HttpTestingController {
  seen.length = 0;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideHttpClient(
        withInterceptors([
          (request, next) => {
            seen.push({ url: request.url, href: location.href });
            return next(request);
          },
        ]),
      ),
      provideHttpClientTesting(),
    ],
  });
  return TestBed.inject(HttpTestingController);
}

function visit(path: string): void {
  history.replaceState(null, '', path);
}

afterEach(() => {
  visit('/');
  localStorage.clear();
  sessionStorage.clear();
});

describe('VerifyEmailPage', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    http = configure();
  });

  afterEach(() => http.verify());

  it('reads the token from the fragment, clears the address before calling the API and shows success', async () => {
    visit('/verify-email#token=ovt_secret');
    const fixture = TestBed.createComponent(VerifyEmailPage);
    const root = fixture.nativeElement as HTMLElement;

    const call = http.expectOne('/api/v1/auth/verify-email');
    expect(call.request.method).toBe('POST');
    expect(call.request.body).toEqual({ token: 'ovt_secret' });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.href).not.toContain('#');
    expect(seen[0]?.href).not.toContain('ovt_secret');
    expect(location.hash).toBe('');
    expect(location.pathname).toBe('/verify-email');
    await settle(fixture);
    expect(heading(root)).toBe('Verifying your email');

    call.flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);

    expect(heading(root)).toBe('Email verified');
    expect(link(root, 'Sign in')?.getAttribute('href')).toBe('/login');
    expect(text(root)).not.toContain('ovt_secret');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('keeps the rest of the address (path and query) and drops only the fragment', () => {
    visit('/verify-email?from=mail#token=ovt_x');
    TestBed.createComponent(VerifyEmailPage);

    http.expectOne('/api/v1/auth/verify-email');
    expect(location.pathname + location.search + location.hash).toBe('/verify-email?from=mail');
  });

  it('says the link is not valid when the API answers 400 invalid-token', async () => {
    visit('/verify-email#token=ovt_old');
    const fixture = TestBed.createComponent(VerifyEmailPage);

    http
      .expectOne('/api/v1/auth/verify-email')
      .flush({ code: 'invalid-token', status: 400 }, { status: 400, statusText: 'Bad Request' });
    await settle(fixture);

    expect(heading(fixture.nativeElement)).toBe('This link is not valid');
    expect(link(fixture.nativeElement, 'Sign in')).not.toBeNull();
  });

  it('says the link is not valid, without calling the API, when there is no token', async () => {
    visit('/verify-email');
    const fixture = TestBed.createComponent(VerifyEmailPage);
    await settle(fixture);

    expect(heading(fixture.nativeElement)).toBe('This link is not valid');
    http.expectNone('/api/v1/auth/verify-email');
  });

  it('asks to open the link again when the failure is not about the token', async () => {
    visit('/verify-email#token=ovt_x');
    const fixture = TestBed.createComponent(VerifyEmailPage);

    http
      .expectOne('/api/v1/auth/verify-email')
      .flush({ code: 'rate-limited', status: 429 }, { status: 429, statusText: 'Too Many' });
    await settle(fixture);

    const root = fixture.nativeElement as HTMLElement;
    expect(heading(root)).toBe('We could not verify your email');
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    expect(text(root)).toContain('Open the link in your email again');
  });
});

describe('ResetPasswordPage', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    http = configure();
  });

  afterEach(() => http.verify());

  async function open(hash = '#token=ort_secret') {
    visit(`/reset-password${hash}`);
    const fixture = TestBed.createComponent(ResetPasswordPage);
    await settle(fixture);
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  it('clears the fragment as soon as it loads, before any request', async () => {
    const { root } = await open();

    expect(location.hash).toBe('');
    expect(location.href).not.toContain('ort_secret');
    expect(seen).toHaveLength(0);
    expect(heading(root)).toBe('Choose a new password');
    expect(field(root, 'New password')).not.toBeNull();
    expect(button(root, 'Set new password')).not.toBeNull();
  });

  it('does not send a password that fails the 12-character rule', async () => {
    const { fixture, root } = await open();

    type(field(root, 'New password'), 'short');
    button(root, 'Set new password')?.click();
    await settle(fixture);

    http.expectNone('/api/v1/auth/password-reset/confirm');
    expect(text(root)).toContain('Use at least 12 characters.');
    expect(field(root, 'New password')?.getAttribute('aria-invalid')).toBe('true');
  });

  it('sends token and new password, shows success and never stores the token', async () => {
    const { fixture, root } = await open();

    type(field(root, 'New password'), 'a long enough passphrase');
    button(root, 'Set new password')?.click();
    await settle(fixture);

    const call = http.expectOne('/api/v1/auth/password-reset/confirm');
    expect(call.request.body).toEqual({
      token: 'ort_secret',
      newPassword: 'a long enough passphrase',
    });
    expect(seen[0]?.href).not.toContain('#');
    call.flush(null, { status: 204, statusText: 'No Content' });
    await settle(fixture);

    expect(heading(root)).toBe('Password updated');
    expect(link(root, 'Sign in')?.getAttribute('href')).toBe('/login');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(text(root)).not.toContain('ort_secret');
  });

  it('shows the common-password error next to the field and lets the user try again with the same token', async () => {
    const { fixture, root } = await open();

    type(field(root, 'New password'), 'password1234');
    button(root, 'Set new password')?.click();
    await settle(fixture);
    http.expectOne('/api/v1/auth/password-reset/confirm').flush(
      {
        code: 'validation-error',
        status: 400,
        errors: [{ field: 'newPassword', code: 'common-password', message: 'too common' }],
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await settle(fixture);

    expect(text(root)).toContain('That password is too common.');
    expect(heading(root)).toBe('Choose a new password');

    type(field(root, 'New password'), 'something far less common 7');
    button(root, 'Set new password')?.click();
    await settle(fixture);
    const retry = http.expectOne('/api/v1/auth/password-reset/confirm');
    expect((retry.request.body as { token: string }).token).toBe('ort_secret');
    retry.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('says the link is not valid when the API answers 400 invalid-token', async () => {
    const { fixture, root } = await open();

    type(field(root, 'New password'), 'a long enough passphrase');
    button(root, 'Set new password')?.click();
    await settle(fixture);
    http
      .expectOne('/api/v1/auth/password-reset/confirm')
      .flush({ code: 'invalid-token', status: 400 }, { status: 400, statusText: 'Bad Request' });
    await settle(fixture);

    expect(heading(root)).toBe('This link is not valid');
    expect(link(root, 'Request a new link')?.getAttribute('href')).toBe('/forgot-password');
  });

  it('says the link is not valid when there is no token', async () => {
    const { root } = await open('');

    expect(heading(root)).toBe('This link is not valid');
    expect(vi.isMockFunction(history.replaceState)).toBe(false);
  });
});

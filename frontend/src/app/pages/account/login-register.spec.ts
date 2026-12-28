import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authInterceptor } from '../../core/session/auth.interceptor';
import { SessionService } from '../../core/session/session.service';
import { button, field, heading, link, settle, text, type } from '../../testing/dom';
import { LoginPage } from './login-page';
import { RegisterPage } from './register-page';

@Component({ template: '<p>app</p>' })
class Blank {}

describe('account forms', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'login', component: LoginPage },
          { path: 'register', component: RegisterPage },
          { path: '**', component: Blank },
        ]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => http.verify());

  describe('LoginPage', () => {
    async function open(returnUrl?: string) {
      const url = returnUrl ? `/login?returnUrl=${encodeURIComponent(returnUrl)}` : '/login';
      await harness.navigateByUrl(url, LoginPage);
      return harness.routeNativeElement as HTMLElement;
    }

    async function submit(root: HTMLElement, email = 'ana@example.com', password = 'whatever') {
      type(field(root, 'Email'), email);
      type(field(root, 'Password'), password);
      button(root, 'Sign in')?.click();
      await settle(harness.fixture);
    }

    async function signInOk(root: HTMLElement) {
      await submit(root);
      http.expectOne('/api/v1/auth/login').flush({ accessToken: 'tok' });
      await settle(harness.fixture);
      http.expectOne('/api/v1/me').flush({ id: 'u', email: 'ana@example.com', displayName: 'Ana' });
      await settle(harness.fixture);
    }

    it('has the heading, the labelled fields, the button and the two links', async () => {
      const root = await open();

      expect(heading(root)).toBe('Sign in');
      expect(field(root, 'Email')).not.toBeNull();
      expect(field(root, 'Password')?.getAttribute('type')).toBe('password');
      expect(button(root, 'Sign in')?.getAttribute('type')).toBe('submit');
      expect(link(root, 'Forgot password?')?.getAttribute('href')).toBe('/forgot-password');
      expect(link(root, 'Create an account')?.getAttribute('href')).toBe('/register');
      expect(root.querySelector('main')?.id).toBe('content');
    });

    it('has exactly one control whose label contains "Password" (the toggle is named differently)', async () => {
      const root = await open();

      const named = Array.from(root.querySelectorAll('input, button')).filter((el) =>
        /password/i.test(el.getAttribute('aria-label') ?? ''),
      );
      expect(named).toHaveLength(0);
      expect(button(root, 'Show characters')).not.toBeNull();
    });

    it('shows and hides the characters of the password', async () => {
      const root = await open();

      button(root, 'Show characters')?.click();
      await settle(harness.fixture);
      expect(field(root, 'Password')?.getAttribute('type')).toBe('text');
      expect(button(root, 'Hide characters')?.getAttribute('aria-pressed')).toBe('true');
    });

    it('does not call the API with empty fields and marks them invalid', async () => {
      const root = await open();

      button(root, 'Sign in')?.click();
      await settle(harness.fixture);

      http.expectNone('/api/v1/auth/login');
      expect(text(root)).toContain('Enter your email.');
      expect(text(root)).toContain('Enter your password.');
      expect(field(root, 'Email')?.getAttribute('aria-invalid')).toBe('true');
    });

    it('shows invalid credentials in a role=alert element on 401', async () => {
      const root = await open();

      await submit(root);
      http
        .expectOne('/api/v1/auth/login')
        .flush(
          { code: 'invalid-credentials', status: 401 },
          { status: 401, statusText: 'Unauthorized' },
        );
      await settle(harness.fixture);

      expect(text(root.querySelector('[role="alert"]'))).toContain('Incorrect email or password.');
      expect(button(root, 'Resend verification email')).toBeNull();
    });

    it('offers to resend the verification email on 403 email-not-verified, and says it was sent', async () => {
      const root = await open();

      await submit(root, 'ana@example.com');
      http
        .expectOne('/api/v1/auth/login')
        .flush(
          { code: 'email-not-verified', status: 403 },
          { status: 403, statusText: 'Forbidden' },
        );
      await settle(harness.fixture);
      expect(root.querySelector('[role="alert"]')).not.toBeNull();

      button(root, 'Resend verification email')?.click();
      await settle(harness.fixture);
      const resend = http.expectOne('/api/v1/auth/verify-email/resend');
      expect(resend.request.body).toEqual({ email: 'ana@example.com' });
      resend.flush(null, { status: 202, statusText: 'Accepted' });
      await settle(harness.fixture);

      expect(text(root.querySelector('[role="status"]'))).toContain('we have sent a new link');
      expect(button(root, 'Resend verification email')).toBeNull();
    });

    it('tells the user to wait on 429', async () => {
      const root = await open();

      await submit(root);
      http
        .expectOne('/api/v1/auth/login')
        .flush(
          { code: 'rate-limited', status: 429 },
          { status: 429, statusText: 'Too Many Requests' },
        );
      await settle(harness.fixture);

      expect(text(root.querySelector('[role="alert"]'))).toContain('Too many attempts');
    });

    it('goes to the home page after signing in', async () => {
      const root = await open();

      await signInOk(root);

      expect(TestBed.inject(Router).url).toBe('/');
      expect(TestBed.inject(SessionService).authenticated()).toBe(true);
    });

    it('goes to an internal returnUrl after signing in', async () => {
      const root = await open('/orgs/1/incidents');

      await signInOk(root);

      expect(TestBed.inject(Router).url).toBe('/orgs/1/incidents');
    });

    it.each(['//evil.com', '/\\evil.com', 'https://evil.com', 'javascript:alert(1)'])(
      'ignores the unsafe returnUrl %s',
      async (unsafe) => {
        const root = await open(unsafe);

        await signInOk(root);

        expect(TestBed.inject(Router).url).toBe('/');
      },
    );
  });

  describe('RegisterPage', () => {
    async function open() {
      await harness.navigateByUrl('/register', RegisterPage);
      return harness.routeNativeElement as HTMLElement;
    }

    function fill(root: HTMLElement, password: string) {
      type(field(root, 'Name'), 'Ana Ruiz');
      type(field(root, 'Email'), 'ana@example.com');
      type(field(root, 'Password'), password);
      button(root, 'Create account')?.click();
    }

    it('has the heading, the three fields and the button', async () => {
      const root = await open();

      expect(heading(root)).toBe('Create your account');
      expect(field(root, 'Name')).not.toBeNull();
      expect(field(root, 'Email')).not.toBeNull();
      expect(field(root, 'Password')).not.toBeNull();
      expect(button(root, 'Create account')).not.toBeNull();
    });

    it('rejects a password under 12 characters in the client, without calling the API', async () => {
      const root = await open();

      fill(root, 'elevenchars');
      await settle(harness.fixture);

      http.expectNone('/api/v1/auth/register');
      expect(text(root)).toContain('Use at least 12 characters.');
      expect(field(root, 'Password')?.getAttribute('aria-invalid')).toBe('true');
      expect(field(root, 'Password')?.getAttribute('aria-describedby')).toContain('error');
    });

    it('accepts 12 characters, sends the form and shows the neutral confirmation', async () => {
      const root = await open();

      fill(root, 'twelve chars');
      await settle(harness.fixture);

      const call = http.expectOne('/api/v1/auth/register');
      expect(call.request.body).toEqual({
        displayName: 'Ana Ruiz',
        email: 'ana@example.com',
        password: 'twelve chars',
      });
      expect(call.request.headers.has('Authorization')).toBe(false);
      call.flush(null, { status: 202, statusText: 'Accepted' });
      await settle(harness.fixture);

      expect(heading(root)).toBe('Check your email');
      expect(text(root)).toContain("If the address can be registered, we've sent a link");
      expect(text(root)).not.toMatch(/already|exists|taken/i);
    });

    it('shows the common-password error next to the password field', async () => {
      const root = await open();

      fill(root, 'password1234');
      await settle(harness.fixture);
      http.expectOne('/api/v1/auth/register').flush(
        {
          code: 'validation-error',
          status: 400,
          errors: [{ field: 'password', code: 'common-password', message: 'too common' }],
        },
        { status: 400, statusText: 'Bad Request' },
      );
      await settle(harness.fixture);

      expect(heading(root)).toBe('Create your account');
      expect(text(root)).toContain('That password is too common.');
      expect(field(root, 'Password')?.getAttribute('aria-invalid')).toBe('true');
    });

    it('replaces the form with the closed state on a 403 registration-closed', async () => {
      const root = await open();

      fill(root, 'twelve chars');
      await settle(harness.fixture);
      http.expectOne('/api/v1/auth/register').flush(
        { code: 'registration-closed', status: 403, requestId: 'req-closed' },
        { status: 403, statusText: 'Forbidden' },
      );
      await settle(harness.fixture);

      const title = root.querySelector('h1');
      expect(heading(root)).toBe('Registration is closed');
      expect(document.activeElement).toBe(title);
      expect(text(root)).toContain(
        'New accounts are not being created right now. If you already have an account, you can sign in.',
      );
      expect(link(root, 'Sign in')?.getAttribute('href')).toBe('/login');
      expect(root.querySelector('form')).toBeNull();
      expect(root.querySelector('input')).toBeNull();
      expect(root.querySelector('[role="alert"]')).toBeNull();
      expect(text(root)).not.toContain('req-closed');
    });

    it('does not keep the password once the registration is closed', async () => {
      const root = await open();

      fill(root, 'twelve chars');
      await settle(harness.fixture);
      http.expectOne('/api/v1/auth/register').flush(
        { code: 'registration-closed', status: 403 },
        { status: 403, statusText: 'Forbidden' },
      );
      await settle(harness.fixture);

      const page = harness.fixture.debugElement.query((el) => el.componentInstance instanceof RegisterPage)
        ?.componentInstance as { form: { getRawValue(): Record<string, string> } };
      expect(page.form.getRawValue()).toEqual({ displayName: '', email: '', password: '' });
    });

    it('keeps the form and shows the alert on any other 403', async () => {
      const root = await open();

      fill(root, 'twelve chars');
      await settle(harness.fixture);
      http.expectOne('/api/v1/auth/register').flush(
        { code: 'access-denied', status: 403, requestId: 'req-denied' },
        { status: 403, statusText: 'Forbidden' },
      );
      await settle(harness.fixture);

      expect(heading(root)).toBe('Create your account');
      expect(root.querySelector('form')).not.toBeNull();
      expect(text(root.querySelector('[role="alert"]'))).toContain(
        'You do not have permission to do that.',
      );
    });
  });
});

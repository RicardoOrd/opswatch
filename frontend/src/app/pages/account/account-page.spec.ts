import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { SessionService } from '../../core/session/session.service';
import { ToastService } from '../../core/toast/toast.service';
import { AppHarness, startApp } from '../../testing/app-harness';
import { button, byName, field, heading, text, type } from '../../testing/dom';

const ME = { id: 'u1', email: 'ana@example.com', displayName: 'Ana Ruiz', createdAt: '2026-09-28T10:00:00Z' };
const PASSWORD = '/api/v1/me/password';
const toasts = () => TestBed.inject(ToastService).toasts().map((toast) => toast.message);

async function open(): Promise<AppHarness> {
  const app = await startApp();
  const navigation = app.harness.navigateByUrl('/account');
  await app.answer('/api/v1/organizations?size=100', { items: [], page: {} });
  await navigation;
  await app.answer('/api/v1/me', ME, { headers: { ETag: '"4"' } });
  await app.settle();
  return app;
}

const save = (app: AppHarness) => (button(app.root, 'Save changes') as HTMLButtonElement).click();
const change = (app: AppHarness) => (button(app.root, 'Change password') as HTMLButtonElement).click();

describe('AccountPage', () => {
  it('shows the profile and the password, with the email as text', async () => {
    const app = await open();

    expect(heading(app.root)).toBe('Account');
    expect(Array.from(app.root.querySelectorAll('h2')).map((h) => text(h))).toEqual(['Profile', 'Password']);
    const profile = app.root.querySelector('[aria-labelledby="profile-heading"]') as HTMLElement;
    expect(text(profile)).toContain('ana@example.com');
    expect(text(profile)).toContain("Your email address can't be changed.");
    expect(profile.querySelector('input[type="email"]')).toBeNull();
    expect((field(app.root, 'Display name') as HTMLInputElement).value).toBe('Ana Ruiz');
    expect(text(app.root)).toContain('Changing it signs you out everywhere, this browser included.');
    expect((field(app.root, 'Current password') as HTMLInputElement).getAttribute('autocomplete')).toBe(
      'current-password',
    );
    const next = field(app.root, 'New password') as HTMLInputElement;
    expect(next.getAttribute('autocomplete')).toBe('new-password');
    expect(text(app.root)).toContain('At least 12 characters.');
  });

  it('is reachable from the user menu', async () => {
    const app = await open();
    (button(app.root, /account menu$/i) as HTMLButtonElement).click();
    await app.settle();

    expect(byName(app.root, '[role="menuitem"]', 'Account settings')?.getAttribute('href')).toBe('/account');
  });

  it('shows a skeleton while it loads, and an error with a retry', async () => {
    const app = await startApp();
    const navigation = app.harness.navigateByUrl('/account');
    await app.answer('/api/v1/organizations?size=100', { items: [], page: {} });
    await navigation;
    await app.settle();
    expect(app.root.querySelector('[aria-busy="true"] .skeleton')).not.toBeNull();

    await app.answer('/api/v1/me', { code: 'internal-error', requestId: 'r1', status: 500 }, { status: 500 });
    await app.settle();
    expect(app.root.querySelector('[role="alert"]')).not.toBeNull();
    (button(app.root, 'Try again') as HTMLButtonElement).click();
    await app.answer('/api/v1/me', ME, { headers: { ETag: '"4"' } });
    await app.settle();
    expect(field(app.root, 'Display name')).not.toBeNull();
  });

  describe('profile', () => {
    it('saves the name with If-Match, shows a toast and changes the user menu without a reload', async () => {
      const app = await open();
      type(field(app.root, 'Display name'), '  Ana Maria Ruiz ');
      save(app);
      const request = await app.next((r) => r.method === 'PATCH' && r.url === '/api/v1/me');
      expect(request.request.body).toEqual({ displayName: 'Ana Maria Ruiz' });
      expect(request.request.headers.get('If-Match')).toBe('"4"');
      request.flush({ ...ME, displayName: 'Ana Maria Ruiz' }, { headers: { ETag: '"5"' } });
      await app.settle();

      expect(toasts()).toEqual(['Profile saved']);
      expect(TestBed.inject(SessionService).user()?.displayName).toBe('Ana Maria Ruiz');
      expect(button(app.root, /account menu$/i)?.getAttribute('aria-label')).toBe(
        'Ana Maria Ruiz, account menu',
      );
      // The new ETag is the one the next save sends.
      type(field(app.root, 'Display name'), 'Ana M. Ruiz');
      save(app);
      const next = await app.next((r) => r.method === 'PATCH');
      expect(next.request.headers.get('If-Match')).toBe('"5"');
    });

    it('sends nothing when the name did not change, and checks it first', async () => {
      const app = await open();
      save(app);
      await app.settle();
      app.http.expectNone((r) => r.method === 'PATCH');

      type(field(app.root, 'Display name'), '   ');
      save(app);
      await app.settle();
      expect((field(app.root, 'Display name') as HTMLInputElement).getAttribute('aria-invalid')).toBe('true');
      expect(text(app.root.querySelector('.field-error'))).toContain('Enter your name.');

      type(field(app.root, 'Display name'), 'x'.repeat(101));
      save(app);
      await app.settle();
      expect(text(app.root.querySelector('.field-error'))).toContain('Use at most 100 characters.');
      app.http.expectNone((r) => r.method === 'PATCH');
    });

    it('marks the field a 400 names', async () => {
      const app = await open();
      type(field(app.root, 'Display name'), 'Ana M');
      save(app);
      await app.answer(
        (r) => r.method === 'PATCH',
        {
          code: 'validation-error',
          status: 400,
          errors: [{ field: 'displayName', code: 'invalid', message: 'That name has characters we do not allow.' }],
        },
        { status: 400 },
      );
      await app.settle();

      expect((field(app.root, 'Display name') as HTMLInputElement).getAttribute('aria-invalid')).toBe('true');
      expect(text(app.root)).toContain('That name has characters we do not allow.');
      expect(toasts()).toEqual([]);
    });

    for (const status of [412, 409]) {
      it(`offers to reload after a ${status}`, async () => {
        const app = await open();
        type(field(app.root, 'Display name'), 'Ana M');
        save(app);
        await app.answer(
          (r) => r.method === 'PATCH',
          { code: status === 412 ? 'precondition-failed' : 'concurrent-modification', status },
          { status },
        );
        await app.settle();
        expect(app.root.querySelector('[role="alert"]')).not.toBeNull();

        (button(app.root, 'Reload') as HTMLButtonElement).click();
        await app.answer('/api/v1/me', { ...ME, displayName: 'Ana Other' }, { headers: { ETag: '"6"' } });
        await app.settle();
        expect((field(app.root, 'Display name') as HTMLInputElement).value).toBe('Ana Other');
        expect(app.root.querySelector('[role="alert"]')).toBeNull();
      });
    }

    it('sends one request on a double click', async () => {
      const app = await open();
      type(field(app.root, 'Display name'), 'Ana M');
      const submit = button(app.root, 'Save changes') as HTMLButtonElement;
      submit.click();
      submit.click();

      expect(app.http.match((r) => r.method === 'PATCH')).toHaveLength(1);
    });
  });

  describe('password', () => {
    const fill = (app: AppHarness, current = 'the old passphrase', next = 'a brand new passphrase') => {
      type(field(app.root, 'Current password'), current);
      type(field(app.root, 'New password'), next);
    };

    it('forgets the local session and goes to the login with the notice, on a 204', async () => {
      const app = await open();
      fill(app);
      change(app);
      const request = await app.next((r) => r.method === 'POST' && r.url === PASSWORD);
      expect(request.request.body).toEqual({
        currentPassword: 'the old passphrase',
        newPassword: 'a brand new passphrase',
      });
      request.flush(null, { status: 204, statusText: 'No Content' });
      await app.settle();

      expect(TestBed.inject(SessionService).authenticated()).toBe(false);
      expect(TestBed.inject(Router).url).toBe('/login?reason=password-changed');
      expect(heading(app.root)).toBe('Sign in');
      expect(text(app.root.querySelector('[role="status"]'))).toBe(
        'Your password was changed. Sign in with the new one.',
      );
      app.http.expectNone((r) => r.url.includes('/auth/logout'));
    });

    it('marks Current password when it is not the current one', async () => {
      const app = await open();
      fill(app);
      change(app);
      await app.answer(
        PASSWORD,
        {
          code: 'validation-error',
          status: 400,
          errors: [{ field: 'currentPassword', code: 'incorrect-password' }],
        },
        { status: 400 },
      );
      await app.settle();

      const current = field(app.root, 'Current password') as HTMLInputElement;
      expect(current.getAttribute('aria-invalid')).toBe('true');
      expect(text(app.root.querySelector('.field-error'))).toContain("That isn't your current password.");
      expect(TestBed.inject(SessionService).authenticated()).toBe(true);
    });

    it('marks New password for the rules of the registration', async () => {
      const app = await open();
      fill(app, 'the old passphrase', 'password12345');
      change(app);
      await app.answer(
        PASSWORD,
        {
          code: 'validation-error',
          status: 400,
          errors: [{ field: 'newPassword', code: 'common-password' }],
        },
        { status: 400 },
      );
      await app.settle();

      expect((field(app.root, 'New password') as HTMLInputElement).getAttribute('aria-invalid')).toBe('true');
      expect(text(app.root)).toContain('That password is too common. Choose a different one.');
    });

    it('checks the fields before asking', async () => {
      const app = await open();
      change(app);
      await app.settle();
      expect(text(app.root)).toContain('Enter your current password.');
      expect(text(app.root)).toContain('Choose a new password.');

      fill(app, 'x', 'short');
      change(app);
      await app.settle();
      expect(text(app.root)).toContain('Use at least 12 characters.');
      app.http.expectNone((r) => r.url === PASSWORD);
    });

    it('says when to try again after a 429, and shows a 409 in an alert', async () => {
      const app = await open();
      fill(app);
      change(app);
      await app.answer(
        PASSWORD,
        { code: 'rate-limited', status: 429 },
        { status: 429, headers: { 'Retry-After': '600' } },
      );
      await app.settle();
      expect(text(app.root.querySelector('[role="alert"]'))).toContain('Too many requests. Try again in 10 min.');

      change(app);
      await app.answer(PASSWORD, { code: 'concurrent-modification', status: 409 }, { status: 409 });
      await app.settle();
      expect(text(app.root.querySelector('[role="alert"]'))).toContain('Someone else changed this');
      expect(TestBed.inject(SessionService).authenticated()).toBe(true);
    });

    it('sends one request on a double click', async () => {
      const app = await open();
      fill(app);
      const submit = button(app.root, 'Change password') as HTMLButtonElement;
      submit.click();
      submit.click();

      expect(app.http.match((r) => r.url === PASSWORD)).toHaveLength(1);
    });
  });

  it('puts the notice on the login only when it comes from a password change', async () => {
    const app = await startApp({ signedIn: false });

    await app.harness.navigateByUrl('/login');
    await app.settle();
    expect(app.root.querySelector('[role="status"]')).toBeNull();

    await app.harness.navigateByUrl('/login?reason=other');
    await app.settle();
    expect(app.root.querySelector('[role="status"]')).toBeNull();
  });
});

import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { ToastService } from '../../core/toast/toast.service';
import { AppHarness, Role, startApp } from '../../testing/app-harness';
import { button, field, heading, link, text, type } from '../../testing/dom';
import { invitation } from '../../testing/fixtures';

const toasts = () => TestBed.inject(ToastService).toasts().map((toast) => toast.message);

async function open(role: Role): Promise<AppHarness> {
  const app = await startApp();
  const navigation = app.harness.navigateByUrl('/orgs/o1/members/invite');
  await app.answerDirectory(role);
  await navigation;
  await app.settle();
  return app;
}

const roleNames = (app: AppHarness) =>
  Array.from(app.root.querySelectorAll('.role-name')).map((label) => text(label));

const isPost = (r: { method: string; url: string }) =>
  r.method === 'POST' && r.url === '/api/v1/organizations/o1/invitations';

describe('InvitePage', () => {
  it('shows the form, with Viewer chosen and the four roles for an owner', async () => {
    const app = await open('OWNER');

    expect(heading(app.root)).toBe('Invite someone');
    const crumbs = app.root.querySelector('nav[aria-label="Breadcrumb"]') as HTMLElement;
    expect(link(crumbs, 'Members')?.getAttribute('href')).toBe('/orgs/o1/members');
    const email = field(app.root, 'Email') as HTMLInputElement;
    expect(email.type).toBe('email');
    expect(email.getAttribute('autocomplete')).toBe('off');
    expect(roleNames(app)).toEqual(['Owner', 'Admin', 'Member', 'Viewer']);
    const nav = app.root.querySelector('nav[aria-label="Main"]') as HTMLElement;
    expect(link(nav, 'Members')?.getAttribute('aria-current')).toBe('page');
    expect((field(app.root, 'Viewer') as HTMLInputElement).checked).toBe(true);
    expect(text(app.root.querySelector('main'))).toContain(
      'We email them a link that works for 7 days. They join when they accept it, signed in with an account for this address.',
    );
    expect(text(app.root.querySelector('main'))).toContain('Everything, including deleting the organization');
    expect(button(app.root, 'Send invitation')).not.toBeNull();
    expect(link(app.root.querySelector('main') as HTMLElement, 'Cancel')?.getAttribute('href')).toBe(
      '/orgs/o1/members',
    );
  });

  it('offers an admin only Member and Viewer', async () => {
    const app = await open('ADMIN');

    expect(roleNames(app)).toEqual(['Member', 'Viewer']);
    expect((field(app.root, 'Viewer') as HTMLInputElement).checked).toBe(true);
  });

  for (const role of ['MEMBER', 'VIEWER'] as const) {
    it(`tells a ${role.toLowerCase()} they cannot invite, with no form and no calls`, async () => {
      const app = await open(role);

      expect(heading(app.root)).toBe("You can't invite people to this organization.");
      expect(app.root.querySelector('form')).toBeNull();
      expect(field(app.root, 'Email')).toBeNull();
      app.http.expectNone((r) => r.url.includes('/invitations'));
    });
  }

  it('sends the address and the chosen role, then shows a toast and goes back to the list', async () => {
    const app = await open('OWNER');

    type(field(app.root, 'Email'), '  Nora@Example.com ');
    field(app.root, 'Member')?.click();
    await app.settle();
    (button(app.root, 'Send invitation') as HTMLButtonElement).click();
    const request = await app.next(isPost);
    expect(request.request.body).toEqual({ email: 'Nora@Example.com', role: 'MEMBER' });
    request.flush(invitation({ role: 'MEMBER' }), {
      status: 201,
      statusText: 'Created',
      headers: { Location: '/api/v1/invitations/inv1' },
    });
    await app.settle();

    expect(toasts()).toEqual(['Invitation sent']);
    expect(TestBed.inject(Router).url).toBe('/orgs/o1/members');
  });

  it('sends the least privilege when the role was not touched', async () => {
    const app = await open('OWNER');

    type(field(app.root, 'Email'), 'nora@example.com');
    (button(app.root, 'Send invitation') as HTMLButtonElement).click();
    const request = await app.next(isPost);

    expect((request.request.body as { role: string }).role).toBe('VIEWER');
  });

  it('does not send an empty or malformed address', async () => {
    const app = await open('OWNER');

    (button(app.root, 'Send invitation') as HTMLButtonElement).click();
    await app.settle();
    expect(text(app.root.querySelector('.field-error'))).toContain('Enter an email address.');
    expect((field(app.root, 'Email') as HTMLInputElement).getAttribute('aria-invalid')).toBe('true');

    type(field(app.root, 'Email'), 'nora');
    (button(app.root, 'Send invitation') as HTMLButtonElement).click();
    await app.settle();
    expect(text(app.root.querySelector('.field-error'))).toContain('Enter a valid email address.');
    app.http.expectNone(isPost);
  });

  it('sends one request when the button is pressed twice', async () => {
    const app = await open('OWNER');

    type(field(app.root, 'Email'), 'nora@example.com');
    const send = button(app.root, 'Send invitation') as HTMLButtonElement;
    send.click();
    send.click();

    expect(app.http.match(isPost)).toHaveLength(1);
  });

  it('marks the field a 400 names, with aria-invalid and aria-describedby', async () => {
    const app = await open('OWNER');
    type(field(app.root, 'Email'), 'nora@example.com');
    (button(app.root, 'Send invitation') as HTMLButtonElement).click();
    await app.answer(
      isPost,
      {
        code: 'validation-error',
        status: 400,
        errors: [{ field: 'email', code: 'invalid', message: 'Not an address we can use.' }],
      },
      { status: 400 },
    );
    await app.settle();

    const email = field(app.root, 'Email') as HTMLInputElement;
    expect(email.getAttribute('aria-invalid')).toBe('true');
    const described = email.getAttribute('aria-describedby') ?? '';
    expect(text(app.root.querySelector(`#${described.split(' ').pop()}`))).toContain(
      'Not an address we can use.',
    );
    expect(toasts()).toEqual([]);
  });

  it('marks the role group when the API rejects the role', async () => {
    const app = await open('OWNER');
    type(field(app.root, 'Email'), 'nora@example.com');
    (button(app.root, 'Send invitation') as HTMLButtonElement).click();
    await app.answer(
      isPost,
      {
        code: 'validation-error',
        status: 400,
        errors: [{ field: 'role', code: 'invalid', message: 'Not a role.' }],
      },
      { status: 400 },
    );
    await app.settle();

    const group = app.root.querySelector('fieldset') as HTMLElement;
    expect(group.getAttribute('aria-invalid')).toBe('true');
    expect(text(app.root.querySelector(`#${group.getAttribute('aria-describedby')}`))).toContain(
      'Not a role.',
    );
  });

  it('drops the error of the role when another role is chosen', async () => {
    const app = await open('OWNER');
    type(field(app.root, 'Email'), 'nora@example.com');
    (button(app.root, 'Send invitation') as HTMLButtonElement).click();
    await app.answer(
      isPost,
      { code: 'validation-error', status: 400, errors: [{ field: 'role', code: 'invalid', message: 'Not a role.' }] },
      { status: 400 },
    );
    await app.settle();
    expect(app.root.querySelector('fieldset')?.getAttribute('aria-invalid')).toBe('true');

    field(app.root, 'Member')?.click();
    await app.settle();

    expect(app.root.querySelector('fieldset')?.getAttribute('aria-invalid')).toBeNull();
    expect(text(app.root.querySelector('fieldset'))).not.toContain('Not a role.');
  });

  it('marks Email with the detail of a 409', async () => {
    const app = await open('OWNER');
    type(field(app.root, 'Email'), 'nora@example.com');
    (button(app.root, 'Send invitation') as HTMLButtonElement).click();
    await app.answer(
      isPost,
      { code: 'conflict', status: 409, detail: 'That address already has an invitation.' },
      { status: 409 },
    );
    await app.settle();

    const email = field(app.root, 'Email') as HTMLInputElement;
    expect(email.getAttribute('aria-invalid')).toBe('true');
    expect(text(app.root.querySelector('.field-error'))).toContain('That address already has an invitation.');
    expect(app.root.querySelector('[role="alert"]')).toBeNull();
  });

  it('puts a 422 and a 429 in an alert, with the wait for the 429', async () => {
    const app = await open('OWNER');
    type(field(app.root, 'Email'), 'nora@example.com');
    (button(app.root, 'Send invitation') as HTMLButtonElement).click();
    await app.answer(isPost, { code: 'quota-exceeded', status: 422 }, { status: 422 });
    await app.settle();
    expect(text(app.root.querySelector('[role="alert"]'))).toContain(
      'You reached a limit of your account or organization.',
    );

    (button(app.root, 'Send invitation') as HTMLButtonElement).click();
    await app.answer(
      isPost,
      { code: 'rate-limited', status: 429 },
      { status: 429, headers: { 'Retry-After': '120' } },
    );
    await app.settle();
    expect(text(app.root.querySelector('[role="alert"]'))).toContain('Too many requests. Try again in 2 min.');
    expect(toasts()).toEqual([]);
  });
});

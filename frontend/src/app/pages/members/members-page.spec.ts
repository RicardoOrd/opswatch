import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { ToastService } from '../../core/toast/toast.service';
import { AppHarness, Role, org, page, startApp } from '../../testing/app-harness';
import { button, field, heading, link, text } from '../../testing/dom';
import { MEMBERS, invitation, member } from '../../testing/fixtures';

const MEMBERS_URL = '/api/v1/organizations/o1/members?size=100';
const INVITATIONS_URL = '/api/v1/organizations/o1/invitations?size=100';
const ORGS = '/api/v1/organizations?size=100';
const toasts = () => TestBed.inject(ToastService).toasts().map((toast) => toast.message);

/** Opens the page as `role` and answers the lists it asks for (the invitations only for who can manage them). */
async function open(
  role: Role,
  members: unknown[] = MEMBERS,
  invitations: unknown[] | null = [invitation()],
): Promise<AppHarness> {
  const app = await startApp();
  const navigation = app.harness.navigateByUrl('/orgs/o1/members');
  await app.answerDirectory(role);
  await navigation;
  await app.answer(MEMBERS_URL, page(members));
  if (role === 'OWNER' || role === 'ADMIN') {
    await app.answer(INVITATIONS_URL, page(invitations ?? []));
  } else {
    app.http.expectNone(INVITATIONS_URL);
  }
  await app.settle();
  return app;
}

const rowOf = (app: AppHarness, table: string, name: string): HTMLElement => {
  const rows = Array.from(
    (app.root.querySelector(`table[aria-label="${table}"]`) as HTMLElement).querySelectorAll('tbody tr'),
  ) as HTMLElement[];
  const found = rows.find((row) => text(row).includes(name));
  if (!found) throw new Error(`no row for ${name}`);
  return found;
};

const actionsOf = (row: HTMLElement): string[] =>
  Array.from(row.querySelectorAll('button')).map((b) => b.getAttribute('aria-label') ?? text(b));

describe('MembersPage', () => {
  it('lists the members and the invitations to an owner, with the link to invite', async () => {
    const app = await open('OWNER', MEMBERS, [
      invitation(),
      invitation({
        id: 'inv2',
        email: 'old@example.com',
        role: 'MEMBER',
        status: 'EXPIRED',
        invitedBy: 'gone',
        expiresAt: '2026-11-20T10:00:00Z',
      }),
    ]);

    expect(heading(app.root)).toBe('Members');
    expect(link(app.root.querySelector('main') as HTMLElement, 'Invite someone')?.getAttribute('href')).toBe(
      '/orgs/o1/members/invite',
    );
    const members = app.root.querySelector('table[aria-label="Members"]') as HTMLElement;
    expect(Array.from(members.querySelectorAll('thead th')).map((th) => text(th))).toEqual([
      'Name',
      'Email',
      'Role',
      'Joined',
      'Actions',
    ]);
    const first = Array.from(members.querySelectorAll('tbody tr')[0]?.querySelectorAll('td') ?? []).map((cell) =>
      text(cell),
    );
    expect(first.slice(0, 4)).toEqual(['Ana Ruiz (you)', 'ana@example.com', 'Owner', 'Nov 2, 2026']);
    expect(text(members.querySelectorAll('tbody tr')[1]?.querySelectorAll('td')[0])).toBe('Luis Vega');

    expect(text(app.root.querySelectorAll('h2')[1])).toBe('Invitations');
    const invitations = app.root.querySelector('table[aria-label="Invitations"]') as HTMLElement;
    expect(Array.from(invitations.querySelectorAll('thead th')).map((th) => text(th))).toEqual([
      'Email',
      'Role',
      'Status',
      'Invited by',
      'Expires',
      'Actions',
    ]);
    const cells = Array.from(invitations.querySelectorAll('tbody tr')).map((row) =>
      Array.from(row.querySelectorAll('td'))
        .slice(0, 5)
        .map((cell) => text(cell)),
    );
    expect(cells[0]).toEqual(['nora@example.com', 'Viewer', 'Pending', 'Ana Ruiz', 'Dec 17, 2026']);
    expect(cells[1]).toEqual(['old@example.com', 'Member', 'Expired', 'A former member', 'Nov 20, 2026']);
  });

  it('gives each row only the actions the role allows (an owner)', async () => {
    const app = await open('OWNER');

    expect(actionsOf(rowOf(app, 'Members', 'Ana Ruiz'))).toEqual([
      'Change role of Ana Ruiz',
      'Leave CharityLink',
    ]);
    for (const name of ['Luis Vega', 'Marta Soto', 'Iker Pons']) {
      expect(actionsOf(rowOf(app, 'Members', name))).toEqual([
        `Change role of ${name}`,
        `Remove ${name}`,
      ]);
    }
    expect(actionsOf(rowOf(app, 'Invitations', 'nora@example.com'))).toEqual([
      'Resend invitation to nora@example.com',
      'Revoke invitation to nora@example.com',
    ]);
  });

  it('keeps an admin away from owners and admins, in the members and in the invitations', async () => {
    const app = await open(
      'ADMIN',
      [
        member({ role: 'ADMIN' }),
        member({ userId: 'u2', displayName: 'Luis Vega', role: 'OWNER' }),
        member({ userId: 'u5', displayName: 'Pia Cano', role: 'ADMIN' }),
        member({ userId: 'u3', displayName: 'Marta Soto', role: 'MEMBER' }),
        member({ userId: 'u4', displayName: 'Iker Pons', role: 'VIEWER' }),
      ],
      [
        invitation({ id: 'a', email: 'owner@example.com', role: 'OWNER' }),
        invitation({ id: 'b', email: 'admin@example.com', role: 'ADMIN' }),
        invitation({ id: 'c', email: 'member@example.com', role: 'MEMBER' }),
        invitation({ id: 'd', email: 'viewer@example.com', role: 'VIEWER' }),
      ],
    );

    expect(actionsOf(rowOf(app, 'Members', 'Ana Ruiz'))).toEqual([
      'Change role of Ana Ruiz',
      'Leave CharityLink',
    ]);
    expect(actionsOf(rowOf(app, 'Members', 'Luis Vega'))).toEqual([]);
    expect(actionsOf(rowOf(app, 'Members', 'Pia Cano'))).toEqual([]);
    expect(actionsOf(rowOf(app, 'Members', 'Marta Soto'))).toEqual([
      'Change role of Marta Soto',
      'Remove Marta Soto',
    ]);
    expect(actionsOf(rowOf(app, 'Members', 'Iker Pons'))).toEqual([
      'Change role of Iker Pons',
      'Remove Iker Pons',
    ]);
    expect(actionsOf(rowOf(app, 'Invitations', 'owner@example.com'))).toEqual([]);
    expect(actionsOf(rowOf(app, 'Invitations', 'admin@example.com'))).toEqual([]);
    expect(actionsOf(rowOf(app, 'Invitations', 'member@example.com'))).toHaveLength(2);
    expect(actionsOf(rowOf(app, 'Invitations', 'viewer@example.com'))).toHaveLength(2);
  });

  it('shows a member no way to invite, no invitations and no calls for them', async () => {
    const app = await open('MEMBER', [member({ role: 'MEMBER' }), ...MEMBERS.slice(1)]);

    expect(link(app.root.querySelector('main') as HTMLElement, 'Invite someone')).toBeNull();
    expect(app.root.querySelector('table[aria-label="Invitations"]')).toBeNull();
    expect(Array.from(app.root.querySelectorAll('h2')).map((h) => text(h))).toEqual(['Members']);
    expect(actionsOf(rowOf(app, 'Members', 'Ana Ruiz'))).toEqual([
      'Change role of Ana Ruiz',
      'Leave CharityLink',
    ]);
    expect(actionsOf(rowOf(app, 'Members', 'Luis Vega'))).toEqual([]);
    expect(actionsOf(rowOf(app, 'Members', 'Marta Soto'))).toEqual([]);
    app.http.expectNone((request) => request.url.includes('/invitations'));
  });

  it('shows a viewer only the way out: no Change role, since there is no role below', async () => {
    const app = await open('VIEWER', [member({ role: 'VIEWER' }), ...MEMBERS.slice(1)]);

    expect(link(app.root.querySelector('main') as HTMLElement, 'Invite someone')).toBeNull();
    expect(app.root.querySelector('table[aria-label="Invitations"]')).toBeNull();
    expect(actionsOf(rowOf(app, 'Members', 'Ana Ruiz'))).toEqual(['Leave CharityLink']);
    expect(actionsOf(rowOf(app, 'Members', 'Iker Pons'))).toEqual([]);
    app.http.expectNone((request) => request.url.includes('/invitations'));
  });

  it('says there are no invitations', async () => {
    const app = await open('OWNER', MEMBERS, []);

    expect(text(app.root.querySelector('.invitations'))).toContain('No pending invitations.');
    expect(app.root.querySelector('table[aria-label="Invitations"]')).toBeNull();
  });

  it('shows a skeleton while loading and an error with a way to retry', async () => {
    const app = await startApp();
    const navigation = app.harness.navigateByUrl('/orgs/o1/members');
    await app.answerDirectory('OWNER');
    await navigation;
    await app.settle();
    expect(app.root.querySelector('[aria-busy="true"] .skeleton')).not.toBeNull();

    await app.answer(MEMBERS_URL, { code: 'internal-error', requestId: 'req-7' }, { status: 500 });
    await app.answer(INVITATIONS_URL, page([]));
    await app.settle();
    expect(app.root.querySelector('[role="alert"]')).not.toBeNull();

    button(app.root, 'Try again')?.click();
    await app.answer(MEMBERS_URL, page(MEMBERS));
    await app.answer(INVITATIONS_URL, page([]));
    await app.settle();
    expect(app.root.querySelector('[role="alert"]')).toBeNull();
    expect(app.root.querySelector('table[aria-label="Members"]')).not.toBeNull();
  });

  it('draws the name of a member as plain text', async () => {
    const hostile = '<img src=x onerror=alert(1)>';
    const app = await open('OWNER', [member(), member({ userId: 'u2', displayName: hostile, role: 'MEMBER' })]);

    expect(text(rowOf(app, 'Members', 'img'))).toContain(hostile);
    expect(app.root.querySelector('main img')).toBeNull();
  });

  describe('change role', () => {
    it('offers the roles but the current one, waits for a choice, and sends it with If-Match', async () => {
      const app = await open('OWNER');
      button(rowOf(app, 'Members', 'Marta Soto'), 'Change role of Marta Soto')?.click();
      await app.settle();

      const dialog = app.root.querySelector('dialog') as HTMLDialogElement;
      expect(text(dialog.querySelector('h2'))).toBe('Change role of Marta Soto');
      expect(Array.from(dialog.querySelectorAll('legend')).map((l) => text(l))).toEqual(['Role']);
      expect(Array.from(dialog.querySelectorAll('.role-name')).map((l) => text(l))).toEqual([
        'Owner',
        'Admin',
        'Viewer',
      ]);
      expect(text(dialog)).toContain('Manages projects, monitors, channels and members, and reads the audit log.');
      const confirm = button(dialog, 'Change role') as HTMLButtonElement;
      expect(confirm.disabled).toBe(true);

      field(dialog, 'Admin')?.click();
      await app.settle();
      expect(confirm.disabled).toBe(false);
      confirm.click();
      const request = await app.next((r) => r.method === 'PATCH' && r.url.endsWith('/members/u3'));
      expect(request.request.body).toEqual({ role: 'ADMIN' });
      expect(request.request.headers.get('If-Match')).toBe('"2"');
      request.flush(member({ userId: 'u3', role: 'ADMIN', version: 3 }));
      await app.answer(MEMBERS_URL, page(MEMBERS));
      await app.answer(INVITATIONS_URL, page([invitation()]));
      await app.settle();

      expect(app.root.querySelector('dialog')).toBeNull();
      expect(toasts()).toEqual(['Role changed']);
    });

    it('offers an admin only member and viewer, between the two', async () => {
      const app = await open('ADMIN', [member({ role: 'ADMIN' }), ...MEMBERS.slice(2)]);
      button(rowOf(app, 'Members', 'Marta Soto'), 'Change role of Marta Soto')?.click();
      await app.settle();

      const dialog = app.root.querySelector('dialog') as HTMLDialogElement;
      expect(Array.from(dialog.querySelectorAll('.role-name')).map((l) => text(l))).toEqual(['Viewer']);
    });

    it('offers only the roles below the own one, and reloads the organizations after it changes', async () => {
      const app = await open('OWNER');
      button(rowOf(app, 'Members', 'Ana Ruiz'), 'Change role of Ana Ruiz')?.click();
      await app.settle();

      const dialog = app.root.querySelector('dialog') as HTMLDialogElement;
      expect(Array.from(dialog.querySelectorAll('.role-name')).map((l) => text(l))).toEqual([
        'Admin',
        'Member',
        'Viewer',
      ]);
      field(dialog, 'Member')?.click();
      await app.settle();
      (button(dialog, 'Change role') as HTMLButtonElement).click();
      const request = await app.next((r) => r.method === 'PATCH' && r.url.endsWith('/members/u1'));
      request.flush(member({ role: 'MEMBER', version: 1 }));
      // The role of the user decides the tabs and the actions: the list of the shell comes first.
      await app.answer(ORGS, page([org('MEMBER')]));
      await app.answer(MEMBERS_URL, page([member({ role: 'MEMBER' }), ...MEMBERS.slice(1)]));
      await app.settle();

      expect(toasts()).toEqual(['Role changed']);
      expect(link(app.root.querySelector('main') as HTMLElement, 'Invite someone')).toBeNull();
      expect(app.root.querySelector('table[aria-label="Invitations"]')).toBeNull();
    });

    it('shows a 409 (the last owner) inside the dialog and keeps it open', async () => {
      const app = await open('OWNER', [member()]);
      button(rowOf(app, 'Members', 'Ana Ruiz'), 'Change role of Ana Ruiz')?.click();
      await app.settle();
      const dialog = app.root.querySelector('dialog') as HTMLDialogElement;
      field(dialog, 'Admin')?.click();
      await app.settle();
      (button(dialog, 'Change role') as HTMLButtonElement).click();
      await app.answer(
        (r) => r.method === 'PATCH',
        { code: 'business-rule-violation', requestId: 'req-9', status: 409 },
        { status: 409 },
      );
      await app.settle();

      expect(app.root.querySelector('dialog [role="alert"]')).not.toBeNull();
      expect(toasts()).toEqual([]);
    });

    it('offers to reload after a 412', async () => {
      const app = await open('OWNER');
      button(rowOf(app, 'Members', 'Marta Soto'), 'Change role of Marta Soto')?.click();
      await app.settle();
      const dialog = app.root.querySelector('dialog') as HTMLDialogElement;
      field(dialog, 'Viewer')?.click();
      await app.settle();
      (button(dialog, 'Change role') as HTMLButtonElement).click();
      await app.answer(
        (r) => r.method === 'PATCH',
        { code: 'precondition-failed', status: 412 },
        { status: 412 },
      );
      await app.settle();

      expect(app.root.querySelector('dialog [role="alert"]')).not.toBeNull();
      (button(app.root.querySelector('dialog') as HTMLElement, 'Reload') as HTMLButtonElement).click();
      await app.answer(MEMBERS_URL, page(MEMBERS));
      await app.answer(INVITATIONS_URL, page([]));
      await app.settle();
      expect(app.root.querySelector('dialog')).toBeNull();
    });

    it('sends one request when the button is pressed twice', async () => {
      const app = await open('OWNER');
      button(rowOf(app, 'Members', 'Marta Soto'), 'Change role of Marta Soto')?.click();
      await app.settle();
      const dialog = app.root.querySelector('dialog') as HTMLDialogElement;
      field(dialog, 'Viewer')?.click();
      await app.settle();
      const confirm = button(dialog, 'Change role') as HTMLButtonElement;
      confirm.click();
      confirm.click();

      const requests = app.http.match((r) => r.method === 'PATCH');
      expect(requests).toHaveLength(1);
    });

    it('closes with Cancel without calling the API', async () => {
      const app = await open('OWNER');
      button(rowOf(app, 'Members', 'Marta Soto'), 'Change role of Marta Soto')?.click();
      await app.settle();
      (button(app.root.querySelector('dialog') as HTMLElement, 'Cancel') as HTMLButtonElement).click();
      await app.settle();

      expect(app.root.querySelector('dialog')).toBeNull();
      app.http.expectNone((r) => r.method === 'PATCH');
    });
  });

  describe('remove', () => {
    it('asks first, removes with a DELETE, shows a toast and reloads', async () => {
      const app = await open('OWNER');
      button(rowOf(app, 'Members', 'Marta Soto'), 'Remove Marta Soto')?.click();
      await app.settle();

      const dialog = app.root.querySelector('dialog') as HTMLDialogElement;
      expect(text(dialog.querySelector('h2'))).toBe('Remove Marta Soto?');
      expect(text(dialog)).toContain(
        'They lose access to CharityLink at once. Invitations they sent are revoked.',
      );
      (button(dialog, 'Remove member') as HTMLButtonElement).click();
      await app.answer((r) => r.method === 'DELETE' && r.url.endsWith('/members/u3'), null, { status: 204 });
      await app.answer(MEMBERS_URL, page(MEMBERS.filter((m) => m.userId !== 'u3')));
      await app.answer(INVITATIONS_URL, page([]));
      await app.settle();

      expect(toasts()).toEqual(['Member removed']);
      expect(app.root.querySelector('dialog')).toBeNull();
      expect(text(app.root.querySelector('table[aria-label="Members"]'))).not.toContain('Marta Soto');
    });
  });

  describe('leave', () => {
    it('leaves the organization, reloads the organizations and goes to the start page', async () => {
      const app = await open('OWNER');
      button(rowOf(app, 'Members', 'Ana Ruiz'), 'Leave CharityLink')?.click();
      await app.settle();

      const dialog = app.root.querySelector('dialog') as HTMLDialogElement;
      expect(text(dialog.querySelector('h2'))).toBe('Leave CharityLink?');
      expect(text(dialog)).toContain(
        'You lose access at once. To come back, someone has to invite you again.',
      );
      (button(dialog, 'Leave organization') as HTMLButtonElement).click();
      await app.answer((r) => r.method === 'DELETE' && r.url.endsWith('/members/u1'), null, { status: 204 });
      await app.answer(ORGS, page([]));
      await app.settle();

      expect(toasts()).toEqual(['You left CharityLink']);
      expect(TestBed.inject(Router).url).toBe('/');
    });

    it('shows a 409 (the only owner) inside the dialog and stays', async () => {
      const app = await open('OWNER', [member()]);
      button(rowOf(app, 'Members', 'Ana Ruiz'), 'Leave CharityLink')?.click();
      await app.settle();
      (button(app.root.querySelector('dialog') as HTMLElement, 'Leave organization') as HTMLButtonElement).click();
      await app.answer(
        (r) => r.method === 'DELETE',
        { code: 'business-rule-violation', requestId: 'req-3', status: 409 },
        { status: 409 },
      );
      await app.settle();

      expect(app.root.querySelector('dialog [role="alert"]')).not.toBeNull();
      expect(TestBed.inject(Router).url).toBe('/orgs/o1/members');
      expect(toasts()).toEqual([]);
    });
  });

  describe('invitations', () => {
    it('resends one, with a toast, and reloads', async () => {
      const app = await open('OWNER');
      button(app.root, 'Resend invitation to nora@example.com')?.click();
      await app.answer((r) => r.method === 'POST' && r.url === '/api/v1/invitations/inv1/resend', null, {
        status: 202,
      });
      await app.answer(MEMBERS_URL, page(MEMBERS));
      await app.answer(INVITATIONS_URL, page([invitation()]));
      await app.settle();

      expect(toasts()).toEqual(['Invitation sent again']);
    });

    it('does not resend twice on a double click', async () => {
      const app = await open('OWNER');
      const resend = button(app.root, 'Resend invitation to nora@example.com') as HTMLButtonElement;
      resend.click();
      resend.click();

      expect(app.http.match((r) => r.url.endsWith('/resend'))).toHaveLength(1);
    });

    it('says when to try again after a 429, and a 422, in an alert', async () => {
      const app = await open('OWNER');
      button(app.root, 'Resend invitation to nora@example.com')?.click();
      await app.answer(
        (r) => r.url.endsWith('/resend'),
        { code: 'rate-limited', status: 429 },
        { status: 429, headers: { 'Retry-After': '42' } },
      );
      await app.settle();
      expect(text(app.root.querySelector('.invitations [role="alert"]'))).toContain(
        'Too many requests. Try again in 42 s.',
      );

      button(app.root, 'Resend invitation to nora@example.com')?.click();
      await app.answer(
        (r) => r.url.endsWith('/resend'),
        { code: 'quota-exceeded', status: 422 },
        { status: 422 },
      );
      await app.settle();
      expect(text(app.root.querySelector('.invitations [role="alert"]'))).toContain(
        'You reached a limit of your account or organization.',
      );
      expect(toasts()).toEqual([]);
    });

    it('revokes one after asking, with a toast, and reloads', async () => {
      const app = await open('OWNER');
      button(app.root, 'Revoke invitation to nora@example.com')?.click();
      await app.settle();

      const dialog = app.root.querySelector('dialog') as HTMLDialogElement;
      expect(text(dialog.querySelector('h2'))).toBe('Revoke invitation?');
      expect(text(dialog)).toContain('The link in the email stops working at once.');
      (button(dialog, 'Revoke invitation') as HTMLButtonElement).click();
      await app.answer((r) => r.method === 'DELETE' && r.url === '/api/v1/invitations/inv1', null, {
        status: 204,
      });
      await app.answer(MEMBERS_URL, page(MEMBERS));
      await app.answer(INVITATIONS_URL, page([]));
      await app.settle();

      expect(toasts()).toEqual(['Invitation revoked']);
      expect(app.root.querySelector('dialog')).toBeNull();
      expect(text(app.root.querySelector('.invitations'))).toContain('No pending invitations.');
    });
  });
});

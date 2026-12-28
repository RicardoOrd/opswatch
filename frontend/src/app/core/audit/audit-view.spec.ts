import { describe, expect, it } from 'vitest';
import { auditEntry } from '../../testing/fixtures';
import type { AuditEntry } from './audit-api';
import {
  ACTION_GROUPS,
  DELETED_ACCOUNT,
  EMAIL_RECIPIENT,
  FORMER_MEMBER,
  SYSTEM_ACTOR,
  actionLabel,
  actorText,
  auditDetails,
  dayStartInstant,
  filtersFromQuery,
  hasFilters,
  isKnownAction,
  isRangeBackwards,
  memberName,
  nextDayStartInstant,
} from './audit-view';

const MEMBERS = [
  { userId: 'u3', displayName: 'Marta Soto' },
  { userId: 'u4', displayName: 'Iker Pons' },
];

const entry = (action: string, details: Record<string, unknown>, target = { type: 'member', id: 'u3' }) =>
  auditEntry({ action, details, target }) as AuditEntry;

describe('actionLabel', () => {
  it('has a label for each action of the catalog, and the groups list them all once', () => {
    const codes = ACTION_GROUPS.flatMap((group) => group.actions.map((action) => action.code));
    expect(codes).toHaveLength(19);
    expect(new Set(codes).size).toBe(19);
    expect(ACTION_GROUPS.map((group) => group.label)).toEqual([
      'Organization',
      'Invitations',
      'Members',
      'Projects',
      'Monitors',
      'Channels',
      'Recipients',
    ]);
  });

  const labels: Record<string, string> = {
    'organization.updated': 'Organization renamed',
    'organization.deleted': 'Organization deleted',
    'invitation.created': 'Invitation sent',
    'invitation.revoked': 'Invitation revoked',
    'member.joined': 'Member joined',
    'member.role_changed': 'Role changed',
    'member.removed': 'Member removed',
    'member.left': 'Member left',
    'project.deleted': 'Project deleted',
    'monitor.deleted': 'Monitor deleted',
    'monitor.paused': 'Monitor paused',
    'monitor.resumed': 'Monitor resumed',
    'channel.created': 'Channel created',
    'channel.updated': 'Channel updated',
    'channel.deleted': 'Channel deleted',
    'channel.secret_rotated': 'Signing secret rotated',
    'recipient.confirmed': 'Recipient confirmed',
    'recipient.opted_out': 'Recipient unsubscribed',
    'recipient.opted_in': 'Recipient resubscribed',
  };
  for (const [code, label] of Object.entries(labels)) {
    it(`${code} is «${label}»`, () => {
      expect(actionLabel(code)).toBe(label);
      expect(isKnownAction(code)).toBe(true);
    });
  }

  it('gives nothing for a code that is not in the catalog', () => {
    expect(actionLabel('widget.exploded')).toBeNull();
    expect(actionLabel(undefined)).toBeNull();
    expect(isKnownAction('widget.exploded')).toBe(false);
  });
});

describe('actorText', () => {
  it('is the name of the actor', () => {
    expect(actorText(auditEntry() as AuditEntry)).toBe('Ana Ruiz');
  });

  it('says «Deleted account» for an id without a name', () => {
    expect(actorText(auditEntry({ actor: { id: 'u9', displayName: null } }) as AuditEntry)).toBe(
      DELETED_ACCOUNT,
    );
  });

  it('names the system as the actor of a monitor paused because an account is disabled', () => {
    const paused = auditEntry({
      action: 'monitor.paused',
      actor: null,
      target: { type: 'monitor', id: 'm1' },
      details: { projectId: 'p1', cause: 'account-disabled' },
    }) as AuditEntry;
    expect(actorText(paused)).toBe(SYSTEM_ACTOR);
  });

  it('says «Email recipient» for the actions of the recipients, and «OpsWatch» for the rest', () => {
    expect(actorText(auditEntry({ action: 'recipient.confirmed', actor: null }) as AuditEntry)).toBe(
      EMAIL_RECIPIENT,
    );
    expect(actorText(auditEntry({ action: 'recipient.opted_out', actor: null }) as AuditEntry)).toBe(
      EMAIL_RECIPIENT,
    );
    expect(actorText(auditEntry({ action: 'project.deleted', actor: null }) as AuditEntry)).toBe(
      SYSTEM_ACTOR,
    );
  });
});

describe('memberName', () => {
  it('finds the member, or says it is a former one', () => {
    expect(memberName('u3', MEMBERS)).toBe('Marta Soto');
    expect(memberName('u9', MEMBERS)).toBe(FORMER_MEMBER);
    expect(memberName(undefined, MEMBERS)).toBe(FORMER_MEMBER);
  });
});

describe('auditDetails', () => {
  const text = (e: AuditEntry) => auditDetails(e, MEMBERS).text;

  it('organization.updated: both names between quotes', () => {
    expect(text(entry('organization.updated', { name: { from: 'Old', to: 'New' } }))).toBe(
      '"Old" → "New"',
    );
  });

  it('organization.deleted has no details', () => {
    expect(text(entry('organization.deleted', {}))).toBeNull();
  });

  it('invitation.created and member.joined: the role', () => {
    expect(text(entry('invitation.created', { role: 'VIEWER' }))).toBe('As Viewer');
    expect(text(entry('member.joined', { role: 'ADMIN', invitationId: 'x' }))).toBe('As Admin');
  });

  it('invitation.revoked: the reason in words', () => {
    expect(text(entry('invitation.revoked', { reason: 'manual' }))).toBe('By hand');
    expect(text(entry('invitation.revoked', { reason: 'inviter-lost-permission' }))).toBe(
      'The inviter lost the permission',
    );
  });

  it('member.role_changed: who, from which role to which', () => {
    expect(text(entry('member.role_changed', { from: 'MEMBER', to: 'ADMIN' }))).toBe(
      'Marta Soto: Member → Admin',
    );
  });

  it('member.role_changed names a member who is no longer one as «A former member»', () => {
    expect(
      text(entry('member.role_changed', { from: 'MEMBER', to: 'VIEWER' }, { type: 'member', id: 'gone' })),
    ).toBe('A former member: Member → Viewer');
  });

  it('member.removed: who and the role they had', () => {
    expect(text(entry('member.removed', { role: 'VIEWER' }, { type: 'member', id: 'u4' }))).toBe(
      'Iker Pons, was Viewer',
    );
    expect(text(entry('member.removed', { role: 'MEMBER' }, { type: 'member', id: 'gone' }))).toBe(
      'A former member, was Member',
    );
  });

  it('member.left: the role they had', () => {
    expect(text(entry('member.left', { role: 'MEMBER' }))).toBe('Was Member');
  });

  it('project.deleted: the name, and «with the organization» for the cascade', () => {
    expect(text(entry('project.deleted', { name: 'Web', cause: 'request' }))).toBe('"Web"');
    expect(text(entry('project.deleted', { name: 'Web', cause: 'organization-deleted' }))).toBe(
      '"Web", with the organization',
    );
  });

  it('monitor.deleted: the name, and «with its project» for the cascade', () => {
    expect(text(entry('monitor.deleted', { name: 'API', projectId: 'p1', cause: 'request' }))).toBe(
      '"API"',
    );
    expect(
      text(entry('monitor.deleted', { name: 'API', projectId: 'p1', cause: 'project-deleted' })),
    ).toBe('"API", with its project');
  });

  it('monitor.paused and monitor.resumed: a link to the monitor, no text', () => {
    for (const action of ['monitor.paused', 'monitor.resumed']) {
      const details = auditDetails(
        entry(action, { projectId: 'p1' }, { type: 'monitor', id: 'm1' }),
        MEMBERS,
      );
      expect(details.text).toBeNull();
      expect(details.monitor).toEqual({ projectId: 'p1', monitorId: 'm1' });
    }
  });

  it('monitor.paused by the system says why and keeps the link to the monitor', () => {
    const details = auditDetails(
      entry('monitor.paused', { projectId: 'p1', cause: 'account-disabled' }, { type: 'monitor', id: 'm1' }),
      MEMBERS,
    );
    expect(details.text).toBe('Paused because an account is disabled');
    expect(details.monitor).toEqual({ projectId: 'p1', monitorId: 'm1' });
  });

  it('monitor.paused by request, with an unknown cause or with no cause: only the link', () => {
    for (const extra of [{ cause: 'request' }, { cause: 'something-new' }, {}]) {
      const details = auditDetails(
        entry('monitor.paused', { projectId: 'p1', ...extra }, { type: 'monitor', id: 'm1' }),
        MEMBERS,
      );
      expect(details.text).toBeNull();
      expect(details.monitor).toEqual({ projectId: 'p1', monitorId: 'm1' });
    }
  });

  it('monitor.resumed ignores a cause: only the link', () => {
    const details = auditDetails(
      entry('monitor.resumed', { projectId: 'p1', cause: 'account-disabled' }, { type: 'monitor', id: 'm1' }),
      MEMBERS,
    );
    expect(details.text).toBeNull();
    expect(details.monitor).toEqual({ projectId: 'p1', monitorId: 'm1' });
  });

  it('monitor.paused by the system without a monitor to link still says why', () => {
    const details = auditDetails(
      entry('monitor.paused', { cause: 'account-disabled' }, { type: 'monitor', id: 'm1' }),
      MEMBERS,
    );
    expect(details).toEqual({ text: 'Paused because an account is disabled', monitor: null });
  });

  it('channel.created: the name and the type', () => {
    expect(text(entry('channel.created', { name: 'On call', type: 'EMAIL', projectId: null }))).toBe(
      '"On call", Email',
    );
    expect(text(entry('channel.created', { name: 'Bridge', type: 'WEBHOOK', projectId: 'p1' }))).toBe(
      '"Bridge", Webhook',
    );
  });

  it('channel.updated: the fields that changed', () => {
    expect(text(entry('channel.updated', { changed: ['name', 'enabled'] }))).toBe(
      'Changed: name, enabled',
    );
  });

  it('channel.deleted: the name and the type, and the cause when it is a cascade', () => {
    expect(text(entry('channel.deleted', { name: 'On call', type: 'EMAIL', cause: 'request' }))).toBe(
      '"On call", Email',
    );
    expect(
      text(entry('channel.deleted', { name: 'On call', type: 'EMAIL', cause: 'project-deleted' })),
    ).toBe('"On call", Email, with its project');
    expect(
      text(entry('channel.deleted', { name: 'Bridge', type: 'WEBHOOK', cause: 'organization-deleted' })),
    ).toBe('"Bridge", Webhook, with the organization');
  });

  it('channel.secret_rotated, recipient.confirmed and recipient.opted_in have no details', () => {
    expect(text(entry('channel.secret_rotated', {}))).toBeNull();
    expect(text(entry('recipient.confirmed', {}))).toBeNull();
    expect(text(entry('recipient.opted_in', {}))).toBeNull();
  });

  it('recipient.opted_out: how, in words', () => {
    expect(text(entry('recipient.opted_out', { via: 'link' }))).toBe('From the link in an email');
    expect(text(entry('recipient.opted_out', { via: 'one-click' }))).toBe(
      'One-click, from the mail app',
    );
  });

  it('an action that is not in the catalog has no details', () => {
    expect(auditDetails(entry('widget.exploded', { size: 3 }), MEMBERS)).toEqual({
      text: null,
      monitor: null,
    });
  });

  it('keeps what the API says as plain text, whatever it looks like', () => {
    const hostile = '<img src=x onerror=alert(1)>';
    expect(text(entry('project.deleted', { name: hostile, cause: 'request' }))).toBe(`"${hostile}"`);
  });
});

describe('filters', () => {
  const query = (values: Record<string, string>) => (name: string) => values[name] ?? null;

  it('reads the filters of the address, dropping what makes no sense', () => {
    expect(
      filtersFromQuery(
        query({
          action: 'member.role_changed',
          actorId: '0192a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a5b',
          from: '2026-12-01',
          to: '2026-12-21',
        }),
      ),
    ).toEqual({
      action: 'member.role_changed',
      actorId: '0192a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a5b',
      from: '2026-12-01',
      to: '2026-12-21',
    });
    expect(
      filtersFromQuery(query({ action: 'nope', actorId: 'x', from: '2026-02-31', to: 'tomorrow' })),
    ).toEqual({ action: '', actorId: '', from: '', to: '' });
  });

  it('knows whether any filter is on', () => {
    expect(hasFilters({ action: '', actorId: '', from: '', to: '' })).toBe(false);
    expect(hasFilters({ action: '', actorId: '', from: '', to: '2026-12-21' })).toBe(true);
  });

  it('knows a range that goes backwards, and one that does not', () => {
    expect(isRangeBackwards({ action: '', actorId: '', from: '2026-12-21', to: '2026-12-01' })).toBe(true);
    expect(isRangeBackwards({ action: '', actorId: '', from: '2026-12-01', to: '2026-12-01' })).toBe(false);
    expect(isRangeBackwards({ action: '', actorId: '', from: '2026-12-01', to: '' })).toBe(false);
  });

  it('turns a day into the start of that day in local time, and To into the start of the next one', () => {
    expect(dayStartInstant('2026-12-01')).toBe(new Date(2026, 11, 1).toISOString());
    expect(nextDayStartInstant('2026-12-21')).toBe(new Date(2026, 11, 22).toISOString());
    expect(nextDayStartInstant('2026-12-31')).toBe(new Date(2027, 0, 1).toISOString());
    expect(dayStartInstant('nonsense')).toBeUndefined();
  });

  it('sends no `to` after the last day the API accepts, and drops a year still being typed', () => {
    expect(nextDayStartInstant('9999-12-31')).toBeUndefined();
    expect(nextDayStartInstant('9999-12-30')).toBeDefined();
    for (const typing of ['0002-12-01', '0020-12-01', '0202-12-01']) {
      expect(dayStartInstant(typing)).toBeUndefined();
      expect(filtersFromQuery((name) => (name === 'from' ? typing : null)).from).toBe('');
    }
  });
});

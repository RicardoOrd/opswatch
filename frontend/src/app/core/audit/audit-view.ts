import { labelOf } from '../../shared/ui/status';
import type { AuditEntry } from './audit-api';

/** What the audit log writes in the place of a person who is not there. */
export const FORMER_MEMBER = 'A former member';
export const DELETED_ACCOUNT = 'Deleted account';
export const EMAIL_RECIPIENT = 'Email recipient';
export const SYSTEM_ACTOR = 'OpsWatch';

export type ActionGroup = {
  readonly label: string;
  readonly actions: readonly { readonly code: string; readonly label: string }[];
};

/** The closed catalog of the API (`docs/api/endpoints-v1.md`), by group, in the order of the filter. */
export const ACTION_GROUPS: readonly ActionGroup[] = [
  {
    label: 'Organization',
    actions: [
      { code: 'organization.updated', label: 'Organization renamed' },
      { code: 'organization.deleted', label: 'Organization deleted' },
    ],
  },
  {
    label: 'Invitations',
    actions: [
      { code: 'invitation.created', label: 'Invitation sent' },
      { code: 'invitation.revoked', label: 'Invitation revoked' },
    ],
  },
  {
    label: 'Members',
    actions: [
      { code: 'member.joined', label: 'Member joined' },
      { code: 'member.role_changed', label: 'Role changed' },
      { code: 'member.removed', label: 'Member removed' },
      { code: 'member.left', label: 'Member left' },
    ],
  },
  {
    label: 'Projects',
    actions: [{ code: 'project.deleted', label: 'Project deleted' }],
  },
  {
    label: 'Monitors',
    actions: [
      { code: 'monitor.deleted', label: 'Monitor deleted' },
      { code: 'monitor.paused', label: 'Monitor paused' },
      { code: 'monitor.resumed', label: 'Monitor resumed' },
    ],
  },
  {
    label: 'Channels',
    actions: [
      { code: 'channel.created', label: 'Channel created' },
      { code: 'channel.updated', label: 'Channel updated' },
      { code: 'channel.deleted', label: 'Channel deleted' },
      { code: 'channel.secret_rotated', label: 'Signing secret rotated' },
    ],
  },
  {
    label: 'Recipients',
    actions: [
      { code: 'recipient.confirmed', label: 'Recipient confirmed' },
      { code: 'recipient.opted_out', label: 'Recipient unsubscribed' },
      { code: 'recipient.opted_in', label: 'Recipient resubscribed' },
    ],
  },
];

const LABELS: ReadonlyMap<string, string> = new Map(
  ACTION_GROUPS.flatMap((group) => group.actions.map((action) => [action.code, action.label])),
);

/** The label of an action of the catalog, or `null` for a code that is not in it. */
export function actionLabel(code: string | undefined): string | null {
  return code === undefined ? null : (LABELS.get(code) ?? null);
}

/** Whether the code is in the catalog (the filter only offers those). */
export function isKnownAction(code: string | null | undefined): code is string {
  return typeof code === 'string' && LABELS.has(code);
}

/** The person of an entry: the name, `Deleted account` for an account that is gone, or who acts when nobody does. */
export function actorText(entry: AuditEntry): string {
  const actor = entry.actor;
  if (actor === null || actor === undefined) {
    return entry.action?.startsWith('recipient.') ? EMAIL_RECIPIENT : SYSTEM_ACTOR;
  }
  return actor.displayName ? actor.displayName : DELETED_ACCOUNT;
}

/** A person of the member list by id, for the `target` of the entries about members. */
export type NameSource = readonly { readonly userId?: string; readonly displayName?: string }[];

export function memberName(userId: string | undefined, members: NameSource): string {
  const found = userId ? members.find((member) => member.userId === userId) : undefined;
  return found?.displayName ? found.displayName : FORMER_MEMBER;
}

/** What goes in the Details cell: a text and, for a monitor that paused or resumed, where to see it. */
export type AuditDetails = {
  readonly text: string | null;
  readonly monitor: { readonly projectId: string; readonly monitorId: string } | null;
};

const PAUSED_ACCOUNT_DISABLED = 'Paused because an account is disabled';

const NO_DETAILS: AuditDetails = { text: null, monitor: null };
const text = (value: string | null): AuditDetails => ({ text: value, monitor: null });

const REVOKE_REASONS: Readonly<Record<string, string>> = {
  manual: 'By hand',
  'inviter-lost-permission': 'The inviter lost the permission',
};

const OPT_OUT_WAYS: Readonly<Record<string, string>> = {
  link: 'From the link in an email',
  'one-click': 'One-click, from the mail app',
};

/** The text under the label of an entry, by action. All of it is plain text: nothing here is HTML. */
export function auditDetails(entry: AuditEntry, members: NameSource): AuditDetails {
  const details = isRecord(entry.details) ? entry.details : {};
  const role = roleText(details['role']);

  switch (entry.action) {
    case 'organization.updated': {
      const name = isRecord(details['name']) ? details['name'] : null;
      return name && typeof name['from'] === 'string' && typeof name['to'] === 'string'
        ? text(`"${name['from']}" → "${name['to']}"`)
        : NO_DETAILS;
    }
    case 'invitation.created':
    case 'member.joined':
      return text(role === null ? null : `As ${role}`);
    case 'invitation.revoked': {
      const reason = stringOf(details['reason']);
      return text(reason === null ? null : (REVOKE_REASONS[reason] ?? null));
    }
    case 'member.role_changed': {
      const from = roleText(details['from']);
      const to = roleText(details['to']);
      return from !== null && to !== null
        ? text(`${memberName(entry.target?.id, members)}: ${from} → ${to}`)
        : NO_DETAILS;
    }
    case 'member.removed':
      return text(
        role === null
          ? memberName(entry.target?.id, members)
          : `${memberName(entry.target?.id, members)}, was ${role}`,
      );
    case 'member.left':
      return text(role === null ? null : `Was ${role}`);
    case 'project.deleted':
      return named(details, 'organization-deleted', ', with the organization');
    case 'monitor.deleted':
      return named(details, 'project-deleted', ', with its project');
    case 'monitor.paused':
    case 'monitor.resumed': {
      const projectId = stringOf(details['projectId']);
      const monitorId = entry.target?.id;
      // Only the system pause says why: a pause by request, an unknown cause or an old entry (no `cause`) stay as they were.
      const why =
        entry.action === 'monitor.paused' && details['cause'] === 'account-disabled'
          ? PAUSED_ACCOUNT_DISABLED
          : null;
      return projectId !== null && monitorId
        ? { text: why, monitor: { projectId, monitorId } }
        : text(why);
    }
    case 'channel.created':
      return channelNamed(details, null, '');
    case 'channel.deleted':
      return details['cause'] === 'organization-deleted'
        ? channelNamed(details, 'organization-deleted', ', with the organization')
        : channelNamed(details, 'project-deleted', ', with its project');
    case 'channel.updated': {
      const changed = details['changed'];
      const names = Array.isArray(changed)
        ? changed.filter((item): item is string => typeof item === 'string')
        : [];
      return text(names.length > 0 ? `Changed: ${names.join(', ')}` : null);
    }
    case 'recipient.opted_out': {
      const via = stringOf(details['via']);
      return text(via === null ? null : (OPT_OUT_WAYS[via] ?? null));
    }
    default:
      return NO_DETAILS;
  }
}

/** `"Web"`, with the suffix when the `cause` is the one that goes with it. */
function named(details: Record<string, unknown>, cause: string, suffix: string): AuditDetails {
  const name = stringOf(details['name']);
  if (name === null) return NO_DETAILS;
  return text(`"${name}"${details['cause'] === cause ? suffix : ''}`);
}

/** `"On call", Email`, with the suffix when the `cause` is the one that goes with it. */
function channelNamed(
  details: Record<string, unknown>,
  cause: string | null,
  suffix: string,
): AuditDetails {
  const name = stringOf(details['name']);
  const type = details['type'] === 'EMAIL' ? 'Email' : details['type'] === 'WEBHOOK' ? 'Webhook' : null;
  if (name === null) return NO_DETAILS;
  const base = type === null ? `"${name}"` : `"${name}", ${type}`;
  return text(cause !== null && details['cause'] === cause ? `${base}${suffix}` : base);
}

function roleText(value: unknown): string | null {
  return value === 'OWNER' || value === 'ADMIN' || value === 'MEMBER' || value === 'VIEWER'
    ? labelOf(value)
    : null;
}

function stringOf(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/* ---- Filters ---- */

export type AuditFilters = {
  readonly action: string;
  readonly actorId: string;
  readonly from: string;
  readonly to: string;
};

export const NO_FILTERS: AuditFilters = { action: '', actorId: '', from: '', to: '' };

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `2026-12-21` as a local date, or `null` when the text is not a real day. */
function parseDay(value: string): Date | null {
  const match = DAY.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  // Years under 1000 are a date still being typed (`0002`), and `new Date(2, …)` would read 1902.
  if (year < 1000) return null;
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? date
    : null;
}

/** The filters as the address holds them. What does not make sense (a day that does not exist) is dropped. */
export function filtersFromQuery(get: (name: string) => string | null): AuditFilters {
  const action = get('action');
  const actorId = get('actorId');
  const from = get('from');
  const to = get('to');
  return {
    action: isKnownAction(action) ? action : '',
    actorId: actorId !== null && UUID.test(actorId) ? actorId : '',
    from: from !== null && parseDay(from) !== null ? from : '',
    to: to !== null && parseDay(to) !== null ? to : '',
  };
}

export function hasFilters(filters: AuditFilters): boolean {
  return filters.action !== '' || filters.actorId !== '' || filters.from !== '' || filters.to !== '';
}

/** `from` and `to` are days: when `From` is after `To` there is nothing to ask. */
export function isRangeBackwards(filters: AuditFilters): boolean {
  return filters.from !== '' && filters.to !== '' && filters.from > filters.to;
}

/** The start of the day `YYYY-MM-DD` in the local time of the browser, as an instant. */
export function dayStartInstant(day: string): string | undefined {
  return parseDay(day)?.toISOString();
}

/** The start of the day after `YYYY-MM-DD` in local time: `to` is exclusive, so the day itself is in. */
export function nextDayStartInstant(day: string): string | undefined {
  const date = parseDay(day);
  if (!date) return undefined;
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
  // After 9999-12-31 there is nothing to exclude, and the API refuses years past 9999.
  return next.getFullYear() > 9999 ? undefined : next.toISOString();
}

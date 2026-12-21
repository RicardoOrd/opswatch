/**
 * Copy of the permissions of each role that the interface needs, taken from
 * `src/main/java/io/github/ricardoord/opswatch/organization/Role.java`. It only decides what to
 * show: the API checks every request, and a stale copy at worst shows an action that answers `403`.
 * Change it together with `Role.java`.
 */
export type Role = 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';

export type Permission =
  | 'ORGANIZATION_UPDATE'
  | 'ORGANIZATION_DELETE'
  | 'PROJECT_WRITE'
  | 'MONITOR_WRITE'
  | 'INCIDENT_ACKNOWLEDGE'
  | 'CHANNEL_READ'
  | 'CHANNEL_WRITE'
  | 'MEMBER_READ'
  | 'MEMBER_MANAGE_BASIC'
  | 'MEMBER_MANAGE_PRIVILEGED'
  | 'AUDIT_READ';

const GRANTS: Readonly<Record<Permission, readonly Role[]>> = {
  ORGANIZATION_UPDATE: ['OWNER', 'ADMIN'],
  ORGANIZATION_DELETE: ['OWNER'],
  PROJECT_WRITE: ['OWNER', 'ADMIN'],
  MONITOR_WRITE: ['OWNER', 'ADMIN', 'MEMBER'],
  INCIDENT_ACKNOWLEDGE: ['OWNER', 'ADMIN', 'MEMBER'],
  CHANNEL_READ: ['OWNER', 'ADMIN', 'MEMBER'],
  CHANNEL_WRITE: ['OWNER', 'ADMIN'],
  MEMBER_READ: ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'],
  MEMBER_MANAGE_BASIC: ['OWNER', 'ADMIN'],
  MEMBER_MANAGE_PRIVILEGED: ['OWNER'],
  AUDIT_READ: ['OWNER', 'ADMIN'],
};

export function isRole(value: unknown): value is Role {
  return value === 'OWNER' || value === 'ADMIN' || value === 'MEMBER' || value === 'VIEWER';
}

/** Whether the role has the permission. No role (not loaded yet, or unknown) has none. */
export function can(role: Role | null | undefined, permission: Permission): boolean {
  return role !== null && role !== undefined && GRANTS[permission].includes(role);
}

/** The four roles, from the most to the least privileged. */
export const ROLES: readonly Role[] = ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'];

/**
 * Whether the role can touch a membership or an invitation of `target`: the privileged roles
 * (`OWNER`, `ADMIN`) need `MEMBER_MANAGE_PRIVILEGED`, `MEMBER` and `VIEWER` need only
 * `MEMBER_MANAGE_BASIC`. Moving someone from one role to another needs it for both.
 */
export function canManageRole(actor: Role | null | undefined, target: Role): boolean {
  return can(
    actor,
    target === 'OWNER' || target === 'ADMIN' ? 'MEMBER_MANAGE_PRIVILEGED' : 'MEMBER_MANAGE_BASIC',
  );
}

/** The roles somebody else can be moved to from `from`, by an actor with role `actor`. */
export function rolesToChangeOther(actor: Role | null | undefined, from: Role): readonly Role[] {
  if (!canManageRole(actor, from)) return [];
  return ROLES.filter((role) => role !== from && canManageRole(actor, role));
}

/** The roles a user can lower their own role to: only those below it, never above. */
export function rolesToChangeOwn(own: Role | null | undefined): readonly Role[] {
  const index = own ? ROLES.indexOf(own) : -1;
  return index < 0 ? [] : ROLES.slice(index + 1);
}

/** Whether an actor can remove somebody else whose role is `target`. */
export function canRemoveOther(actor: Role | null | undefined, target: Role): boolean {
  return canManageRole(actor, target);
}

/** The roles a person with role `actor` can invite someone as. Empty without `MEMBER_MANAGE_BASIC`. */
export function invitableRoles(actor: Role | null | undefined): readonly Role[] {
  return can(actor, 'MEMBER_MANAGE_BASIC') ? ROLES.filter((role) => canManageRole(actor, role)) : [];
}

/** Whether an actor can resend or revoke an invitation for `role`: the same as managing that role. */
export function canManageInvitation(actor: Role | null | undefined, role: Role): boolean {
  return canManageRole(actor, role);
}

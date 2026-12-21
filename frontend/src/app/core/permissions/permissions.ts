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
  | 'CHANNEL_WRITE';

const GRANTS: Readonly<Record<Permission, readonly Role[]>> = {
  ORGANIZATION_UPDATE: ['OWNER', 'ADMIN'],
  ORGANIZATION_DELETE: ['OWNER'],
  PROJECT_WRITE: ['OWNER', 'ADMIN'],
  MONITOR_WRITE: ['OWNER', 'ADMIN', 'MEMBER'],
  INCIDENT_ACKNOWLEDGE: ['OWNER', 'ADMIN', 'MEMBER'],
  CHANNEL_READ: ['OWNER', 'ADMIN', 'MEMBER'],
  CHANNEL_WRITE: ['OWNER', 'ADMIN'],
};

export function isRole(value: unknown): value is Role {
  return value === 'OWNER' || value === 'ADMIN' || value === 'MEMBER' || value === 'VIEWER';
}

/** Whether the role has the permission. No role (not loaded yet, or unknown) has none. */
export function can(role: Role | null | undefined, permission: Permission): boolean {
  return role !== null && role !== undefined && GRANTS[permission].includes(role);
}

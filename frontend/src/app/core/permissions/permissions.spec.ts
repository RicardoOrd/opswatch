import { describe, expect, it } from 'vitest';
import { Permission, Role, can, isRole } from './permissions';

describe('can', () => {
  const matrix: Record<Permission, Record<Role, boolean>> = {
    ORGANIZATION_UPDATE: { OWNER: true, ADMIN: true, MEMBER: false, VIEWER: false },
    ORGANIZATION_DELETE: { OWNER: true, ADMIN: false, MEMBER: false, VIEWER: false },
    PROJECT_WRITE: { OWNER: true, ADMIN: true, MEMBER: false, VIEWER: false },
    MONITOR_WRITE: { OWNER: true, ADMIN: true, MEMBER: true, VIEWER: false },
    INCIDENT_ACKNOWLEDGE: { OWNER: true, ADMIN: true, MEMBER: true, VIEWER: false },
    CHANNEL_READ: { OWNER: true, ADMIN: true, MEMBER: true, VIEWER: false },
    CHANNEL_WRITE: { OWNER: true, ADMIN: true, MEMBER: false, VIEWER: false },
  };

  for (const [permission, roles] of Object.entries(matrix) as [Permission, Record<Role, boolean>][]) {
    for (const [role, expected] of Object.entries(roles) as [Role, boolean][]) {
      it(`${role} ${expected ? 'has' : 'does not have'} ${permission}`, () => {
        expect(can(role, permission)).toBe(expected);
      });
    }
  }

  it('gives nothing to a role that is not known yet', () => {
    expect(can(null, 'MONITOR_WRITE')).toBe(false);
    expect(can(undefined, 'PROJECT_WRITE')).toBe(false);
    expect(can(null, 'CHANNEL_READ')).toBe(false);
    expect(can(undefined, 'INCIDENT_ACKNOWLEDGE')).toBe(false);
  });

  it('recognizes the four roles', () => {
    expect(isRole('ADMIN')).toBe(true);
    expect(isRole('admin')).toBe(false);
    expect(isRole(undefined)).toBe(false);
  });
});

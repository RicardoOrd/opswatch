import { describe, expect, it } from 'vitest';
import {
  Permission,
  ROLES,
  Role,
  can,
  canManageInvitation,
  canManageRole,
  canRemoveOther,
  invitableRoles,
  isRole,
  rolesToChangeOther,
  rolesToChangeOwn,
} from './permissions';

describe('can', () => {
  const matrix: Record<Permission, Record<Role, boolean>> = {
    ORGANIZATION_UPDATE: { OWNER: true, ADMIN: true, MEMBER: false, VIEWER: false },
    ORGANIZATION_DELETE: { OWNER: true, ADMIN: false, MEMBER: false, VIEWER: false },
    PROJECT_WRITE: { OWNER: true, ADMIN: true, MEMBER: false, VIEWER: false },
    MONITOR_WRITE: { OWNER: true, ADMIN: true, MEMBER: true, VIEWER: false },
    INCIDENT_ACKNOWLEDGE: { OWNER: true, ADMIN: true, MEMBER: true, VIEWER: false },
    CHANNEL_READ: { OWNER: true, ADMIN: true, MEMBER: true, VIEWER: false },
    CHANNEL_WRITE: { OWNER: true, ADMIN: true, MEMBER: false, VIEWER: false },
    MEMBER_READ: { OWNER: true, ADMIN: true, MEMBER: true, VIEWER: true },
    MEMBER_MANAGE_BASIC: { OWNER: true, ADMIN: true, MEMBER: false, VIEWER: false },
    MEMBER_MANAGE_PRIVILEGED: { OWNER: true, ADMIN: false, MEMBER: false, VIEWER: false },
    AUDIT_READ: { OWNER: true, ADMIN: true, MEMBER: false, VIEWER: false },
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

describe('the rules of members and invitations', () => {
  it('lets an owner move anybody to any other role', () => {
    for (const from of ROLES) {
      expect(rolesToChangeOther('OWNER', from)).toEqual(ROLES.filter((role) => role !== from));
    }
  });

  it('lets an admin move a member or a viewer, between member and viewer only', () => {
    expect(rolesToChangeOther('ADMIN', 'MEMBER')).toEqual(['VIEWER']);
    expect(rolesToChangeOther('ADMIN', 'VIEWER')).toEqual(['MEMBER']);
  });

  it('keeps an admin away from owners and admins', () => {
    expect(rolesToChangeOther('ADMIN', 'OWNER')).toEqual([]);
    expect(rolesToChangeOther('ADMIN', 'ADMIN')).toEqual([]);
    expect(canRemoveOther('ADMIN', 'OWNER')).toBe(false);
    expect(canRemoveOther('ADMIN', 'ADMIN')).toBe(false);
  });

  it('gives a member or a viewer no power over anybody else', () => {
    for (const actor of ['MEMBER', 'VIEWER'] as const) {
      for (const from of ROLES) {
        expect(rolesToChangeOther(actor, from)).toEqual([]);
        expect(canRemoveOther(actor, from)).toBe(false);
        expect(canManageInvitation(actor, from)).toBe(false);
      }
    }
  });

  it('gives nothing when the role is not known yet', () => {
    expect(rolesToChangeOther(null, 'VIEWER')).toEqual([]);
    expect(canRemoveOther(undefined, 'VIEWER')).toBe(false);
    expect(invitableRoles(null)).toEqual([]);
    expect(rolesToChangeOwn(null)).toEqual([]);
  });

  it('removes somebody with the same permission that moves them', () => {
    expect(canRemoveOther('OWNER', 'OWNER')).toBe(true);
    expect(canRemoveOther('OWNER', 'ADMIN')).toBe(true);
    expect(canRemoveOther('ADMIN', 'MEMBER')).toBe(true);
    expect(canRemoveOther('ADMIN', 'VIEWER')).toBe(true);
  });

  it('only offers roles below the own one to whoever changes their own role', () => {
    expect(rolesToChangeOwn('OWNER')).toEqual(['ADMIN', 'MEMBER', 'VIEWER']);
    expect(rolesToChangeOwn('ADMIN')).toEqual(['MEMBER', 'VIEWER']);
    expect(rolesToChangeOwn('MEMBER')).toEqual(['VIEWER']);
    expect(rolesToChangeOwn('VIEWER')).toEqual([]);
  });

  it('offers an owner the four roles to invite and an admin only member and viewer', () => {
    expect(invitableRoles('OWNER')).toEqual(['OWNER', 'ADMIN', 'MEMBER', 'VIEWER']);
    expect(invitableRoles('ADMIN')).toEqual(['MEMBER', 'VIEWER']);
    expect(invitableRoles('MEMBER')).toEqual([]);
    expect(invitableRoles('VIEWER')).toEqual([]);
  });

  it('decides on an invitation as on the role it carries', () => {
    expect(canManageInvitation('ADMIN', 'MEMBER')).toBe(true);
    expect(canManageInvitation('ADMIN', 'VIEWER')).toBe(true);
    expect(canManageInvitation('ADMIN', 'ADMIN')).toBe(false);
    expect(canManageInvitation('ADMIN', 'OWNER')).toBe(false);
    expect(canManageInvitation('OWNER', 'OWNER')).toBe(true);
  });

  it('tells which roles each actor may touch', () => {
    const table = Object.fromEntries(
      ROLES.map((actor) => [actor, ROLES.filter((target) => canManageRole(actor, target))]),
    );
    expect(table).toEqual({
      OWNER: ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'],
      ADMIN: ['MEMBER', 'VIEWER'],
      MEMBER: [],
      VIEWER: [],
    });
  });
});

describe('changing a role, every combination', () => {
  const low = ['MEMBER', 'VIEWER'];
  for (const actor of ROLES) {
    for (const from of ROLES) {
      for (const to of ROLES) {
        const allowed =
          from !== to && (actor === 'OWNER' || (actor === 'ADMIN' && low.includes(from) && low.includes(to)));
        it(`${actor} ${allowed ? 'moves' : 'does not move'} somebody else from ${from} to ${to}`, () => {
          expect(rolesToChangeOther(actor, from).includes(to)).toBe(allowed);
        });
      }
    }
  }

  for (const own of ROLES) {
    for (const to of ROLES) {
      const allowed = ROLES.indexOf(to) > ROLES.indexOf(own);
      it(`${own} ${allowed ? 'lowers' : 'does not change'} its own role to ${to}`, () => {
        expect(rolesToChangeOwn(own).includes(to)).toBe(allowed);
      });
    }
  }
});

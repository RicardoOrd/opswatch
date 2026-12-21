import { Signal, computed, inject } from '@angular/core';
import { Permission, can } from '../permissions/permissions';
import { Problem } from '../problem/problem';
import { DirectoryService } from './directory.service';

export type OrgAccess = {
  /**
   * What the role of the user in the organization allows. Nothing is asked of the API until it is
   * `granted`, so a role without the permission never makes the request that would give `403`.
   */
  readonly state: Signal<'loading' | 'granted' | 'denied' | 'error'>;
  /** The failure to read the organizations, when the role could not be known. */
  readonly problem: Signal<Problem | undefined>;
  readonly retry: () => void;
};

/** Whether the user may open a page that needs `permission` in the organization. Call it in an injection context. */
export function injectOrgAccess(orgId: Signal<string>, permission: Permission): OrgAccess {
  const directory = inject(DirectoryService);
  void directory.loadOrganizations();
  const state = computed<'loading' | 'granted' | 'denied' | 'error'>(() => {
    const role = directory.roleOf(orgId());
    if (role !== null) return can(role, permission) ? 'granted' : 'denied';
    return directory.organizations().status === 'error' ? 'error' : 'loading';
  });
  return {
    state,
    problem: computed(() => directory.organizations().problem),
    retry: () => void directory.loadOrganizations(true),
  };
}

import { Signal, computed, inject } from '@angular/core';
import { DirectoryService } from '../../core/directory/directory.service';
import { Permission, can } from '../../core/permissions/permissions';
import { Problem } from '../../core/problem/problem';

export type Access = 'loading' | 'granted' | 'denied' | 'error';

export type ChannelAccess = {
  /** What the role of the user in the organization allows: nothing is asked of the API until `granted`. */
  readonly state: Signal<Access>;
  /** The failure to read the organizations, when the role could not be known. */
  readonly problem: Signal<Problem | undefined>;
  readonly retry: () => void;
};

/**
 * Whether the user may open a page of the channels, decided from the role in `GET /organizations`
 * before any request to the channels API: a `VIEWER` gets «no access» and the API is never called.
 * Call it in an injection context.
 */
export function injectChannelAccess(
  orgId: Signal<string>,
  permission: Permission = 'CHANNEL_READ',
): ChannelAccess {
  const directory = inject(DirectoryService);
  void directory.loadOrganizations();
  const state = computed<Access>(() => {
    const role = directory.roleOf(orgId());
    if (role !== null) return can(role, permission) ? 'granted' : 'denied';
    const organizations = directory.organizations();
    return organizations.status === 'error' ? 'error' : 'loading';
  });
  return {
    state,
    problem: computed(() => directory.organizations().problem),
    retry: () => void directory.loadOrganizations(true),
  };
}

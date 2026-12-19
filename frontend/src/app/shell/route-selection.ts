import { ActivatedRouteSnapshot } from '@angular/router';

/** The organization and project in the URL, and the section of the page being shown. */
export type RouteSelection = {
  readonly orgId: string | null;
  readonly projectId: string | null;
  /** Last segment of an organization page path: `monitors`, `incidents`, `channels`… */
  readonly section: string | null;
};

export const NO_SELECTION: RouteSelection = { orgId: null, projectId: null, section: null };

/** Reads `:orgId` and `:projectId` from the active route, whichever level of the tree holds them. */
export function selectionOf(root: ActivatedRouteSnapshot): RouteSelection {
  let orgId: string | null = null;
  let projectId: string | null = null;
  let leaf: ActivatedRouteSnapshot = root;
  let route: ActivatedRouteSnapshot | null = root;
  while (route) {
    orgId = route.paramMap.get('orgId') ?? orgId;
    projectId = route.paramMap.get('projectId') ?? projectId;
    leaf = route;
    route = route.firstChild;
  }
  const path = leaf.routeConfig?.path ?? '';
  const last = path.split('/').pop() ?? '';
  const section = path.startsWith('orgs/') && last !== '' && !last.startsWith(':') ? last : null;
  return { orgId, projectId, section };
}

import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { components } from '../../api/schema';
import { Role, isRole } from '../permissions/permissions';
import { Problem, toProblem } from '../problem/problem';

type OrganizationPage = components['schemas']['PageResponseOrganizationSummaryResponse'];
type ProjectPage = components['schemas']['PageResponseProjectResponse'];

export type OrgRef = {
  readonly id: string;
  readonly name: string;
  /** The role of the user in the organization; it decides which actions the pages show. */
  readonly myRole: Role | null;
  readonly createdAt?: string;
};
export type ProjectRef = {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly createdAt?: string;
};

/** A list that is loading, loaded or failed; `items` is empty until it is `ready`. */
export type Loadable<T> = {
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  readonly items: readonly T[];
  readonly problem?: Problem;
};

const IDLE: Loadable<never> = { status: 'idle', items: [] };

/** One page is enough: an account has at most a handful of organizations and 20 projects each. */
const PAGE_SIZE = '100';

/**
 * The organizations of the user and the projects of each one, in the order of the API, for the
 * shell (selectors and navigation) and for the pages that list or edit them. The active
 * organization and project come from the URL, not from here.
 *
 * A page that creates, renames or deletes one asks for a quiet reload (`quiet`): the lists are
 * replaced when the answer arrives, without going through «loading», so the shell does not flash.
 */
@Injectable({ providedIn: 'root' })
export class DirectoryService {
  private readonly http = inject(HttpClient);
  private generation = 0;

  readonly organizations = signal<Loadable<OrgRef>>(IDLE);
  readonly projectsByOrg = signal<Readonly<Record<string, Loadable<ProjectRef>>>>({});

  async loadOrganizations(force = false, quiet = false): Promise<void> {
    const status = this.organizations().status;
    if (!force && (status === 'loading' || status === 'ready')) {
      return;
    }
    const generation = this.generation;
    const keep = quiet && status === 'ready';
    if (!keep) {
      this.organizations.set({ status: 'loading', items: [] });
    }
    try {
      const page = await firstValueFrom(
        this.http.get<OrganizationPage>('/api/v1/organizations', { params: { size: PAGE_SIZE } }),
      );
      if (generation !== this.generation) return;
      this.organizations.set({
        status: 'ready',
        items: (page.items ?? []).flatMap((item) =>
          item.id && item.name !== undefined
            ? [
                {
                  id: item.id,
                  name: item.name,
                  myRole: isRole(item.myRole) ? item.myRole : null,
                  createdAt: item.createdAt,
                },
              ]
            : [],
        ),
      });
    } catch (error) {
      if (generation !== this.generation || keep) return;
      this.organizations.set({ status: 'error', items: [], problem: toProblem(error) });
    }
  }

  async loadProjects(orgId: string, force = false, quiet = false): Promise<void> {
    const status = this.projectsByOrg()[orgId]?.status;
    if (!force && (status === 'loading' || status === 'ready')) {
      return;
    }
    const generation = this.generation;
    const keep = quiet && status === 'ready';
    if (!keep) {
      this.setProjects(orgId, { status: 'loading', items: [] });
    }
    try {
      const page = await firstValueFrom(
        this.http.get<ProjectPage>(`/api/v1/organizations/${encodeURIComponent(orgId)}/projects`, {
          params: { size: PAGE_SIZE },
        }),
      );
      if (generation !== this.generation) return;
      this.setProjects(orgId, {
        status: 'ready',
        items: (page.items ?? []).flatMap((item) =>
          item.id && item.name !== undefined
            ? [
                {
                  id: item.id,
                  name: item.name,
                  description: item.description,
                  createdAt: item.createdAt,
                },
              ]
            : [],
        ),
      });
    } catch (error) {
      if (generation !== this.generation || keep) return;
      this.setProjects(orgId, { status: 'error', items: [], problem: toProblem(error) });
    }
  }

  projectsOf(orgId: string | null): Loadable<ProjectRef> {
    return (orgId !== null ? this.projectsByOrg()[orgId] : undefined) ?? IDLE;
  }

  /** The role of the user in an organization, or `null` while the list is not loaded. */
  roleOf(orgId: string | null): Role | null {
    return this.organizations().items.find((org) => org.id === orgId)?.myRole ?? null;
  }

  /** Takes an organization out of the list at once (it was just deleted), before the reload. */
  removeOrganization(orgId: string): void {
    this.organizations.update((list) => ({
      ...list,
      items: list.items.filter((org) => org.id !== orgId),
    }));
  }

  /** Takes a project out of its list at once (it was just deleted), before the reload. */
  removeProject(orgId: string, projectId: string): void {
    const list = this.projectsByOrg()[orgId];
    if (list) {
      this.setProjects(orgId, { ...list, items: list.items.filter((p) => p.id !== projectId) });
    }
  }

  /** Forgets everything (the user signed out), and ignores answers that were still on the way. */
  reset(): void {
    this.generation++;
    this.organizations.set(IDLE);
    this.projectsByOrg.set({});
  }

  private setProjects(orgId: string, value: Loadable<ProjectRef>): void {
    this.projectsByOrg.update((all) => ({ ...all, [orgId]: value }));
  }
}

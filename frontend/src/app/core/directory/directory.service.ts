import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { components } from '../../api/schema';
import { Problem, toProblem } from '../problem/problem';

type OrganizationPage = components['schemas']['PageResponseOrganizationSummaryResponse'];
type ProjectPage = components['schemas']['PageResponseProjectResponse'];

export type OrgRef = { readonly id: string; readonly name: string };
export type ProjectRef = { readonly id: string; readonly name: string };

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
 * shell (selectors and navigation). The active organization and project come from the URL, not
 * from here.
 */
@Injectable({ providedIn: 'root' })
export class DirectoryService {
  private readonly http = inject(HttpClient);
  private generation = 0;

  readonly organizations = signal<Loadable<OrgRef>>(IDLE);
  readonly projectsByOrg = signal<Readonly<Record<string, Loadable<ProjectRef>>>>({});

  async loadOrganizations(force = false): Promise<void> {
    const status = this.organizations().status;
    if (!force && (status === 'loading' || status === 'ready')) {
      return;
    }
    const generation = this.generation;
    this.organizations.set({ status: 'loading', items: [] });
    try {
      const page = await firstValueFrom(
        this.http.get<OrganizationPage>('/api/v1/organizations', { params: { size: PAGE_SIZE } }),
      );
      if (generation !== this.generation) return;
      this.organizations.set({
        status: 'ready',
        items: (page.items ?? []).flatMap((item) =>
          item.id && item.name !== undefined ? [{ id: item.id, name: item.name }] : [],
        ),
      });
    } catch (error) {
      if (generation !== this.generation) return;
      this.organizations.set({ status: 'error', items: [], problem: toProblem(error) });
    }
  }

  async loadProjects(orgId: string, force = false): Promise<void> {
    const status = this.projectsByOrg()[orgId]?.status;
    if (!force && (status === 'loading' || status === 'ready')) {
      return;
    }
    const generation = this.generation;
    this.setProjects(orgId, { status: 'loading', items: [] });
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
          item.id && item.name !== undefined ? [{ id: item.id, name: item.name }] : [],
        ),
      });
    } catch (error) {
      if (generation !== this.generation) return;
      this.setProjects(orgId, { status: 'error', items: [], problem: toProblem(error) });
    }
  }

  projectsOf(orgId: string | null): Loadable<ProjectRef> {
    return (orgId !== null ? this.projectsByOrg()[orgId] : undefined) ?? IDLE;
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

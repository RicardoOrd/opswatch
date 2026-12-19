import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  untracked,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { DirectoryService } from '../core/directory/directory.service';
import { ProblemAlert } from '../shared/ui/problem-alert';
import { FocusOnRender } from '../shared/ui/focus-on-render';
import { ShellNotFound } from './shell-not-found';

type View =
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'error';
      readonly retry: 'organizations' | 'projects';
      readonly orgId?: string;
    }
  | { readonly kind: 'no-organizations' }
  | { readonly kind: 'no-projects' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'redirect'; readonly orgId: string; readonly projectId: string };

/**
 * `/` and `/orgs/:orgId`: sends the user to the monitors of the first project of the organization
 * (the first one in the API order when the URL names none), or shows why it cannot.
 */
@Component({
  selector: 'ow-workspace-entry',
  imports: [ProblemAlert, FocusOnRender, ShellNotFound],
  template: `
    @switch (view().kind) {
      @case ('loading') {
        <div class="container page" aria-busy="true">
          <p class="visually-hidden" role="status">Loading</p>
          <span class="skeleton title-skeleton" aria-hidden="true"></span>
          <span class="skeleton line-skeleton" aria-hidden="true"></span>
        </div>
      }
      @case ('error') {
        <div class="container page">
          <ow-problem-alert [problem]="problem()">
            <button type="button" class="btn btn-secondary btn-sm" (click)="retry()">
              Try again
            </button>
          </ow-problem-alert>
        </div>
      }
      @case ('no-organizations') {
        <div class="container page">
          <section class="empty">
            <h1 class="empty-title" owFocusOnRender>No organizations yet</h1>
            <p class="empty-text">
              You are not a member of any organization. Organizations hold the projects and monitors
              of a team.
            </p>
          </section>
        </div>
      }
      @case ('no-projects') {
        <div class="container page">
          <section class="empty">
            <h1 class="empty-title" owFocusOnRender>No projects yet</h1>
            <p class="empty-text">
              This organization has no projects. Monitors live inside a project.
            </p>
          </section>
        </div>
      }
      @case ('not-found') {
        <ow-shell-not-found title="Organization not found" />
      }
    }
  `,
  styles: `
    .title-skeleton {
      width: min(320px, 70%);
      height: 36px;
      margin-bottom: var(--s4);
    }
    .line-skeleton {
      width: min(520px, 100%);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceEntry {
  private readonly directory = inject(DirectoryService);
  private readonly router = inject(Router);
  private readonly routeOrgId = inject(ActivatedRoute).snapshot.paramMap.get('orgId');

  private readonly orgId = computed(
    () => this.routeOrgId ?? this.directory.organizations().items[0]?.id ?? null,
  );

  protected readonly view = computed<View>(() => {
    const orgs = this.directory.organizations();
    if (orgs.status === 'error') {
      return { kind: 'error', retry: 'organizations' };
    }
    if (orgs.status !== 'ready') {
      return { kind: 'loading' };
    }
    const orgId = this.orgId();
    if (orgId === null) {
      return { kind: 'no-organizations' };
    }
    if (!orgs.items.some((org) => org.id === orgId)) {
      return { kind: 'not-found' };
    }
    const projects = this.directory.projectsOf(orgId);
    if (projects.status === 'error') {
      return { kind: 'error', retry: 'projects', orgId };
    }
    if (projects.status !== 'ready') {
      return { kind: 'loading' };
    }
    const first = projects.items[0];
    return first ? { kind: 'redirect', orgId, projectId: first.id } : { kind: 'no-projects' };
  });

  protected readonly problem = computed(() => {
    const view = this.view();
    const loadable =
      view.kind === 'error' && view.retry === 'projects' && view.orgId
        ? this.directory.projectsOf(view.orgId)
        : this.directory.organizations();
    return loadable.problem ?? { status: 0, code: 'unknown', errors: [] };
  });

  constructor() {
    void this.directory.loadOrganizations();
    effect(() => {
      const orgId = this.orgId();
      const orgs = this.directory.organizations();
      if (orgId !== null && orgs.items.some((org) => org.id === orgId)) {
        untracked(() => void this.directory.loadProjects(orgId));
      }
    });
    effect(() => {
      const view = this.view();
      if (view.kind === 'redirect') {
        untracked(
          () =>
            void this.router.navigate(
              ['/orgs', view.orgId, 'projects', view.projectId, 'monitors'],
              { replaceUrl: true },
            ),
        );
      }
    });
  }

  protected retry(): void {
    const view = this.view();
    if (view.kind !== 'error') return;
    if (view.retry === 'projects' && view.orgId) {
      void this.directory.loadProjects(view.orgId, true);
    } else {
      void this.directory.loadOrganizations(true);
    }
  }
}

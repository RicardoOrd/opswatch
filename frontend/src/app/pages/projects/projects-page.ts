import { ChangeDetectionStrategy, Component, computed, effect, inject, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DirectoryService } from '../../core/directory/directory.service';
import { formatDate, isoOf } from '../../core/format/format';
import { can } from '../../core/permissions/permissions';
import { Icon } from '../../shared/icons/icon';
import { ProblemAlert } from '../../shared/ui/problem-alert';

/** `/orgs/:orgId/projects`: the projects of the organization; each one opens its monitors. */
@Component({
  selector: 'ow-projects-page',
  imports: [RouterLink, ProblemAlert, Icon],
  template: `
    <div class="container page">
      <header class="page-header">
        <div class="page-heading">
          <h1 class="page-title">Projects</h1>
          @if (orgName(); as name) {
            <p class="page-sub">{{ name }}</p>
          }
        </div>
        @if (canWrite()) {
          <div class="page-actions">
            <a class="btn btn-primary" [routerLink]="['/orgs', orgId, 'projects', 'new']">
              <ow-icon name="plus" />
              <span>New project</span>
            </a>
          </div>
        }
      </header>

      @switch (projects().status) {
        @case ('error') {
          <ow-problem-alert [problem]="problem()">
            <button type="button" class="btn btn-secondary btn-sm" (click)="retry()">
              Try again
            </button>
          </ow-problem-alert>
        }
        @case ('ready') {
          @if (projects().items.length === 0) {
            <section class="empty">
              <h2 class="empty-title">No projects yet</h2>
              <p class="empty-text">Monitors live inside a project.</p>
              @if (canWrite()) {
                <a class="btn btn-primary" [routerLink]="['/orgs', orgId, 'projects', 'new']">
                  New project
                </a>
              } @else {
                <p class="empty-text">Only an owner or an admin can create a project.</p>
              }
            </section>
          } @else {
            <table class="data-table" aria-label="Projects">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Description</th>
                  <th scope="col">Created</th>
                </tr>
              </thead>
              <tbody>
                @for (project of projects().items; track project.id) {
                  <tr>
                    <td class="cell-name">
                      <a
                        class="row-link"
                        [routerLink]="['/orgs', orgId, 'projects', project.id, 'monitors']"
                        >{{ project.name }}</a
                      >
                    </td>
                    <td class="cell-wrap">{{ project.description }}</td>
                    <td>
                      @if (project.createdAt) {
                        <time [attr.datetime]="iso(project.createdAt)">{{
                          date(project.createdAt)
                        }}</time>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          }
        }
        @default {
          <div aria-busy="true">
            <p class="visually-hidden" role="status">Loading</p>
            @for (row of skeletonRows; track row) {
              <span class="skeleton row-skeleton" aria-hidden="true"></span>
            }
          </div>
        }
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectsPage {
  protected readonly orgId = inject(ActivatedRoute).snapshot.paramMap.get('orgId') ?? '';
  private readonly directory = inject(DirectoryService);

  protected readonly skeletonRows = [1, 2, 3];
  protected readonly projects = computed(() => this.directory.projectsOf(this.orgId));
  protected readonly orgName = computed(
    () => this.directory.organizations().items.find((org) => org.id === this.orgId)?.name,
  );
  protected readonly canWrite = computed(() =>
    can(this.directory.roleOf(this.orgId), 'PROJECT_WRITE'),
  );
  protected readonly problem = computed(
    () => this.projects().problem ?? { status: 0, code: 'unknown', errors: [] },
  );

  protected readonly date = formatDate;
  protected readonly iso = isoOf;

  constructor() {
    void this.directory.loadOrganizations();
    // The shell loads the projects once the organization is known; this covers a direct visit.
    effect(() => {
      if (this.directory.organizations().items.some((org) => org.id === this.orgId)) {
        untracked(() => void this.directory.loadProjects(this.orgId));
      }
    });
  }

  protected retry(): void {
    void this.directory.loadProjects(this.orgId, true);
  }
}

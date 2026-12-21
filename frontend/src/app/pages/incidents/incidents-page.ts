import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DirectoryService } from '../../core/directory/directory.service';
import { EMPTY_VALUE, formatCheckTime, formatDateTime } from '../../core/format/format';
import { IncidentApi, IncidentSummary } from '../../core/incidents/incident-api';
import {
  StatusFilter,
  apiStatusOf,
  incidentElapsed,
  isActiveStatus,
  parseStatusFilter,
  projectNameOf,
} from '../../core/incidents/incident-view';
import { Problem, toProblem } from '../../core/problem/problem';
import { injectNow, injectVisibleRefresh } from '../../core/timers/page-timers';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { Status } from '../../shared/ui/status';

/** Incidents per page; «Show 25 more» asks for the next one. */
export const PAGE_SIZE = 25;

const FILTER_LABELS: Readonly<Record<StatusFilter, string>> = {
  all: 'All',
  active: 'Active',
  resolved: 'Resolved',
};

type Data = { readonly items: readonly IncidentSummary[]; readonly total: number };

/**
 * `/orgs/:orgId/incidents`: the incidents of the organization, newest first. The filters live in
 * the query (`?status=active&projectId=…&monitorId=…`) so a reload keeps them; `monitorId` only
 * arrives through the link of a monitor. The page reloads every 30 s with what is already loaded,
 * without going back to the skeleton.
 */
@Component({
  selector: 'ow-incidents-page',
  imports: [RouterLink, ProblemAlert, Status],
  template: `
    <div class="container page">
      <header class="page-header">
        <div class="page-heading">
          <h1 class="page-title">Incidents</h1>
          @if (data(); as loaded) {
            <p class="page-sub">{{ countText(loaded) }}</p>
          }
        </div>
      </header>

      @if (problem(); as failure) {
        <ow-problem-alert [problem]="failure">
          <button type="button" class="btn btn-secondary btn-sm" (click)="retry()">
            Try again
          </button>
        </ow-problem-alert>
      } @else if (data(); as loaded) {
        @if (loaded.items.length === 0 && !filtered() && !filterLoading()) {
          <section class="empty">
            <h2 class="empty-title">No incidents yet</h2>
            <p class="empty-text">
              An incident opens when a monitor fails its checks several times in a row, and closes
              by itself when the monitor recovers.
            </p>
          </section>
        } @else {
          <div class="filters">
            <div class="chips" role="group" aria-label="Filter by status">
              @for (option of filterOptions; track option) {
                <button
                  type="button"
                  class="chip"
                  [attr.aria-pressed]="statusFilter() === option"
                  (click)="setStatus(option)"
                >
                  {{ filterLabel(option) }}
                </button>
              }
            </div>
            <div class="filter-select">
              <label class="field-label" for="incident-project">Project</label>
              <select
                id="incident-project"
                class="input select"
                (change)="setProject($any($event.target).value)"
              >
                <option value="" [selected]="projectId() === ''">All projects</option>
                @for (project of projects().items; track project.id) {
                  <option [value]="project.id" [selected]="project.id === projectId()">
                    {{ project.name }}
                  </option>
                }
              </select>
            </div>
            <!-- With no results, the empty state below has its own «Clear filters»: only one is shown. -->
            @if (filtered() && (loaded.items.length > 0 || filterLoading())) {
              <button type="button" class="btn btn-secondary" (click)="clearFilters()">
                Clear filters
              </button>
            }
          </div>

          @if (monitorId() !== '') {
            <p class="filter-note">{{ monitorNote(loaded) }}</p>
          }

          @if (loaded.items.length === 0 && filterLoading()) {
            <div aria-busy="true">
              <p class="visually-hidden" role="status">Loading</p>
              <span class="skeleton row-skeleton" aria-hidden="true"></span>
            </div>
          } @else if (loaded.items.length === 0) {
            <section class="empty">
              <p class="empty-text">No incidents match these filters.</p>
              <button type="button" class="btn btn-secondary" (click)="clearFilters()">
                Clear filters
              </button>
            </section>
          } @else {
            <!-- The roles are explicit: under 760 px the rows are grids, and some browsers then drop the table semantics. -->
            <table class="data-table incident-table" role="table" aria-label="Incidents">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col" class="c-status">Status</th>
                  <th role="columnheader" scope="col" class="c-monitor">Monitor</th>
                  <th role="columnheader" scope="col" class="c-project">Project</th>
                  <th role="columnheader" scope="col" class="c-cause">Cause</th>
                  <th role="columnheader" scope="col" class="c-opened">Opened</th>
                  <th role="columnheader" scope="col" class="c-duration">Duration</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                @for (incident of loaded.items; track incident.id) {
                  <tr role="row">
                    <td role="cell" class="c-status"><ow-status [state]="incident.status" /></td>
                    <td role="cell" class="c-monitor cell-name">
                      <a class="row-link" [routerLink]="detailLink(incident)">{{
                        incident.monitorName
                      }}</a>
                    </td>
                    <td role="cell" class="c-project">{{ project(incident) }}</td>
                    <td role="cell" class="c-cause mono">
                      {{ incident.cause }}@if (incident.causeHttpStatus) {
                        {{ incident.causeHttpStatus }}
                      }
                    </td>
                    <td role="cell" class="c-opened mono" [attr.title]="openedTitle(incident)">
                      {{ opened(incident) }}
                    </td>
                    <td role="cell" class="c-duration" [class.mono]="!active(incident)">
                      {{ elapsed(incident) }}
                    </td>
                  </tr>
                }
              </tbody>
            </table>
            @if (loaded.items.length < loaded.total) {
              <button
                type="button"
                class="btn btn-secondary more"
                [disabled]="loadingMore()"
                [attr.aria-busy]="loadingMore()"
                (click)="showMore()"
              >
                Show {{ pageSize }} more
              </button>
            }
            @if (moreProblem(); as failure) {
              <ow-problem-alert [problem]="failure" />
            }
          }
        }
      } @else {
        <div aria-busy="true">
          <p class="visually-hidden" role="status">Loading</p>
          @for (row of skeletonRows; track row) {
            <span class="skeleton row-skeleton" aria-hidden="true"></span>
          }
        </div>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IncidentsPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(IncidentApi);
  private readonly directory = inject(DirectoryService);
  private readonly now = injectNow();

  protected readonly pageSize = PAGE_SIZE;
  protected readonly filterOptions: readonly StatusFilter[] = ['all', 'active', 'resolved'];
  protected readonly skeletonRows = [1, 2, 3, 4];

  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  private readonly query = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });

  protected readonly orgId = computed(() => this.params().get('orgId') ?? '');
  protected readonly statusFilter = computed(() => parseStatusFilter(this.query().get('status')));
  protected readonly projectId = computed(() => this.query().get('projectId') ?? '');
  protected readonly monitorId = computed(() => this.query().get('monitorId') ?? '');
  protected readonly filtered = computed(
    () => this.statusFilter() !== 'all' || this.projectId() !== '' || this.monitorId() !== '',
  );
  protected readonly projects = computed(() => this.directory.projectsOf(this.orgId()));

  protected readonly data = signal<Data | null>(null);
  protected readonly problem = signal<Problem | null>(null);
  protected readonly loadingMore = signal(false);
  protected readonly moreProblem = signal<Problem | null>(null);
  /** A new filter is on its way: what is on screen is the answer to the old one. */
  protected readonly filterLoading = signal(false);
  private readonly pages = signal(1);
  private generation = 0;
  private lastScope: string | null = null;

  constructor() {
    effect(() => {
      const orgId = this.orgId();
      untracked(() => void this.directory.loadProjects(orgId));
    });

    // A new organization or filter starts again from the first page; the first one shows the skeleton.
    effect(() => {
      const scope = [this.orgId(), this.statusFilter(), this.projectId(), this.monitorId()].join('|');
      untracked(() => {
        const first = this.lastScope === null || this.lastScope.split('|')[0] !== this.orgId();
        this.lastScope = scope;
        this.pages.set(1);
        void this.load(first ? 'initial' : 'filter');
      });
    });

    injectVisibleRefresh(() => void this.load('refresh'));
    inject(DestroyRef).onDestroy(() => this.generation++);
  }

  private async load(mode: 'initial' | 'filter' | 'refresh' | 'more'): Promise<void> {
    const generation = ++this.generation;
    if (mode === 'filter') this.filterLoading.set(true);
    if (mode === 'initial') {
      this.data.set(null);
      this.problem.set(null);
    }
    const orgId = this.orgId();
    const status = apiStatusOf(this.statusFilter());
    const projectId = this.projectId();
    const monitorId = this.monitorId();
    try {
      const pages = await Promise.all(
        Array.from({ length: this.pages() }, (_, page) =>
          this.api.list(orgId, {
            ...(status ? { status } : {}),
            ...(projectId ? { projectId } : {}),
            ...(monitorId ? { monitorId } : {}),
            page,
            size: PAGE_SIZE,
          }),
        ),
      );
      if (generation !== this.generation) return;
      this.data.set({
        items: pages.flatMap((page) => page.items),
        total: pages[pages.length - 1]?.total ?? 0,
      });
      this.problem.set(null);
      this.moreProblem.set(null);
    } catch (error) {
      if (generation !== this.generation) return;
      if (mode === 'more') {
        // The page that was asked for did not arrive: say so, and go back to what is on screen.
        this.pages.update((pages) => pages - 1);
        this.moreProblem.set(toProblem(error));
      } else if (mode !== 'refresh' || this.data() === null) {
        // A refresh that fails leaves what is on screen; the next one tries again.
        this.problem.set(toProblem(error));
      }
    } finally {
      if (generation === this.generation) {
        this.loadingMore.set(false);
        this.filterLoading.set(false);
      }
    }
  }

  protected retry(): void {
    this.problem.set(null);
    this.data.set(null);
    void this.load('initial');
  }

  protected showMore(): void {
    if (this.loadingMore()) return;
    this.loadingMore.set(true);
    this.moreProblem.set(null);
    this.pages.update((pages) => pages + 1);
    void this.load('more');
  }

  protected setStatus(filter: StatusFilter): void {
    this.navigate({ status: filter === 'all' ? null : filter });
  }

  protected setProject(projectId: string): void {
    this.navigate({ projectId: projectId === '' ? null : projectId });
  }

  protected clearFilters(): void {
    this.navigate({ status: null, projectId: null, monitorId: null });
  }

  private navigate(change: Record<string, string | null>): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: change,
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected filterLabel(filter: StatusFilter): string {
    return FILTER_LABELS[filter];
  }

  protected countText(data: Data): string {
    return `${data.total} ${data.total === 1 ? 'incident' : 'incidents'}`;
  }

  /** The name of the monitor comes from the first result; with none, a generic phrase. */
  protected monitorNote(data: Data): string {
    const name = data.items[0]?.monitorName;
    return name ? `Showing the incidents of ${name}.` : 'Showing the incidents of one monitor.';
  }

  protected detailLink(incident: IncidentSummary): string[] {
    return ['/orgs', this.orgId(), 'incidents', incident.id ?? ''];
  }

  /** The name of the project, or `Deleted project`; a dash while the projects are still loading. */
  protected project(incident: IncidentSummary): string {
    const projects = this.projects();
    return projects.status === 'ready'
      ? projectNameOf(incident.projectId, projects.items)
      : EMPTY_VALUE;
  }

  protected active = (incident: IncidentSummary) => isActiveStatus(incident.status);

  protected opened(incident: IncidentSummary): string {
    return incident.openedAt ? formatCheckTime(incident.openedAt, this.now()) : EMPTY_VALUE;
  }

  protected openedTitle(incident: IncidentSummary): string | null {
    return incident.openedAt ? formatDateTime(incident.openedAt) : null;
  }

  protected elapsed(incident: IncidentSummary): string {
    return incidentElapsed(incident, this.now());
  }
}

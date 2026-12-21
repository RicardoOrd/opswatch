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
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { debounceTime, map } from 'rxjs';
import { DirectoryService } from '../../core/directory/directory.service';
import { ActiveIncidents, IncidentApi } from '../../core/incidents/incident-api';
import {
  EMPTY_VALUE,
  formatAgo,
  formatDateTime,
  formatMs,
  formatNextCheck,
  formatSince,
  splitUrl,
} from '../../core/format/format';
import {
  Monitor,
  MonitoringApi,
  MonitorStatus,
  MonitorSummary,
} from '../../core/monitoring/monitoring-api';
import { can } from '../../core/permissions/permissions';
import { Problem, toProblem } from '../../core/problem/problem';
import { injectNow, injectVisibleRefresh } from '../../core/timers/page-timers';
import { Icon } from '../../shared/icons/icon';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { Status, StatusGlyph, kindOf, labelOf } from '../../shared/ui/status';
import { MAX_NOTICES, ProjectIncidentNotices } from '../incidents/incident-notices';

/** The order of the summary tiles: the one that asks for action first. */
export const SUMMARY_STATUSES: readonly MonitorStatus[] = [
  'DOWN',
  'DEGRADED',
  'UP',
  'PAUSED',
  'PENDING',
];

/** How long the search waits after the last key before it asks the API. */
export const SEARCH_DEBOUNCE_MS = 300;

type Data = { readonly summary: MonitorSummary; readonly monitors: readonly Monitor[] };

/**
 * `/orgs/:orgId/projects/:projectId/monitors`: the summary tiles (they are the status filter), the
 * search and the table. The filters live in the query (`?status=DOWN&q=pay`) so a reload keeps
 * them. The list reloads itself every 30 s without going back to the skeleton.
 */
@Component({
  selector: 'ow-monitors-page',
  imports: [
    RouterLink,
    ReactiveFormsModule,
    ProblemAlert,
    Icon,
    Status,
    StatusGlyph,
    ProjectIncidentNotices,
  ],
  template: `
    <div class="container page">
      <header class="page-header">
        <div class="page-heading">
          <h1 class="page-title">Monitors</h1>
          <p class="page-sub">
            {{ projectName() }}
            @if (data(); as loaded) {
              <span class="dot" aria-hidden="true">·</span>
              {{ total(loaded) }}
            }
          </p>
        </div>
        @if (canWrite()) {
          <div class="page-actions">
            <a class="btn btn-primary" [routerLink]="newLink()">
              <ow-icon name="plus" />
              <span>New monitor</span>
            </a>
          </div>
        }
      </header>

      @if (problem(); as failure) {
        <ow-problem-alert [problem]="failure">
          <button type="button" class="btn btn-secondary btn-sm" (click)="retry()">
            Try again
          </button>
        </ow-problem-alert>
      } @else if (data(); as loaded) {
        @if (loaded.summary.total === 0) {
          <section class="empty">
            <h2 class="empty-title">No monitors yet</h2>
            <p class="empty-text">
              A monitor checks an address on a schedule and opens an incident when it stops
              answering.
            </p>
            @if (canWrite()) {
              <a class="btn btn-primary" [routerLink]="newLink()">New monitor</a>
            } @else {
              <p class="empty-text">Only an owner, an admin or a member can create a monitor.</p>
            }
          </section>
        } @else {
          @if (notices(); as active) {
            <ow-project-incident-notices
              [orgId]="orgId()"
              [projectId]="projectId()"
              [incidents]="active.items"
              [total]="active.total"
              [now]="now()"
            />
          }
          <div class="tiles" role="group" aria-label="Filter by status">
            @for (status of statuses; track status) {
              <button
                type="button"
                class="tile"
                [attr.aria-pressed]="activeStatus() === status"
                (click)="toggleStatus(status)"
              >
                <span class="tile-count mono">{{ count(loaded, status) }}</span
                >&ngsp;<span class="tile-label st-{{ kind(status) }}">
                  <ow-status-glyph [kind]="kind(status)" />
                  <span>{{ label(status) }}</span>
                </span>
              </button>
            }
          </div>

          <div class="toolbar">
            <div class="search">
              <ow-icon name="magnifying-glass" class="search-icon" />
              <label class="visually-hidden" for="monitor-search">Search by name</label>
              <input
                id="monitor-search"
                class="input search-input"
                type="search"
                placeholder="Search by name"
                autocomplete="off"
                maxlength="100"
                [formControl]="search"
              />
            </div>
            <p class="toolbar-count" aria-live="polite">{{ shown(loaded) }}</p>
          </div>

          @if (loaded.monitors.length === 0) {
            <section class="empty">
              <p class="empty-text">No monitors match these filters.</p>
              <button type="button" class="btn btn-secondary" (click)="clearFilters()">
                Clear filters
              </button>
            </section>
          } @else {
            <!-- The roles are explicit: under 760 px the rows are grids, and some browsers then drop the table semantics. -->
            <table class="data-table monitor-table" role="table" aria-label="Monitors">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col" class="c-status">Status</th>
                  <th role="columnheader" scope="col" class="c-name" aria-sort="ascending">Name</th>
                  <th role="columnheader" scope="col" class="c-url">URL</th>
                  <th role="columnheader" scope="col" class="c-method">Method</th>
                  <th role="columnheader" scope="col" class="c-resp num">Last response</th>
                  <th role="columnheader" scope="col" class="c-http num">HTTP</th>
                  <th role="columnheader" scope="col" class="c-checked">Checked</th>
                  <th role="columnheader" scope="col" class="c-since">In this state</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                @for (monitor of loaded.monitors; track monitor.id) {
                  <tr role="row">
                    <td role="cell" class="c-status">
                      <ow-status [state]="monitor.state?.status" />
                    </td>
                    <td role="cell" class="c-name cell-name">
                      <a class="row-link" [routerLink]="detailLink(monitor)">{{ monitor.name }}</a>
                    </td>
                    <td role="cell" class="c-url mono url">
                      @for (piece of pieces(monitor.url); track $index) {
                        <span>{{ piece }}</span><wbr />
                      }
                    </td>
                    <td role="cell" class="c-method">{{ monitor.httpMethod }}</td>
                    <td role="cell" class="c-resp num mono">{{ ms(monitor.state?.lastResponseTimeMs) }}</td>
                    <td role="cell" class="c-http num mono">{{ monitor.state?.lastHttpStatus ?? empty }}</td>
                    <td role="cell" class="c-checked" [attr.title]="checkedTitle(monitor)">
                      {{ checked(monitor) }}
                    </td>
                    <td role="cell" class="c-since">{{ since(monitor) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }
        }
      } @else {
        <div aria-busy="true">
          <p class="visually-hidden" role="status">Loading</p>
          <div class="tiles" aria-hidden="true">
            @for (status of statuses; track status) {
              <span class="tile tile-skeleton"><span class="skeleton"></span></span>
            }
          </div>
          @for (row of skeletonRows; track row) {
            <span class="skeleton row-skeleton" aria-hidden="true"></span>
          }
        </div>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MonitorsPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(MonitoringApi);
  private readonly directory = inject(DirectoryService);
  protected readonly now = injectNow();
  private readonly incidents = inject(IncidentApi);

  protected readonly statuses = SUMMARY_STATUSES;
  protected readonly skeletonRows = [1, 2, 3, 4];
  protected readonly empty = EMPTY_VALUE;

  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  private readonly query = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });

  protected readonly orgId = computed(() => this.params().get('orgId') ?? '');
  protected readonly projectId = computed(() => this.params().get('projectId') ?? '');
  protected readonly activeStatus = computed<MonitorStatus | null>(() => {
    const value = this.query().get('status');
    return SUMMARY_STATUSES.find((status) => status === value) ?? null;
  });
  protected readonly q = computed(() => (this.query().get('q') ?? '').trim());

  protected readonly canWrite = computed(() =>
    can(this.directory.roleOf(this.orgId()), 'MONITOR_WRITE'),
  );
  protected readonly projectName = computed(
    () => this.directory.projectsOf(this.orgId()).items.find((p) => p.id === this.projectId())?.name,
  );
  protected readonly newLink = computed(() => [
    '/orgs',
    this.orgId(),
    'projects',
    this.projectId(),
    'monitors',
    'new',
  ]);

  protected readonly search = new FormControl('', { nonNullable: true });
  protected readonly data = signal<Data | null>(null);
  protected readonly problem = signal<Problem | null>(null);
  /** The active incidents of the project, for the notices above the tiles. */
  protected readonly notices = signal<ActiveIncidents | null>(null);
  private generation = 0;
  private noticeGeneration = 0;
  private lastProject: string | null = null;

  constructor() {
    void this.directory.loadOrganizations();
    // The search box follows the address (a link or «Clear filters» changes it), and the address
    // follows the box a moment after the last key.
    effect(() => {
      const q = this.q();
      untracked(() => {
        if (this.search.value.trim() !== q) {
          this.search.setValue(q, { emitEvent: false });
        }
      });
    });
    this.search.valueChanges
      .pipe(
        map((text) => text.trim()),
        debounceTime(SEARCH_DEBOUNCE_MS),
        takeUntilDestroyed(),
      )
      .subscribe((q) => {
        if (q !== this.q()) this.navigate({ q });
      });

    // A new project, status or search asks again; the first time also shows the skeleton.
    effect(() => {
      const projectId = this.projectId();
      this.activeStatus();
      this.q();
      untracked(() => {
        const first = projectId !== this.lastProject;
        this.lastProject = projectId;
        void this.load(first ? 'initial' : 'filter');
      });
    });

    injectVisibleRefresh(() => void this.load('refresh'));
    inject(DestroyRef).onDestroy(() => {
      this.generation++;
      this.noticeGeneration++;
    });
  }

  private async load(mode: 'initial' | 'filter' | 'refresh'): Promise<void> {
    const generation = ++this.generation;
    const projectId = this.projectId();
    if (mode === 'initial') {
      this.data.set(null);
      this.problem.set(null);
      this.notices.set(null);
    }
    // The search and the status filter do not change the incidents of the project.
    if (mode !== 'filter') void this.loadNotices();
    try {
      const [summary, monitors] = await Promise.all([
        this.api.summary(projectId),
        this.api.list(projectId, {
          ...(this.activeStatus() ? { status: this.activeStatus() as string } : {}),
          ...(this.q() ? { q: this.q() } : {}),
        }),
      ]);
      if (generation !== this.generation) return;
      this.data.set({ summary, monitors });
      this.problem.set(null);
    } catch (error) {
      if (generation !== this.generation) return;
      // A refresh that fails leaves what is on screen; the next one tries again.
      if (mode !== 'refresh' || this.data() === null) {
        this.problem.set(toProblem(error));
      }
    }
  }

  /** Best effort: a notice that cannot be read is left out, and the page works without it. */
  private async loadNotices(): Promise<void> {
    const generation = ++this.noticeGeneration;
    const orgId = this.orgId();
    const projectId = this.projectId();
    try {
      const active = await this.incidents.active(orgId, { projectId }, MAX_NOTICES);
      if (generation === this.noticeGeneration) this.notices.set(active);
    } catch {
      // Keep what is on screen; the next reload tries again.
    }
  }

  protected retry(): void {
    this.problem.set(null);
    this.data.set(null);
    void this.load('initial');
  }

  protected toggleStatus(status: MonitorStatus): void {
    this.navigate({ status: this.activeStatus() === status ? null : status });
  }

  protected clearFilters(): void {
    this.search.setValue('', { emitEvent: false });
    this.navigate({ status: null, q: null });
  }

  private navigate(change: { status?: string | null; q?: string | null }): void {
    const queryParams: Record<string, string | null> = {};
    if ('status' in change) queryParams['status'] = change.status ?? null;
    if ('q' in change) queryParams['q'] = change.q ? change.q : null;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected kind = kindOf;
  protected label = labelOf;
  protected ms = formatMs;
  protected pieces = (url: string | undefined) => splitUrl(url ?? '');

  protected count(data: Data, status: MonitorStatus): number {
    return data.summary.byStatus?.[status] ?? 0;
  }

  protected total(data: Data): string {
    const total = data.summary.total ?? 0;
    return `${total} ${total === 1 ? 'monitor' : 'monitors'}`;
  }

  protected shown(data: Data): string {
    const total = data.summary.total ?? 0;
    return data.monitors.length === total
      ? this.total(data)
      : `${data.monitors.length} of ${total} monitors`;
  }

  protected detailLink(monitor: Monitor): string[] {
    return ['/orgs', this.orgId(), 'projects', this.projectId(), 'monitors', monitor.id ?? ''];
  }

  /** `18 s ago`; a monitor that was never checked says when the first check comes. */
  protected checked(monitor: Monitor): string {
    const state = monitor.state;
    if (state?.lastCheckedAt) {
      return formatAgo(state.lastCheckedAt, this.now());
    }
    return state?.status === 'PENDING' && state.nextCheckAt
      ? formatNextCheck(state.nextCheckAt, this.now())
      : EMPTY_VALUE;
  }

  protected checkedTitle(monitor: Monitor): string | null {
    const at = monitor.state?.lastCheckedAt;
    return at ? formatDateTime(at) : null;
  }

  protected since(monitor: Monitor): string {
    return formatSince(monitor.state?.statusChangedAt, this.now());
  }
}

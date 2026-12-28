import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ChartCheck } from '../../core/chart/chart';
import { DirectoryService } from '../../core/directory/directory.service';
import { ActiveIncident, IncidentApi } from '../../core/incidents/incident-api';
import {
  EMPTY_VALUE,
  formatCheckTime,
  formatDate,
  formatDateTime,
  formatAgo,
  formatInt,
  formatMs,
  formatNextCheck,
  formatPercent,
  formatSince,
  isoOf,
  splitUrl,
} from '../../core/format/format';
import {
  CheckRecord,
  Monitor,
  MonitoringApi,
  MonitorStats,
  StatsWindow,
} from '../../core/monitoring/monitoring-api';
import { Versioned } from '../../core/http/versioned';
import { can } from '../../core/permissions/permissions';
import { Problem, isRuleViolation, ruleViolationText, toProblem } from '../../core/problem/problem';
import { injectCompact, injectNow, injectVisibleRefresh } from '../../core/timers/page-timers';
import { ToastService } from '../../core/toast/toast.service';
import { ShellNotFound } from '../../shell/shell-not-found';
import { Icon } from '../../shared/icons/icon';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { Status, labelOf } from '../../shared/ui/status';
import { MonitorIncidentNotice } from '../incidents/incident-notices';
import { ResponseChart } from './response-chart';

const WINDOWS: readonly StatsWindow[] = ['24h', '7d', '30d'];
const CHECKS_LIMIT = 200;
const PAGE_DESKTOP = 25;
const PAGE_COMPACT = 10;

type Mode = 'initial' | 'refresh';

/**
 * `…/monitors/:monitorId`: the state of one monitor with the chart of its latest 200 checks, the
 * statistics by window, its configuration and the recent checks. The monitor, the checks and the
 * statistics load apart, so one that fails does not take down the others. Everything reloads every
 * 30 s while the tab is visible, without a skeleton.
 */
@Component({
  selector: 'ow-monitor-detail-page',
  imports: [
    RouterLink,
    ProblemAlert,
    ConfirmDialog,
    ShellNotFound,
    Status,
    Icon,
    ResponseChart,
    MonitorIncidentNotice,
  ],
  template: `
    @if (notFound()) {
      <ow-shell-not-found title="Monitor not found" />
    } @else {
      <div class="container page">
        <nav aria-label="Breadcrumb" class="crumbs">
          <ol>
            <li><a class="link" [routerLink]="listLink()">Monitors</a></li>
            @if (monitor(); as current) {
              <li aria-current="page">{{ current.name }}</li>
            }
          </ol>
        </nav>

        @if (monitor(); as current) {
          <header class="page-header detail-header">
            <div class="page-heading">
              <h1 class="page-title">{{ current.name }}</h1>
              <p class="meta">
                <ow-status variant="large" [state]="current.state?.status" />
                <span>{{ stateDuration(current) }}</span>
                @if (current.state?.lastCheckedAt; as at) {
                  <span class="dot" aria-hidden="true">·</span>
                  <span [attr.title]="dateTime(at)">Checked {{ ago(at) }}</span>
                }
                @if (nextCheck(current); as next) {
                  <span class="dot" aria-hidden="true">·</span>
                  <span>{{ next }}</span>
                }
              </p>
            </div>
            <div class="page-actions">
              <a
                class="btn btn-secondary"
                [routerLink]="historyLink()"
                [queryParams]="historyQuery()"
                >Incident history</a
              >
              @if (canWrite()) {
                @if (current.state?.status === 'PAUSED') {
                  <button
                    type="button"
                    class="btn btn-secondary"
                    [disabled]="acting()"
                    (click)="resume()"
                  >
                    <ow-icon name="play" />
                    <span>Resume</span>
                  </button>
                } @else {
                  <button
                    type="button"
                    class="btn btn-secondary"
                    [disabled]="acting()"
                    (click)="pause()"
                  >
                    <ow-icon name="pause" />
                    <span>Pause</span>
                  </button>
                }
                <a class="btn btn-secondary" [routerLink]="editLink()">
                  <ow-icon name="pencil-simple" />
                  <span>Edit</span>
                </a>
                <button type="button" class="btn btn-danger-outline" (click)="confirming.set(true)">
                  <ow-icon name="trash" />
                  <span>Delete</span>
                </button>
              }
            </div>
          </header>

          <p class="target">
            <span class="method">{{ current.httpMethod }}</span>
            <span class="mono url">
              @for (piece of pieces(current.url); track $index) {
                <span>{{ piece }}</span><wbr />
              }
            </span>
          </p>

          <ow-monitor-incident-notice [orgId]="orgId" [entry]="incident()" />

          @if (actionProblem(); as failure) {
            <ow-problem-alert
              [problem]="failure"
              [text]="ruleText(failure)"
              [quiet]="isRuleViolation(failure)"
            />
          }

          <div class="detail-grid">
            <section class="panel panel-wide" aria-labelledby="chart-heading">
              <div class="panel-head">
                <h2 class="section-title" id="chart-heading">Response time</h2>
                @if (checks(); as recorded) {
                  <span class="panel-meta"
                    >last {{ count(recorded.length) }} {{ recorded.length === 1 ? 'check' : 'checks' }}</span
                  >
                }
              </div>
              @if (checks(); as recorded) {
                <ow-response-chart
                  [checks]="chartChecks()"
                  [thresholdMs]="current.degradedThresholdMs ?? null"
                />
              } @else if (checksProblem(); as failure) {
                <ow-problem-alert [problem]="failure">
                  <button type="button" class="btn btn-secondary btn-sm" (click)="retryChecks()">
                    Try again
                  </button>
                </ow-problem-alert>
              } @else {
                <div aria-busy="true">
                  <p class="visually-hidden" role="status">Loading</p>
                  <span class="skeleton chart-skeleton" aria-hidden="true"></span>
                </div>
              }
            </section>

            <section class="panel panel-side" aria-labelledby="stats-heading">
              <div class="panel-head">
                <h2 class="section-title" id="stats-heading">Statistics</h2>
              </div>
              @if (compact()) {
                <fieldset class="window-picker">
                  <legend class="visually-hidden">Window</legend>
                  <div class="segmented">
                    @for (option of windows; track option) {
                      <label class="segment">
                        <input
                          type="radio"
                          class="visually-hidden"
                          name="stats-window"
                          [value]="option"
                          [checked]="window() === option"
                          (change)="window.set(option)"
                        />
                        <span class="mono">{{ option }}</span>
                      </label>
                    }
                  </div>
                </fieldset>
              }
              @if (statsProblem(); as failure) {
                <ow-problem-alert [problem]="failure">
                  <button type="button" class="btn btn-secondary btn-sm" (click)="retryStats()">
                    Try again
                  </button>
                </ow-problem-alert>
              } @else if (statsReady()) {
                <table class="data-table stats-table" aria-label="Statistics">
                  <thead>
                    <tr>
                      <th scope="col"><span class="visually-hidden">Measure</span></th>
                      @for (option of visibleWindows(); track option) {
                        <th scope="col" class="num">{{ option }}</th>
                      }
                    </tr>
                  </thead>
                  <tbody>
                    <tr class="lead-row">
                      <th scope="row">Uptime</th>
                      @for (option of visibleWindows(); track option) {
                        <td class="num mono">{{ percent(stat(option)?.uptimePercent) }}</td>
                      }
                    </tr>
                    @for (row of countRows; track row.label) {
                      <tr>
                        <th scope="row">{{ row.label }}</th>
                        @for (option of visibleWindows(); track option) {
                          <td class="num mono">{{ int(stat(option)?.[row.field]) }}</td>
                        }
                      </tr>
                    }
                  </tbody>
                  <tbody>
                    <tr class="group-row">
                      <th scope="colgroup" [attr.colspan]="visibleWindows().length + 1">
                        Response time, ms
                      </th>
                    </tr>
                    @for (row of responseRows; track row.label) {
                      <tr>
                        <th scope="row">{{ row.label }}</th>
                        @for (option of visibleWindows(); track option) {
                          <td class="num mono">{{ int(stat(option)?.responseTimeMs?.[row.field]) }}</td>
                        }
                      </tr>
                    }
                  </tbody>
                  @if (reasons().length > 0) {
                    <tbody>
                      <tr class="group-row">
                        <th scope="colgroup" [attr.colspan]="visibleWindows().length + 1">
                          Failures by reason
                        </th>
                      </tr>
                      @for (reason of reasons(); track reason) {
                        <tr>
                          <th scope="row" class="mono reason">{{ reason }}</th>
                          @for (option of visibleWindows(); track option) {
                            <td class="num mono">{{ int(stat(option)?.failuresByReason?.[reason] ?? 0) }}</td>
                          }
                        </tr>
                      }
                    </tbody>
                  }
                </table>
              } @else {
                <div aria-busy="true">
                  <p class="visually-hidden" role="status">Loading</p>
                  @for (row of skeletonRows; track row) {
                    <span class="skeleton row-skeleton" aria-hidden="true"></span>
                  }
                </div>
              }
            </section>

            <section class="panel panel-config" aria-labelledby="config-heading">
              <div class="panel-head">
                <h2 class="section-title" id="config-heading">Configuration</h2>
              </div>
              <dl class="guides">
                <div class="guide">
                  <dt>Interval</dt>
                  <dd class="mono">{{ seconds(current.intervalSeconds) }}</dd>
                </div>
                <div class="guide">
                  <dt>Timeout</dt>
                  <dd class="mono">{{ ms(current.timeoutMs) }}</dd>
                </div>
                <div class="guide">
                  <dt>Degraded above</dt>
                  <dd class="mono">{{ degraded(current) }}</dd>
                </div>
                <div class="guide">
                  <dt>Expected status</dt>
                  <dd class="mono">
                    {{ current.expectedStatus?.min }} to {{ current.expectedStatus?.max }}
                  </dd>
                </div>
                <div class="guide">
                  <dt>Follow redirects</dt>
                  <dd>{{ current.followRedirects ? 'Yes' : 'No' }}</dd>
                </div>
                <div class="guide">
                  <dt>Down after</dt>
                  <dd class="mono">{{ checksLabel(current.failureThreshold, 'failed') }}</dd>
                </div>
                <div class="guide">
                  <dt>Recovered after</dt>
                  <dd class="mono">{{ checksLabel(current.recoveryThreshold, 'good') }}</dd>
                </div>
                @for (header of current.headers ?? []; track header.name) {
                  <div class="guide">
                    <dt>Header <span class="mono">{{ header.name }}</span></dt>
                    <dd>value set, hidden</dd>
                  </div>
                }
              </dl>
              <p class="caption">{{ stamps(current) }}</p>
            </section>

            <section class="panel panel-checks" aria-labelledby="checks-heading">
              <div class="panel-head">
                <h2 class="section-title" id="checks-heading">Recent checks</h2>
                @if (checks(); as recorded) {
                  @if (recorded.length > 0) {
                    <span class="panel-meta">
                      showing {{ visibleChecks().length }} of the latest {{ count(recorded.length) }}
                    </span>
                  }
                }
              </div>
              @if (checks(); as recorded) {
                @if (recorded.length === 0) {
                  <p class="no-chart">No checks yet.</p>
                } @else {
                  <table class="data-table checks-table" aria-label="Recent checks">
                    <thead>
                      <tr>
                        <th scope="col">Checked at</th>
                        <th scope="col">Status</th>
                        @if (compact()) {
                          <th scope="col">Result</th>
                        } @else {
                          <th scope="col" class="num">HTTP</th>
                          <th scope="col" class="num">Response</th>
                          <th scope="col">Failure reason</th>
                          <th scope="col">Detail</th>
                        }
                      </tr>
                    </thead>
                    <tbody>
                      @for (check of visibleChecks(); track check.checkedAt) {
                        <tr>
                          <td class="mono">
                            <time [attr.datetime]="check.checkedAt ? iso(check.checkedAt) : null">{{ checkTime(check) }}</time>
                          </td>
                          <td><ow-status [state]="check.status" /></td>
                          @if (compact()) {
                            <td class="mono">{{ result(check) }}</td>
                          } @else {
                            <td class="num mono">{{ check.httpStatus ?? empty }}</td>
                            <td class="num mono">{{ ms(check.responseTimeMs) }}</td>
                            <td class="mono reason">{{ check.failureReason ?? '' }}</td>
                            <td class="cell-wrap">{{ check.errorDetail ?? '' }}</td>
                          }
                        </tr>
                      }
                    </tbody>
                  </table>
                  @if (recorded.length > visibleChecks().length) {
                    <button type="button" class="btn btn-secondary more" (click)="showMore()">
                      Show {{ pageSize() }} more
                    </button>
                  }
                }
              } @else if (checksProblem(); as failure) {
                <ow-problem-alert [problem]="failure">
                  <button type="button" class="btn btn-secondary btn-sm" (click)="retryChecks()">
                    Try again
                  </button>
                </ow-problem-alert>
              } @else {
                <div aria-busy="true">
                  <p class="visually-hidden" role="status">Loading</p>
                  @for (row of skeletonRows; track row) {
                    <span class="skeleton row-skeleton" aria-hidden="true"></span>
                  }
                </div>
              }
            </section>
          </div>

          @if (confirming()) {
            <ow-confirm-dialog
              title="Delete monitor?"
              confirmLabel="Delete monitor"
              [busy]="deleting()"
              [problem]="deleteProblem()"
              (confirmed)="remove()"
              (dismissed)="closeDialog()"
            >
              <p>
                This deletes <strong>{{ current.name }}</strong
                >, its checks and its incidents.
              </p>
            </ow-confirm-dialog>
          }
        } @else if (monitorProblem(); as failure) {
          <ow-problem-alert [problem]="failure">
            <button type="button" class="btn btn-secondary btn-sm" (click)="retryAll()">
              Try again
            </button>
          </ow-problem-alert>
        } @else {
          <div aria-busy="true">
            <p class="visually-hidden" role="status">Loading</p>
            <span class="skeleton title-skeleton" aria-hidden="true"></span>
            @for (row of skeletonRows; track row) {
              <span class="skeleton row-skeleton" aria-hidden="true"></span>
            }
          </div>
        }
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MonitorDetailPage {
  private readonly params = inject(ActivatedRoute).snapshot.paramMap;
  protected readonly orgId = this.params.get('orgId') ?? '';
  protected readonly projectId = this.params.get('projectId') ?? '';
  private readonly monitorId = this.params.get('monitorId') ?? '';

  private readonly api = inject(MonitoringApi);
  private readonly incidents = inject(IncidentApi);
  private readonly directory = inject(DirectoryService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly now = injectNow();
  protected readonly compact = injectCompact();

  protected readonly windows = WINDOWS;
  protected readonly empty = EMPTY_VALUE;
  protected readonly skeletonRows = [1, 2, 3, 4];

  protected readonly monitor = signal<Monitor | null>(null);
  protected readonly monitorProblem = signal<Problem | null>(null);
  protected readonly notFound = signal(false);

  /** The active incident of the monitor, if it has one. Best effort: no notice if it cannot be read. */
  protected readonly incident = signal<ActiveIncident | null>(null);
  private incidentGeneration = 0;

  protected readonly checks = signal<readonly CheckRecord[] | null>(null);
  protected readonly checksProblem = signal<Problem | null>(null);
  protected readonly stats = signal<Readonly<Partial<Record<StatsWindow, MonitorStats>>>>({});
  protected readonly statsProblem = signal<Problem | null>(null);

  protected readonly window = signal<StatsWindow>('24h');
  protected readonly visibleWindows = computed(() => (this.compact() ? [this.window()] : WINDOWS));
  protected readonly statsReady = computed(() => Object.keys(this.stats()).length > 0);
  protected readonly reasons = computed(() => {
    const totals = new Map<string, number>();
    for (const stats of Object.values(this.stats())) {
      for (const [reason, count] of Object.entries(stats.failuresByReason ?? {})) {
        totals.set(reason, (totals.get(reason) ?? 0) + count);
      }
    }
    return [...totals.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([reason]) => reason);
  });

  protected readonly pages = signal(1);
  protected readonly pageSize = computed(() => (this.compact() ? PAGE_COMPACT : PAGE_DESKTOP));
  protected readonly visibleChecks = computed(() =>
    (this.checks() ?? []).slice(0, this.pageSize() * this.pages()),
  );
  /** From the oldest to the newest, as the chart wants them. */
  protected readonly chartChecks = computed<readonly ChartCheck[]>(() =>
    [...(this.checks() ?? [])].reverse().flatMap((check) =>
      check.checkedAt && check.status
        ? [
            {
              checkedAt: check.checkedAt,
              status: check.status,
              responseTimeMs: check.responseTimeMs ?? null,
              failureReason: check.failureReason ?? null,
            },
          ]
        : [],
    ),
  );

  protected readonly canWrite = computed(() =>
    can(this.directory.roleOf(this.orgId), 'MONITOR_WRITE'),
  );
  protected readonly acting = signal(false);
  protected readonly actionProblem = signal<Problem | null>(null);
  protected readonly confirming = signal(false);
  protected readonly deleting = signal(false);
  protected readonly deleteProblem = signal<Problem | null>(null);

  protected readonly countRows = [
    { label: 'Checks', field: 'totalChecks' },
    { label: 'Up', field: 'up' },
    { label: 'Degraded', field: 'degraded' },
    { label: 'Down', field: 'down' },
  ] as const;
  protected readonly responseRows = [
    { label: 'Average', field: 'avg' },
    { label: 'p50', field: 'p50' },
    { label: 'p95', field: 'p95' },
    { label: 'p99', field: 'p99' },
  ] as const;

  private generation = { monitor: 0, checks: 0, stats: 0 };

  constructor() {
    void this.directory.loadOrganizations();
    void this.loadAll('initial');
    injectVisibleRefresh(() => void this.loadAll('refresh'));
    inject(DestroyRef).onDestroy(() => {
      this.generation = { monitor: -1, checks: -1, stats: -1 };
      this.incidentGeneration = -1;
    });
  }

  protected listLink(): string[] {
    return ['/orgs', this.orgId, 'projects', this.projectId, 'monitors'];
  }

  protected editLink(): string[] {
    return [...this.listLink(), this.monitorId, 'edit'];
  }

  private loadAll(mode: Mode): Promise<unknown> {
    return Promise.all([
      this.loadMonitor(mode),
      this.loadChecks(mode),
      this.loadStats(mode),
      this.loadIncident(),
    ]);
  }

  private async loadIncident(): Promise<void> {
    const generation = ++this.incidentGeneration;
    try {
      const active = await this.incidents.active(this.orgId, { monitorId: this.monitorId }, 1);
      if (generation === this.incidentGeneration) this.incident.set(active.items[0] ?? null);
    } catch {
      // Keep what is on screen; the next reload tries again.
    }
  }

  protected historyLink(): string[] {
    return ['/orgs', this.orgId, 'incidents'];
  }

  protected historyQuery(): Record<string, string> {
    return { monitorId: this.monitorId };
  }

  protected retryAll(): void {
    this.monitorProblem.set(null);
    void this.loadAll('initial');
  }

  protected retryChecks(): void {
    this.checksProblem.set(null);
    void this.loadChecks('initial');
  }

  protected retryStats(): void {
    this.statsProblem.set(null);
    void this.loadStats('initial');
  }

  private async loadMonitor(mode: Mode): Promise<void> {
    const generation = ++this.generation.monitor;
    try {
      const loaded = await this.api.get(this.monitorId);
      if (generation !== this.generation.monitor) return;
      this.accept(loaded);
      this.monitorProblem.set(null);
    } catch (error) {
      if (generation !== this.generation.monitor) return;
      const problem = toProblem(error);
      if (problem.status === 404) {
        this.notFound.set(true);
      } else if (mode === 'initial' || this.monitor() === null) {
        this.monitorProblem.set(problem);
      }
    }
  }

  /** A monitor of another project is not found here, as for a monitor that does not exist. */
  private accept(loaded: Versioned<Monitor>): void {
    if (loaded.body.projectId !== this.projectId) {
      this.notFound.set(true);
      return;
    }
    // A reload that was already on its way must not put an older state over this one.
    this.generation.monitor++;
    this.monitor.set(loaded.body);
  }

  private async loadChecks(mode: Mode): Promise<void> {
    const generation = ++this.generation.checks;
    try {
      const checks = await this.api.checks(this.monitorId, CHECKS_LIMIT);
      if (generation !== this.generation.checks) return;
      this.checks.set(checks);
      this.checksProblem.set(null);
    } catch (error) {
      if (generation !== this.generation.checks) return;
      if (mode === 'initial' || this.checks() === null) {
        this.checksProblem.set(toProblem(error));
      }
    }
  }

  private async loadStats(mode: Mode): Promise<void> {
    const generation = ++this.generation.stats;
    try {
      const results = await Promise.all(WINDOWS.map((w) => this.api.stats(this.monitorId, w)));
      if (generation !== this.generation.stats) return;
      this.stats.set({ '24h': results[0], '7d': results[1], '30d': results[2] });
      this.statsProblem.set(null);
    } catch (error) {
      if (generation !== this.generation.stats) return;
      if (mode === 'initial' || !this.statsReady()) {
        this.statsProblem.set(toProblem(error));
      }
    }
  }

  protected showMore(): void {
    this.pages.update((pages) => pages + 1);
  }

  protected stat(window: StatsWindow): MonitorStats | undefined {
    return this.stats()[window];
  }

  protected readonly isRuleViolation = isRuleViolation;
  protected readonly ruleText = ruleViolationText;

  protected async pause(): Promise<void> {
    await this.change(() => this.api.pause(this.monitorId), 'Monitor paused');
  }

  protected async resume(): Promise<void> {
    await this.change(() => this.api.resume(this.monitorId), 'Monitor resumed');
  }

  private async change(request: () => Promise<Versioned<Monitor>>, message: string): Promise<void> {
    this.acting.set(true);
    this.actionProblem.set(null);
    try {
      this.accept(await request());
      this.toast.show(message);
      // Pausing resolves the active incident of the monitor, and resuming may bring a new one.
      void this.loadIncident();
    } catch (error) {
      const problem = toProblem(error);
      if (problem.status === 409 && problem.code === 'conflict') {
        // Someone else already paused or resumed it: show the state it really has.
        await this.loadMonitor('refresh');
      } else {
        this.actionProblem.set(problem);
      }
    } finally {
      this.acting.set(false);
    }
  }

  protected closeDialog(): void {
    this.confirming.set(false);
    this.deleteProblem.set(null);
  }

  protected async remove(): Promise<void> {
    this.deleting.set(true);
    this.deleteProblem.set(null);
    try {
      await this.api.remove(this.monitorId);
    } catch (error) {
      this.deleteProblem.set(toProblem(error));
      this.deleting.set(false);
      return;
    }
    this.toast.show('Monitor deleted');
    await this.router.navigate(this.listLink());
  }

  // Formats

  protected readonly count = formatInt;
  protected readonly int = formatInt;
  protected readonly ms = formatMs;
  protected readonly percent = formatPercent;
  protected readonly iso = isoOf;
  protected readonly dateTime = formatDateTime;
  protected pieces = (url: string | undefined) => splitUrl(url ?? '');

  protected ago(at: string): string {
    return formatAgo(at, this.now());
  }

  /** `Down for 16 min` */
  protected stateDuration(monitor: Monitor): string {
    const since = formatSince(monitor.state?.statusChangedAt, this.now());
    return `${labelOf(monitor.state?.status)} for ${since}`;
  }

  protected nextCheck(monitor: Monitor): string | null {
    if (monitor.state?.status === 'PAUSED' || !monitor.state?.nextCheckAt) return null;
    return formatNextCheck(monitor.state.nextCheckAt, this.now());
  }

  protected checkTime(check: CheckRecord): string {
    return check.checkedAt ? formatCheckTime(check.checkedAt, this.now()) : EMPTY_VALUE;
  }

  /** What a one-line row of a phone says: the reason of a failure, or the response time. */
  protected result(check: CheckRecord): string {
    return check.failureReason ?? formatMs(check.responseTimeMs);
  }

  protected seconds(value: number | undefined): string {
    return value === undefined ? EMPTY_VALUE : `${formatInt(value)} s`;
  }

  protected degraded(monitor: Monitor): string {
    return monitor.degradedThresholdMs === undefined || monitor.degradedThresholdMs === null
      ? 'Off'
      : formatMs(monitor.degradedThresholdMs);
  }

  protected checksLabel(value: number | undefined, kind: 'failed' | 'good'): string {
    return value === undefined ? EMPTY_VALUE : `${value} ${kind} ${value === 1 ? 'check' : 'checks'}`;
  }

  protected stamps(monitor: Monitor): string {
    const created = monitor.createdAt ? formatDate(monitor.createdAt) : EMPTY_VALUE;
    const updated = monitor.updatedAt ? formatDate(monitor.updatedAt) : EMPTY_VALUE;
    return `Created ${created}, updated ${updated}, version ${monitor.version ?? EMPTY_VALUE}.`;
  }
}

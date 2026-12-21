import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  computed,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DirectoryService } from '../../core/directory/directory.service';
import {
  EMPTY_VALUE,
  formatClock,
  formatClockShort,
  formatDay,
  formatDuration,
  formatSince,
  isoOf,
} from '../../core/format/format';
import { Incident, IncidentApi, TimelineEntry } from '../../core/incidents/incident-api';
import {
  incidentTitle,
  isActiveStatus,
  projectNameOf,
  resolutionText,
  timelineKind,
  timelineTitle,
} from '../../core/incidents/incident-view';
import { MonitoringApi } from '../../core/monitoring/monitoring-api';
import { can } from '../../core/permissions/permissions';
import { Problem, fieldMessages, toProblem } from '../../core/problem/problem';
import { injectNow, injectVisibleRefresh } from '../../core/timers/page-timers';
import { ToastService } from '../../core/toast/toast.service';
import { Field } from '../../shared/ui/field';
import { focusFirstInvalid } from '../../shared/ui/focus-invalid';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { Status, StatusGlyph } from '../../shared/ui/status';
import { ShellNotFound } from '../../shell/shell-not-found';

/** The longest note the API takes. */
export const NOTE_MAX = 500;

/**
 * `/orgs/:orgId/incidents/:incidentId`: one incident with its timeline, the action that fits its
 * state and role, and its details. Acknowledging updates the page from the answer, without a
 * reload; a refused acknowledge reloads the incident and says why. While the incident is active
 * the page reloads every 30 s without a skeleton.
 */
@Component({
  selector: 'ow-incident-detail-page',
  imports: [
    RouterLink,
    ReactiveFormsModule,
    Field,
    ProblemAlert,
    Status,
    StatusGlyph,
    ShellNotFound,
  ],
  template: `
    @if (notFound()) {
      <ow-shell-not-found title="Incident not found" />
    } @else {
      <div class="container page">
        <nav aria-label="Breadcrumb" class="crumbs">
          <ol>
            <li><a class="link" [routerLink]="listLink()">Incidents</a></li>
            <li aria-current="page">Incident</li>
          </ol>
        </nav>

        @if (incident(); as current) {
          <header class="page-header">
            <div class="page-heading">
              <h1 class="page-title">{{ title(current) }}</h1>
              <p class="meta">
                <ow-status variant="large" [state]="current.status" />
                <span>Opened {{ clockShort(current.openedAt) }}</span>
                <span class="dot" aria-hidden="true">·</span>
                <span>{{ progress(current) }}</span>
              </p>
            </div>
          </header>

          @if (actionProblem(); as failure) {
            <ow-problem-alert [problem]="failure" />
          }

          <div class="incident-grid">
            <section class="panel" aria-labelledby="timeline-heading">
              <h2 class="section-title" id="timeline-heading">Timeline</h2>
              <ol class="timeline">
                @for (entry of timeline(current); track $index) {
                  <li [class.enter]="$index === entered()">
                    <span class="node" [class]="'node st-' + entryKind(entry)"
                      ><ow-status-glyph [kind]="entryKind(entry)"
                    /></span>
                    <div>
                      <h3 class="timeline-title">
                        {{ entryTitle(entry) }}
                        <time [attr.datetime]="iso(entry.occurredAt)">{{ stamp(entry.occurredAt) }}</time>
                      </h3>
                      <p class="by">{{ by(entry) }}</p>
                      @if (entry.note) {
                        <blockquote class="note">{{ entry.note }}</blockquote>
                      }
                    </div>
                  </li>
                }
              </ol>
            </section>

            <div class="incident-side">
              @switch (current.status) {
                @case ('OPEN') {
                  @if (canAcknowledge()) {
                    <form
                      class="action-panel"
                      aria-labelledby="action-heading"
                      novalidate
                      (submit)="$event.preventDefault(); acknowledge()"
                    >
                      <h2 class="panel-title" id="action-heading">Acknowledge</h2>
                      <p class="section-text">
                        Tell the team someone is on it. The incident stays active until the monitor
                        recovers.
                      </p>
                      <ow-field
                        label="Note"
                        placeholder="What are you checking?"
                        autocomplete="off"
                        [maxlength]="noteMax"
                        [hint]="noteHint()"
                        [control]="ackForm"
                        [messages]="noteMessages"
                        [submitted]="submitted()"
                        [serverError]="noteError()"
                      />
                      <button
                        type="submit"
                        class="btn btn-primary"
                        [disabled]="acting()"
                        [attr.aria-busy]="acting()"
                      >
                        Acknowledge incident
                      </button>
                    </form>
                  } @else if (roleKnown()) {
                    <section class="action-panel" aria-labelledby="action-heading">
                      <h2 class="panel-title" id="action-heading">Open</h2>
                      <p class="section-text">Nobody has acknowledged this incident yet.</p>
                    </section>
                  }
                }
                @case ('ACKNOWLEDGED') {
                  <section class="action-panel" aria-labelledby="action-heading">
                    <h2 class="panel-title" id="action-heading">Acknowledged</h2>
                    <p>{{ acknowledgedSentence(current) }}</p>
                    <p class="section-text">{{ noManualResolve() }}</p>
                  </section>
                }
                @case ('RESOLVED') {
                  <section class="action-panel" aria-labelledby="action-heading">
                    <h2 class="panel-title" id="action-heading">Resolved</h2>
                    <p>{{ resolution(current.resolution) }}</p>
                  </section>
                }
              }

              <section class="panel" aria-labelledby="details-heading">
                <h2 class="section-title" id="details-heading">Details</h2>
                <dl class="guides">
                  <div class="guide">
                    <dt>Monitor</dt>
                    <dd>
                      @if (monitorLink(current); as target) {
                        <a class="link" [routerLink]="target">{{ current.monitorName }}</a>
                      } @else {
                        {{ current.monitorName }}
                      }
                    </dd>
                  </div>
                  <div class="guide">
                    <dt>Project</dt>
                    <dd>{{ projectName(current) }}</dd>
                  </div>
                  <div class="guide">
                    <dt>Cause</dt>
                    <dd class="mono">{{ current.cause }}</dd>
                  </div>
                  <div class="guide">
                    <dt>HTTP status</dt>
                    <dd [class.mono]="current.causeHttpStatus">
                      {{ current.causeHttpStatus ?? 'none, no response' }}
                    </dd>
                  </div>
                  <div class="guide">
                    <dt>Opened</dt>
                    <dd>{{ dayTime(current.openedAt) }}</dd>
                  </div>
                  <div class="guide">
                    <dt>Acknowledged</dt>
                    <dd>{{ acknowledgedDetail(current) }}</dd>
                  </div>
                  <div class="guide">
                    <dt>{{ active(current) ? 'Open for' : 'Duration' }}</dt>
                    <dd class="mono">{{ elapsed(current) }}</dd>
                  </div>
                  <div class="guide">
                    <dt>Resolved</dt>
                    <dd>{{ current.resolvedAt ? dayTime(current.resolvedAt) : 'not yet' }}</dd>
                  </div>
                </dl>
              </section>
            </div>
          </div>
        } @else if (loadProblem(); as failure) {
          <ow-problem-alert [problem]="failure">
            <button type="button" class="btn btn-secondary btn-sm" (click)="retry()">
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
export class IncidentDetailPage {
  private readonly params = inject(ActivatedRoute).snapshot.paramMap;
  protected readonly orgId = this.params.get('orgId') ?? '';
  private readonly incidentId = this.params.get('incidentId') ?? '';

  private readonly api = inject(IncidentApi);
  private readonly monitors = inject(MonitoringApi);
  private readonly directory = inject(DirectoryService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly now = injectNow();

  protected readonly noteMax = NOTE_MAX;
  protected readonly skeletonRows = [1, 2, 3, 4];
  protected readonly noteMessages = { maxlength: `Use at most ${NOTE_MAX} characters.` };

  protected readonly incident = signal<Incident | null>(null);
  protected readonly loadProblem = signal<Problem | null>(null);
  protected readonly notFound = signal(false);
  /** The index of the timeline entry that just arrived, for its entrance. */
  protected readonly entered = signal(-1);
  /** The recovery threshold of the monitor; `null` when the monitor no longer exists. */
  private readonly threshold = signal<number | null | undefined>(undefined);

  protected readonly ackForm = new FormControl('', {
    nonNullable: true,
    validators: [Validators.maxLength(NOTE_MAX)],
  });
  private readonly noteLength = toSignal(this.ackForm.valueChanges, { initialValue: '' });
  protected readonly noteHint = computed(
    () => `${this.noteLength().length} / ${NOTE_MAX}, optional, one line`,
  );
  protected readonly submitted = signal(false);
  protected readonly acting = signal(false);
  protected readonly actionProblem = signal<Problem | null>(null);
  private readonly serverErrors = signal<Readonly<Record<string, string>>>({});
  protected readonly noteError = computed(() => this.serverErrors()['note']);

  protected readonly projects = computed(() => this.directory.projectsOf(this.orgId));
  private readonly role = computed(() => this.directory.roleOf(this.orgId));
  protected readonly roleKnown = computed(() => this.role() !== null);
  protected readonly canAcknowledge = computed(() => can(this.role(), 'INCIDENT_ACKNOWLEDGE'));

  private generation = 0;

  constructor() {
    void this.directory.loadOrganizations();
    void this.directory.loadProjects(this.orgId);
    void this.load('initial');
    injectVisibleRefresh(() => {
      if (isActiveStatus(this.incident()?.status) && !this.acting()) void this.load('refresh');
    });
    inject(DestroyRef).onDestroy(() => (this.generation = -1));
  }

  protected listLink(): string[] {
    return ['/orgs', this.orgId, 'incidents'];
  }

  protected retry(): void {
    this.loadProblem.set(null);
    void this.load('initial');
  }

  private async load(mode: 'initial' | 'refresh'): Promise<void> {
    const generation = ++this.generation;
    try {
      const loaded = await this.api.get(this.incidentId);
      if (generation !== this.generation) return;
      this.accept(loaded);
      this.loadProblem.set(null);
    } catch (error) {
      if (generation !== this.generation) return;
      const problem = toProblem(error);
      if (problem.status === 404) {
        this.notFound.set(true);
      } else if (mode === 'initial' || this.incident() === null) {
        this.loadProblem.set(problem);
      }
    }
  }

  /** An incident of another organization is not found here, as for one that does not exist. */
  private accept(loaded: Incident): void {
    if (loaded.organizationId !== this.orgId) {
      this.notFound.set(true);
      return;
    }
    this.incident.set(loaded);
    if (loaded.status === 'ACKNOWLEDGED' && this.threshold() === undefined) {
      void this.loadThreshold(loaded.monitorId);
    }
  }

  /** The «after N good checks» of an acknowledged incident comes from the monitor, if it still exists. */
  private async loadThreshold(monitorId: string | undefined): Promise<void> {
    if (!monitorId) {
      this.threshold.set(null);
      return;
    }
    try {
      const monitor = (await this.monitors.get(monitorId)).body;
      this.threshold.set(monitor.recoveryThreshold ?? null);
    } catch {
      this.threshold.set(null);
    }
  }

  protected async acknowledge(): Promise<void> {
    // The app is zoneless: `[disabled]` only arrives with the next render, so a quick second click gets here.
    if (this.acting()) return;
    this.submitted.set(true);
    if (this.ackForm.invalid) {
      focusFirstInvalid(this.host, this.injector);
      return;
    }
    this.acting.set(true);
    this.actionProblem.set(null);
    this.serverErrors.set({});
    try {
      const updated = await this.api.acknowledge(this.incidentId, this.ackForm.value);
      // A reload that was already on its way must not put the older state over this one.
      this.generation++;
      this.accept(updated);
      this.entered.set((updated.timeline?.length ?? 1) - 1);
      this.ackForm.reset('');
      this.submitted.set(false);
      this.toast.show('Incident acknowledged');
    } catch (error) {
      const problem = toProblem(error);
      this.serverErrors.set(fieldMessages(problem));
      this.actionProblem.set(problem);
      if (problem.status === 409) {
        // Somebody else acknowledged it, or it recovered: show the state it really has.
        await this.load('refresh');
      } else {
        focusFirstInvalid(this.host, this.injector);
      }
    } finally {
      this.acting.set(false);
    }
  }

  // Display

  protected readonly iso = (at: string | undefined) => (at ? isoOf(at) : null);
  protected active = (incident: Incident) => isActiveStatus(incident.status);
  protected resolution = resolutionText;
  protected entryTitle = (entry: TimelineEntry) => timelineTitle(entry.type);
  protected entryKind = (entry: TimelineEntry) => timelineKind(entry.type);

  protected title(incident: Incident): string {
    return incidentTitle(incident.monitorName, incident.status);
  }

  protected clockShort(at: string | undefined): string {
    return at ? formatClockShort(at) : EMPTY_VALUE;
  }

  /** `16 min so far` while it is going on, `lasted 16 min` once resolved. */
  protected progress(incident: Incident): string {
    if (isActiveStatus(incident.status)) {
      return `${formatSince(incident.openedAt, this.now())} so far`;
    }
    return incident.durationSeconds === undefined || incident.durationSeconds === null
      ? ''
      : `lasted ${formatDuration(incident.durationSeconds)}`;
  }

  protected elapsed(incident: Incident): string {
    if (isActiveStatus(incident.status)) {
      return formatSince(incident.openedAt, this.now());
    }
    return incident.durationSeconds === undefined || incident.durationSeconds === null
      ? EMPTY_VALUE
      : formatDuration(incident.durationSeconds);
  }

  protected timeline(incident: Incident): readonly TimelineEntry[] {
    return incident.timeline ?? [];
  }

  /** `Dec 18, 09:14:00` */
  protected stamp(at: string | undefined): string {
    return at ? `${formatDay(at)}, ${formatClock(at)}` : EMPTY_VALUE;
  }

  /** `Dec 18, 09:14` */
  protected dayTime(at: string | undefined): string {
    return at ? `${formatDay(at)}, ${formatClockShort(at)}` : EMPTY_VALUE;
  }

  protected by(entry: TimelineEntry): string {
    return entry.actor?.displayName ? `by ${entry.actor.displayName}` : 'by OpsWatch';
  }

  protected acknowledgedSentence(incident: Incident): string {
    const who = incident.acknowledgedBy?.displayName ?? 'A deleted account';
    return `${who} acknowledged this incident at ${this.clockShort(incident.acknowledgedAt)}.`;
  }

  protected acknowledgedDetail(incident: Incident): string {
    if (!incident.acknowledgedAt) return 'not yet';
    const who = incident.acknowledgedBy?.displayName ?? 'a deleted account';
    return `${this.dayTime(incident.acknowledgedAt)}, ${who}`;
  }

  protected noManualResolve(): string {
    const threshold = this.threshold();
    const checks =
      typeof threshold === 'number'
        ? `${threshold} good ${threshold === 1 ? 'check' : 'checks'}`
        : 'enough good checks';
    return `There is no manual resolve. The incident closes by itself after ${checks} in a row, or when the monitor is paused.`;
  }

  /** The monitor links to its detail while its project is still in the list; if not, plain text. */
  protected monitorLink(incident: Incident): string[] | null {
    const projects = this.projects();
    const known =
      projects.status === 'ready' && projects.items.some((p) => p.id === incident.projectId);
    return known && incident.monitorId
      ? ['/orgs', this.orgId, 'projects', incident.projectId ?? '', 'monitors', incident.monitorId]
      : null;
  }

  protected projectName(incident: Incident): string {
    const projects = this.projects();
    return projects.status === 'ready'
      ? projectNameOf(incident.projectId, projects.items)
      : EMPTY_VALUE;
  }
}

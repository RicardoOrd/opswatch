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
import { AUDIT_PAGE_SIZE, AuditApi, AuditEntry, AuditQuery } from '../../core/audit/audit-api';
import {
  ACTION_GROUPS,
  AuditFilters,
  actionLabel,
  actorText,
  auditDetails,
  dayStartInstant,
  filtersFromQuery,
  hasFilters,
  isRangeBackwards,
  nextDayStartInstant,
} from '../../core/audit/audit-view';
import { injectOrgAccess } from '../../core/directory/org-access';
import { formatDateTime, isoOf } from '../../core/format/format';
import { Member, MemberApi } from '../../core/members/member-api';
import { Problem, toProblem } from '../../core/problem/problem';
import { PageDenied } from '../../shell/page-denied';
import { ErrorGlyph } from '../../shared/ui/error-glyph';
import { ProblemAlert } from '../../shared/ui/problem-alert';

/**
 * `/orgs/:orgId/audit-log`: what changed in the organization, newest first, 50 at a time. The
 * filters live in the query string (`?action=…&actorId=…&from=…&to=…`), so a reload keeps them, and
 * they apply when they change. Only owners and admins read it: anybody else gets «no access» and the
 * API is never called. Nothing reloads by itself.
 */
@Component({
  selector: 'ow-audit-log-page',
  imports: [RouterLink, ProblemAlert, ErrorGlyph, PageDenied],
  template: `
    @if (access.state() === 'denied') {
      <ow-page-denied
        title="You don't have access to the audit log."
        text="Only an owner or an admin can read it."
        [backLink]="['/orgs', orgId()]"
        backLabel="Back to the organization"
      />
    } @else {
      <div class="container page">
        <header class="page-header">
          <div class="page-heading">
            <h1 class="page-title">Audit log</h1>
            <p class="page-sub">Entries are kept for 365 days.</p>
          </div>
        </header>

        @if (loadProblem() ?? membersProblem() ?? access.problem(); as failure) {
          <ow-problem-alert [problem]="failure">
            <button type="button" class="btn btn-secondary btn-sm" (click)="retry()">
              Try again
            </button>
          </ow-problem-alert>
        }

        @if (access.state() === 'granted') {
          <div class="filters audit-filters">
            <div class="filter-select">
              <label class="field-label" for="audit-action">Action</label>
              <select
                id="audit-action"
                class="input select"
                (change)="setFilter('action', $any($event.target).value)"
              >
                <option value="" [selected]="filters().action === ''">All actions</option>
                @for (group of groups; track group.label) {
                  <optgroup [label]="group.label">
                    @for (action of group.actions; track action.code) {
                      <option [value]="action.code" [selected]="filters().action === action.code">
                        {{ action.label }}
                      </option>
                    }
                  </optgroup>
                }
              </select>
            </div>
            <div class="filter-select">
              <label class="field-label" for="audit-actor">Actor</label>
              <select
                id="audit-actor"
                class="input select"
                (change)="setFilter('actorId', $any($event.target).value)"
              >
                <option value="" [selected]="filters().actorId === ''">Anyone</option>
                @for (member of members() ?? []; track member.userId) {
                  <option [value]="member.userId" [selected]="filters().actorId === member.userId">
                    {{ member.displayName }}
                  </option>
                }
                @if (formerActor(); as former) {
                  <option [value]="former" selected>A former member</option>
                }
              </select>
            </div>
            <div class="filter-select filter-day">
              <label class="field-label" for="audit-from">From</label>
              <input
                id="audit-from"
                class="input"
                type="date"
                [value]="filters().from"
                (change)="setDay('from', $event)"
              />
            </div>
            <div class="filter-select filter-day">
              <label class="field-label" for="audit-to">To</label>
              <input
                id="audit-to"
                class="input"
                type="date"
                [value]="filters().to"
                [attr.aria-invalid]="backwards() ? 'true' : null"
                [attr.aria-describedby]="backwards() ? 'audit-to-error' : null"
                (change)="setDay('to', $event)"
              />
              @if (backwards()) {
                <p class="field-error" id="audit-to-error">
                  <ow-error-glyph />
                  <span>Must be on or after From.</span>
                </p>
              }
            </div>
            <!-- With filters and no results, the empty state below has its own «Clear filters»: only one is shown. -->
            @if (filtered() && !noMatches()) {
              <button type="button" class="btn btn-secondary" (click)="clearFilters()">
                Clear filters
              </button>
            }
          </div>

          @if (backwards()) {
            <!-- Nothing to ask the API for: the error under To says why. -->
          } @else if (entries(); as loaded) {
            @if (members() === null) {
              @if (!membersProblem()) {
                <div aria-busy="true">
                  <p class="visually-hidden" role="status">Loading</p>
                  <span class="skeleton row-skeleton" aria-hidden="true"></span>
                </div>
              }
            } @else if (loaded.length === 0) {
              @if (filtered()) {
                <section class="empty">
                  <p class="empty-text">No entries match these filters.</p>
                  <button type="button" class="btn btn-secondary" (click)="clearFilters()">
                    Clear filters
                  </button>
                </section>
              } @else {
                <section class="empty">
                  <h2 class="empty-title">No entries yet</h2>
                  <p class="empty-text">
                    Changes to members, invitations, projects, monitors and channels show up here.
                  </p>
                </section>
              }
            } @else {
              <!-- The roles are explicit: under 760 px the rows are grids, and some browsers then drop the table semantics. -->
              <table class="data-table audit-table" role="table" aria-label="Audit log">
                <thead role="rowgroup">
                  <tr role="row">
                    <th role="columnheader" scope="col" class="c-when">When</th>
                    <th role="columnheader" scope="col" class="c-actor">Actor</th>
                    <th role="columnheader" scope="col" class="c-action">Action</th>
                    <th role="columnheader" scope="col" class="c-details">Details</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  @for (entry of loaded; track entry.id) {
                    <tr role="row">
                      <td role="cell" class="c-when">
                        <time [attr.datetime]="iso(entry)">{{ when(entry) }}</time>
                      </td>
                      <td role="cell" class="c-actor cell-name">{{ actor(entry) }}</td>
                      <td role="cell" class="c-action">
                        @if (label(entry); as known) {
                          <span class="action-label">{{ known }}</span>
                        }
                        <span class="action-code mono">{{ entry.action }}</span>
                      </td>
                      <td role="cell" class="c-details">
                        @let detail = details(entry);
                        @if (detail.text) {
                          <span class="detail-text">{{ detail.text }}</span>
                        }
                        @if (detail.monitor; as monitor) {
                          <a
                            class="link"
                            [routerLink]="[
                              '/orgs',
                              orgId(),
                              'projects',
                              monitor.projectId,
                              'monitors',
                              monitor.monitorId,
                            ]"
                            >View monitor</a
                          >
                        }
                        @if (entry.requestId) {
                          <span class="request-id mono">Request ID {{ entry.requestId }}</span>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
              @if (nextCursor() !== null) {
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
          } @else if (!loadProblem() && !membersProblem()) {
            <div aria-busy="true">
              <p class="visually-hidden" role="status">Loading</p>
              @for (row of skeletonRows; track row) {
                <span class="skeleton row-skeleton" aria-hidden="true"></span>
              }
            </div>
          }
        } @else if (!access.problem()) {
          <div aria-busy="true">
            <p class="visually-hidden" role="status">Loading</p>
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
export class AuditLogPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(AuditApi);
  private readonly memberApi = inject(MemberApi);

  protected readonly groups = ACTION_GROUPS;
  protected readonly pageSize = AUDIT_PAGE_SIZE;
  protected readonly skeletonRows = [1, 2, 3];

  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  private readonly query = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  protected readonly orgId = computed(() => this.params().get('orgId') ?? '');
  protected readonly access = injectOrgAccess(this.orgId, 'AUDIT_READ');

  protected readonly filters = computed<AuditFilters>(() =>
    filtersFromQuery((name) => this.query().get(name)),
  );
  protected readonly filtered = computed(() => hasFilters(this.filters()));
  protected readonly backwards = computed(() => isRangeBackwards(this.filters()));
  /** The empty state of a filtered list is on screen, with its own «Clear filters». */
  protected readonly noMatches = computed(
    () =>
      this.filtered() &&
      !this.backwards() &&
      this.members() !== null &&
      this.entries()?.length === 0,
  );

  protected readonly members = signal<readonly Member[] | null>(null);
  protected readonly entries = signal<readonly AuditEntry[] | null>(null);
  protected readonly nextCursor = signal<string | null>(null);
  protected readonly loadProblem = signal<Problem | null>(null);
  protected readonly membersProblem = signal<Problem | null>(null);
  protected readonly moreProblem = signal<Problem | null>(null);
  protected readonly loadingMore = signal(false);
  private generation = 0;
  private membersGeneration = 0;

  /** The actor of the address when it is not one of the current members (somebody who left). */
  protected readonly formerActor = computed(() => {
    const id = this.filters().actorId;
    const members = this.members();
    return id !== '' && members !== null && !members.some((member) => member.userId === id)
      ? id
      : null;
  });

  constructor() {
    // The members (for the filter of actors and the names of the targets): once per organization.
    effect(() => {
      const orgId = this.orgId();
      const granted = this.access.state() === 'granted';
      untracked(() => {
        if (granted && orgId !== '') void this.loadMembers(orgId);
      });
    });
    // The first page, again each time the organization or a filter changes.
    effect(() => {
      const orgId = this.orgId();
      const granted = this.access.state() === 'granted';
      const filters = this.filters();
      untracked(() => {
        if (granted && orgId !== '') void this.load(orgId, filters);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.generation++;
      this.membersGeneration++;
    });
  }

  private queryOf(filters: AuditFilters, cursor?: string): AuditQuery {
    return {
      action: filters.action || undefined,
      actorId: filters.actorId || undefined,
      from: filters.from ? dayStartInstant(filters.from) : undefined,
      to: filters.to ? nextDayStartInstant(filters.to) : undefined,
      cursor,
    };
  }

  private async loadMembers(orgId: string): Promise<void> {
    const generation = ++this.membersGeneration;
    this.members.set(null);
    this.membersProblem.set(null);
    try {
      const members = await this.memberApi.list(orgId);
      if (generation === this.membersGeneration) this.members.set(members);
    } catch (error) {
      if (generation === this.membersGeneration) this.membersProblem.set(toProblem(error));
    }
  }

  private async load(orgId: string, filters: AuditFilters): Promise<void> {
    const generation = ++this.generation;
    this.entries.set(null);
    this.nextCursor.set(null);
    this.loadProblem.set(null);
    this.moreProblem.set(null);
    this.loadingMore.set(false);
    // From after To: nothing to ask. The error under To says why.
    if (isRangeBackwards(filters)) return;
    try {
      const page = await this.api.list(orgId, this.queryOf(filters));
      if (generation !== this.generation) return;
      this.entries.set(page.items);
      this.nextCursor.set(page.nextCursor);
    } catch (error) {
      if (generation === this.generation) this.loadProblem.set(toProblem(error));
    }
  }

  protected retry(): void {
    const membersFailed = this.membersProblem() !== null;
    const entriesFailed = this.loadProblem() !== null;
    if (membersFailed) void this.loadMembers(this.orgId());
    if (entriesFailed) void this.load(this.orgId(), this.filters());
    if (!membersFailed && !entriesFailed) this.access.retry();
  }

  protected async showMore(): Promise<void> {
    const cursor = this.nextCursor();
    if (this.loadingMore() || cursor === null) return;
    const generation = this.generation;
    this.loadingMore.set(true);
    this.moreProblem.set(null);
    try {
      const page = await this.api.list(this.orgId(), this.queryOf(this.filters(), cursor));
      if (generation !== this.generation) return;
      this.entries.update((list) => [...(list ?? []), ...page.items]);
      this.nextCursor.set(page.nextCursor);
    } catch (error) {
      if (generation === this.generation) this.moreProblem.set(toProblem(error));
    } finally {
      if (generation === this.generation) this.loadingMore.set(false);
    }
  }

  protected setFilter(name: keyof AuditFilters, value: string): void {
    const next = { ...this.filters(), [name]: value };
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        action: next.action || null,
        actorId: next.actorId || null,
        from: next.from || null,
        to: next.to || null,
      },
      queryParamsHandling: 'merge',
    });
  }

  /**
   * A date field fires `change` while the year is typed (`0002-12-01`, `0020-…`) and with an empty
   * value while the date is incomplete. Only a real day, or an emptied field, changes the filter:
   * anything else leaves the address, the request and what the person is typing alone.
   */
  protected setDay(name: 'from' | 'to', event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = input.value;
    const typing = value === '' ? input.validity.badInput : dayStartInstant(value) === undefined;
    if (!typing) this.setFilter(name, value);
  }

  protected clearFilters(): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { action: null, actorId: null, from: null, to: null },
      queryParamsHandling: 'merge',
    });
  }

  protected iso(entry: AuditEntry): string | null {
    return entry.occurredAt ? isoOf(entry.occurredAt) : null;
  }

  protected when(entry: AuditEntry): string {
    return entry.occurredAt ? formatDateTime(entry.occurredAt) : '';
  }

  protected actor(entry: AuditEntry): string {
    return actorText(entry);
  }

  protected label(entry: AuditEntry): string | null {
    return actionLabel(entry.action);
  }

  protected details(entry: AuditEntry) {
    return auditDetails(entry, this.members() ?? []);
  }
}

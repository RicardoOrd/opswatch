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
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DirectoryService } from '../../core/directory/directory.service';
import { EMPTY_VALUE } from '../../core/format/format';
import { projectNameOf } from '../../core/incidents/incident-view';
import { Channel, ChannelApi } from '../../core/notification/channel-api';
import { recipientsSummary } from '../../core/notification/channel-form';
import { can } from '../../core/permissions/permissions';
import { Problem, toProblem } from '../../core/problem/problem';
import { injectVisibleRefresh } from '../../core/timers/page-timers';
import { Icon } from '../../shared/icons/icon';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { injectChannelAccess } from './channel-access';
import { ChannelState, ChannelsDenied } from './channel-parts';

/**
 * `/orgs/:orgId/channels`: the notification channels of the organization. Reloads every 30 s without
 * going back to the skeleton. A `VIEWER` gets the «no access» page and no request is made.
 */
@Component({
  selector: 'ow-channels-page',
  imports: [RouterLink, ProblemAlert, Icon, ChannelState, ChannelsDenied],
  template: `
    @if (access.state() === 'denied') {
      <ow-channels-denied [backLink]="['/orgs', orgId()]" backLabel="Back to the organization" />
    } @else {
      <div class="container page">
        <header class="page-header">
          <div class="page-heading">
            <h1 class="page-title">Notification channels</h1>
            <p class="page-sub">Where OpsWatch sends the incidents it opens and resolves.</p>
          </div>
          @if (canWrite()) {
            <div class="page-actions">
              <a class="btn btn-primary" [routerLink]="newLink()">
                <ow-icon name="plus" />
                <span>New channel</span>
              </a>
            </div>
          }
        </header>

        @if (problem() ?? access.problem(); as failure) {
          <ow-problem-alert [problem]="failure">
            <button type="button" class="btn btn-secondary btn-sm" (click)="retry()">
              Try again
            </button>
          </ow-problem-alert>
        } @else if (channels(); as loaded) {
          @if (loaded.length === 0) {
            <section class="empty">
              <h2 class="empty-title">No notification channels yet</h2>
              <p class="empty-text">
                A channel is where an incident is sent: an email to the people on call, or a webhook
                to another system.
              </p>
              @if (canWrite()) {
                <a class="btn btn-primary" [routerLink]="newLink()">New channel</a>
              } @else {
                <p class="empty-text">Only an owner or an admin can create a channel.</p>
              }
            </section>
          } @else {
            <!-- The roles are explicit: under 760 px the rows are grids, and some browsers then drop the table semantics. -->
            <table class="data-table channel-table" role="table" aria-label="Notification channels">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col" class="c-name">Name</th>
                  <th role="columnheader" scope="col" class="c-type">Type</th>
                  <th role="columnheader" scope="col" class="c-sends">Sends to</th>
                  <th role="columnheader" scope="col" class="c-project">Project</th>
                  <th role="columnheader" scope="col" class="c-state">Status</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                @for (channel of loaded; track channel.id) {
                  <tr role="row">
                    <td role="cell" class="c-name cell-name">
                      <a class="row-link" [routerLink]="detailLink(channel)">{{ channel.name }}</a>
                    </td>
                    <td role="cell" class="c-type">{{ channel.type === 'EMAIL' ? 'Email' : 'Webhook' }}</td>
                    <td role="cell" class="c-sends" [class.mono]="channel.type === 'WEBHOOK'">
                      {{ sendsTo(channel) }}
                    </td>
                    <td role="cell" class="c-project">{{ project(channel) }}</td>
                    <td role="cell" class="c-state">
                      <ow-channel-state [enabled]="!!channel.enabled" />
                    </td>
                  </tr>
                }
              </tbody>
            </table>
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
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelsPage {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(ChannelApi);
  private readonly directory = inject(DirectoryService);

  protected readonly skeletonRows = [1, 2, 3];
  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  protected readonly orgId = computed(() => this.params().get('orgId') ?? '');
  protected readonly access = injectChannelAccess(this.orgId);
  protected readonly canWrite = computed(() =>
    can(this.directory.roleOf(this.orgId()), 'CHANNEL_WRITE'),
  );
  protected readonly newLink = computed(() => ['/orgs', this.orgId(), 'channels', 'new']);
  private readonly projects = computed(() => this.directory.projectsOf(this.orgId()));

  protected readonly channels = signal<readonly Channel[] | null>(null);
  protected readonly problem = signal<Problem | null>(null);
  private generation = 0;

  constructor() {
    effect(() => {
      const orgId = this.orgId();
      const granted = this.access.state() === 'granted';
      untracked(() => {
        if (!granted) return;
        void this.directory.loadProjects(orgId);
        void this.load('initial');
      });
    });
    injectVisibleRefresh(() => {
      if (this.access.state() === 'granted') void this.load('refresh');
    });
    inject(DestroyRef).onDestroy(() => this.generation++);
  }

  private async load(mode: 'initial' | 'refresh'): Promise<void> {
    const generation = ++this.generation;
    if (mode === 'initial') {
      this.channels.set(null);
      this.problem.set(null);
    }
    try {
      const channels = await this.api.list(this.orgId());
      if (generation !== this.generation) return;
      this.channels.set(channels);
      this.problem.set(null);
    } catch (error) {
      if (generation !== this.generation) return;
      if (mode === 'initial' || this.channels() === null) this.problem.set(toProblem(error));
    }
  }

  protected retry(): void {
    if (this.problem() === null) {
      this.access.retry();
    } else {
      void this.load('initial');
    }
  }

  protected detailLink(channel: Channel): string[] {
    return ['/orgs', this.orgId(), 'channels', channel.id ?? ''];
  }

  /** The recipients with how many confirmed, or the origin of the URL that the API gives. */
  protected sendsTo(channel: Channel): string {
    return channel.type === 'EMAIL' ? recipientsSummary(channel) : (channel.webhook?.url ?? EMPTY_VALUE);
  }

  protected project(channel: Channel): string {
    if (!channel.projectId) return 'All projects';
    const projects = this.projects();
    return projects.status === 'ready' ? projectNameOf(channel.projectId, projects.items) : EMPTY_VALUE;
  }
}

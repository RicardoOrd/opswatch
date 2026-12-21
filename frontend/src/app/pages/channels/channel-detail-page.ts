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
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Versioned } from '../../core/http/versioned';
import { DirectoryService } from '../../core/directory/directory.service';
import { EMPTY_VALUE, formatCheckTime, formatDateTime, isoOf } from '../../core/format/format';
import { projectNameOf } from '../../core/incidents/incident-view';
import { Channel, ChannelApi, Delivery } from '../../core/notification/channel-api';
import {
  deliveryRefreshMs,
  eventLabel,
  hasPendingRecipients,
  recipientKind,
  recipientStatus,
} from '../../core/notification/channel-form';
import { can } from '../../core/permissions/permissions';
import { Problem, isStaleWrite, retryMessage, toProblem } from '../../core/problem/problem';
import { injectAdaptiveRefresh, injectNow, injectVisibleRefresh } from '../../core/timers/page-timers';
import { ToastService } from '../../core/toast/toast.service';
import { Icon } from '../../shared/icons/icon';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { StateKind, StatusGlyph } from '../../shared/ui/status';
import { ShellNotFound } from '../../shell/shell-not-found';
import { injectChannelAccess } from './channel-access';
import { ChannelState, ChannelsDenied, SecretPanel } from './channel-parts';

/** Deliveries per page; «Show 25 more» asks for the next one. */
export const DELIVERIES_PAGE = 25;

type DeliveryData = { readonly items: readonly Delivery[]; readonly total: number };

const DELIVERY_KIND: Readonly<Record<string, StateKind>> = {
  PENDING: 'pending',
  SENT: 'up',
  FAILED: 'down',
};
const DELIVERY_LABEL: Readonly<Record<string, string>> = {
  PENDING: 'Pending',
  SENT: 'Sent',
  FAILED: 'Failed',
};

/**
 * `…/channels/:channelId`: one channel with its configuration, its recipients (email) or signing
 * secret (webhook), and its deliveries. The channel reloads every 30 s; the deliveries every 5 s
 * while one is pending and every 30 s otherwise. A rotated secret is shown in its section until the
 * user leaves the page.
 */
@Component({
  selector: 'ow-channel-detail-page',
  imports: [
    RouterLink,
    ProblemAlert,
    ConfirmDialog,
    ShellNotFound,
    ChannelsDenied,
    ChannelState,
    SecretPanel,
    StatusGlyph,
    Icon,
  ],
  template: `
    @if (access.state() === 'denied') {
      <ow-channels-denied [backLink]="['/orgs', orgId]" backLabel="Back to the organization" />
    } @else if (notFound()) {
      <ow-shell-not-found title="Channel not found" />
    } @else {
      <div class="container page">
        <nav aria-label="Breadcrumb" class="crumbs">
          <ol>
            <li><a class="link" [routerLink]="listLink()">Notification channels</a></li>
            @if (channel(); as current) {
              <li aria-current="page">{{ current.name }}</li>
            }
          </ol>
        </nav>

        @if (channel(); as current) {
          <header class="page-header detail-header">
            <div class="page-heading">
              <h1 class="page-title">{{ current.name }}</h1>
              <p class="meta">
                <ow-channel-state [badge]="true" [enabled]="!!current.enabled" />
              </p>
            </div>
            @if (canWrite()) {
              <div class="page-actions">
                <button type="button" class="btn btn-secondary" [disabled]="acting()" (click)="sendTest()">
                  Send test
                </button>
                <button
                  type="button"
                  class="btn btn-secondary"
                  [disabled]="acting()"
                  (click)="toggleEnabled()"
                >
                  {{ current.enabled ? 'Disable' : 'Enable' }}
                </button>
                <a class="btn btn-secondary" [routerLink]="editLink()">
                  <ow-icon name="pencil-simple" />
                  <span>Edit</span>
                </a>
                <button type="button" class="btn btn-danger-outline" (click)="confirmingDelete.set(true)">
                  <ow-icon name="trash" />
                  <span>Delete</span>
                </button>
              </div>
            }
          </header>

          @if (actionProblem(); as failure) {
            <ow-problem-alert [problem]="failure" [text]="retryText(failure)">
              @if (isStale(failure)) {
                <button type="button" class="btn btn-secondary btn-sm" (click)="reloadChannel()">
                  Reload
                </button>
              }
            </ow-problem-alert>
          }

          <div class="channel-sections">
            <section class="panel" aria-labelledby="config-heading">
              <h2 class="section-title" id="config-heading">Configuration</h2>
              <dl class="guides">
                <div class="guide">
                  <dt>Type</dt>
                  <dd>{{ current.type === 'EMAIL' ? 'Email' : 'Webhook' }}</dd>
                </div>
                <div class="guide">
                  <dt>Project</dt>
                  <dd>{{ projectName(current) }}</dd>
                </div>
                @if (current.type === 'WEBHOOK') {
                  <div class="guide">
                    <dt>URL</dt>
                    <dd class="mono">{{ current.webhook?.url }}</dd>
                  </div>
                }
              </dl>
            </section>

            @if (current.type === 'EMAIL') {
              <section class="panel" aria-labelledby="recipients-heading">
                <h2 class="section-title" id="recipients-heading">Recipients</h2>
                <p class="section-text">
                  Notices only go to the addresses that are confirmed. An address confirms from the
                  email it receives, and can unsubscribe from any notice.
                </p>
                @if (recipients().length > 0) {
                  <table class="data-table" aria-label="Recipients">
                    <thead>
                      <tr>
                        <th scope="col">Address</th>
                        <th scope="col">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (recipient of recipients(); track $index) {
                        <tr>
                          <td class="mono">{{ recipient.address }}</td>
                          <td>
                            <span class="state st-{{ kind(recipient) }}">
                              <ow-status-glyph [kind]="kind(recipient)" />
                              <span>{{ status(recipient) }}</span>
                            </span>
                          </td>
                        </tr>
                      }
                    </tbody>
                  </table>
                }
                @if (canWrite() && hasPending()) {
                  <button
                    type="button"
                    class="btn btn-secondary more"
                    [disabled]="acting()"
                    (click)="resend()"
                  >
                    Resend confirmations
                  </button>
                }
              </section>
            } @else {
              <section class="panel" aria-labelledby="secret-heading">
                <h2 class="section-title" id="secret-heading">Signing secret</h2>
                <p class="section-text">
                  The secret was shown once, when the channel was created. Your receiver uses it to
                  check the signature of each delivery.
                </p>
                @if (secret(); as value) {
                  <ow-secret-panel [secret]="value" />
                }
                @if (canWrite()) {
                  <button
                    type="button"
                    class="btn btn-secondary"
                    [disabled]="acting()"
                    (click)="confirmingRotate.set(true)"
                  >
                    Rotate secret
                  </button>
                }
              </section>
            }

            <section class="panel" aria-labelledby="deliveries-heading">
              <h2 class="section-title" id="deliveries-heading">Deliveries</h2>
              @if (deliveries(); as loaded) {
                @if (loaded.items.length === 0) {
                  <p class="no-chart">No deliveries yet.</p>
                } @else {
                  <!-- The roles are explicit: under 760 px the rows are grids, and some browsers then drop the table semantics. -->
                  <table class="data-table delivery-table" role="table" aria-label="Deliveries">
                    <thead role="rowgroup">
                      <tr role="row">
                        <th role="columnheader" scope="col" class="c-created">Created</th>
                        <th role="columnheader" scope="col" class="c-event">Event</th>
                        <th role="columnheader" scope="col" class="c-status">Status</th>
                        <th role="columnheader" scope="col" class="c-attempts num">Attempts</th>
                        <th role="columnheader" scope="col" class="c-error">Last error</th>
                        <th role="columnheader" scope="col" class="c-sent">Sent</th>
                      </tr>
                    </thead>
                    <tbody role="rowgroup">
                      @for (delivery of loaded.items; track delivery.id) {
                        <tr role="row">
                          <td role="cell" class="c-created mono" [attr.title]="title(delivery.createdAt)">
                            <time [attr.datetime]="iso(delivery.createdAt)">{{ time(delivery.createdAt) }}</time>
                          </td>
                          <td role="cell" class="c-event">{{ event(delivery) }}</td>
                          <td role="cell" class="c-status">
                            <span class="state st-{{ deliveryKind(delivery) }}">
                              <ow-status-glyph [kind]="deliveryKind(delivery)" />
                              <span>{{ deliveryLabel(delivery) }}</span>
                            </span>
                          </td>
                          <td role="cell" class="c-attempts num mono">{{ delivery.attempts ?? 0 }}</td>
                          <td role="cell" class="c-error mono">{{ delivery.lastError ?? '' }}</td>
                          <td role="cell" class="c-sent mono" [attr.title]="title(delivery.sentAt)">
                            {{ time(delivery.sentAt) }}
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
              } @else if (deliveriesProblem(); as failure) {
                <ow-problem-alert [problem]="failure">
                  <button type="button" class="btn btn-secondary btn-sm" (click)="retryDeliveries()">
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

          @if (confirmingDelete()) {
            <ow-confirm-dialog
              title="Delete channel?"
              confirmLabel="Delete channel"
              [busy]="dialogBusy()"
              [problem]="dialogProblem()"
              (confirmed)="remove()"
              (dismissed)="closeDialogs()"
            >
              <p>
                This deletes <strong>{{ current.name }}</strong> and its deliveries. Incidents will
                no longer be sent to it.
              </p>
            </ow-confirm-dialog>
          }
          @if (confirmingRotate()) {
            <ow-confirm-dialog
              title="Rotate signing secret?"
              confirmLabel="Rotate secret"
              [busy]="dialogBusy()"
              [problem]="dialogProblem()"
              (confirmed)="rotate()"
              (dismissed)="closeDialogs()"
            >
              <p>
                The current secret stops working at once. Update your receiver with the new one, or
                it will reject every delivery until you do.
              </p>
            </ow-confirm-dialog>
          }
        } @else if (channelProblem() ?? access.problem(); as failure) {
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
export class ChannelDetailPage {
  private readonly params = inject(ActivatedRoute).snapshot.paramMap;
  protected readonly orgId = this.params.get('orgId') ?? '';
  private readonly channelId = this.params.get('channelId') ?? '';

  private readonly api = inject(ChannelApi);
  private readonly directory = inject(DirectoryService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly now = injectNow();

  protected readonly pageSize = DELIVERIES_PAGE;
  protected readonly skeletonRows = [1, 2, 3];
  protected readonly access = injectChannelAccess(signal(this.orgId));
  protected readonly canWrite = computed(() =>
    can(this.directory.roleOf(this.orgId), 'CHANNEL_WRITE'),
  );
  private readonly projects = computed(() => this.directory.projectsOf(this.orgId));

  protected readonly channel = signal<Channel | null>(null);
  private etag: string | null = null;
  protected readonly channelProblem = signal<Problem | null>(null);
  protected readonly notFound = signal(false);
  protected readonly recipients = computed(() => this.channel()?.email?.recipients ?? []);
  protected readonly hasPending = computed(() => {
    const channel = this.channel();
    return channel !== null && hasPendingRecipients(channel);
  });

  protected readonly deliveries = signal<DeliveryData | null>(null);
  protected readonly deliveriesProblem = signal<Problem | null>(null);
  protected readonly loadingMore = signal(false);
  protected readonly moreProblem = signal<Problem | null>(null);
  private readonly pages = signal(1);

  /** The secret of a rotation, held here until the user leaves the page. */
  protected readonly secret = signal<string | null>(null);

  protected readonly acting = signal(false);
  protected readonly actionProblem = signal<Problem | null>(null);
  protected readonly confirmingDelete = signal(false);
  protected readonly confirmingRotate = signal(false);
  protected readonly dialogBusy = signal(false);
  protected readonly dialogProblem = signal<Problem | null>(null);

  private channelGeneration = 0;
  private deliveryGeneration = 0;

  constructor() {
    effect(() => {
      const granted = this.access.state() === 'granted';
      untracked(() => {
        if (!granted || this.channel() !== null) return;
        void this.directory.loadProjects(this.orgId);
        void this.loadChannel('initial');
        void this.loadDeliveries('initial');
      });
    });
    injectVisibleRefresh(() => {
      if (this.access.state() === 'granted') void this.loadChannel('refresh');
    });
    injectAdaptiveRefresh(
      () => {
        if (this.access.state() === 'granted') void this.loadDeliveries('refresh');
      },
      () => deliveryRefreshMs(this.deliveries()?.items ?? []),
    );
    inject(DestroyRef).onDestroy(() => {
      this.channelGeneration = -1;
      this.deliveryGeneration = -1;
    });
  }

  protected listLink(): string[] {
    return ['/orgs', this.orgId, 'channels'];
  }

  protected editLink(): string[] {
    return [...this.listLink(), this.channelId, 'edit'];
  }

  // Loading

  private async loadChannel(mode: 'initial' | 'refresh'): Promise<void> {
    const generation = ++this.channelGeneration;
    try {
      const loaded = await this.api.get(this.channelId);
      if (generation !== this.channelGeneration) return;
      this.accept(loaded);
      this.channelProblem.set(null);
    } catch (error) {
      if (generation !== this.channelGeneration) return;
      const problem = toProblem(error);
      if (problem.status === 404) {
        this.notFound.set(true);
      } else if (mode === 'initial' || this.channel() === null) {
        this.channelProblem.set(problem);
      }
    }
  }

  /** A channel of another organization is not found here, as for one that does not exist. */
  private accept(loaded: Versioned<Channel>): void {
    if (loaded.body.organizationId !== this.orgId) {
      this.notFound.set(true);
      return;
    }
    // A reload that was already on its way must not put an older state over this one.
    this.channelGeneration++;
    this.channel.set(loaded.body);
    this.etag = loaded.etag;
  }

  private async loadDeliveries(mode: 'initial' | 'refresh' | 'more'): Promise<void> {
    const generation = ++this.deliveryGeneration;
    try {
      const pages = await Promise.all(
        Array.from({ length: this.pages() }, (_, page) =>
          this.api.deliveries(this.channelId, page, DELIVERIES_PAGE),
        ),
      );
      if (generation !== this.deliveryGeneration) return;
      this.deliveries.set({
        items: pages.flatMap((page) => page.items),
        total: pages[pages.length - 1]?.total ?? 0,
      });
      this.deliveriesProblem.set(null);
      this.moreProblem.set(null);
    } catch (error) {
      if (generation !== this.deliveryGeneration) return;
      if (mode === 'more') {
        // The page that was asked for did not arrive: say so, and go back to what is on screen.
        this.pages.update((pages) => pages - 1);
        this.moreProblem.set(toProblem(error));
      } else if (mode === 'initial' || this.deliveries() === null) {
        this.deliveriesProblem.set(toProblem(error));
      }
    } finally {
      if (generation === this.deliveryGeneration) this.loadingMore.set(false);
    }
  }

  protected retryAll(): void {
    this.channelProblem.set(null);
    if (this.access.state() === 'error') {
      this.access.retry();
    } else {
      void this.loadChannel('initial');
    }
  }

  protected reloadChannel(): void {
    this.actionProblem.set(null);
    void this.loadChannel('initial');
  }

  protected retryDeliveries(): void {
    this.deliveriesProblem.set(null);
    void this.loadDeliveries('initial');
  }

  protected showMore(): void {
    if (this.loadingMore()) return;
    this.loadingMore.set(true);
    this.moreProblem.set(null);
    this.pages.update((pages) => pages + 1);
    void this.loadDeliveries('more');
  }

  // Actions

  protected async sendTest(): Promise<void> {
    await this.act(async () => {
      await this.api.test(this.channelId);
      this.toast.show('Test notification queued');
      void this.loadDeliveries('refresh');
    });
  }

  protected async toggleEnabled(): Promise<void> {
    const enabled = !this.channel()?.enabled;
    await this.act(async () => {
      this.accept(await this.api.update(this.channelId, { enabled }, this.etag));
      this.toast.show(enabled ? 'Channel enabled' : 'Channel disabled');
    });
  }

  protected async resend(): Promise<void> {
    await this.act(async () => {
      await this.api.resendConfirmations(this.channelId);
      this.toast.show('Confirmations requested');
      void this.loadChannel('refresh');
    });
  }

  private async act(work: () => Promise<void>): Promise<void> {
    // Zoneless: `[disabled]` arrives with the next render, so a quick second click gets here.
    if (this.acting()) return;
    this.acting.set(true);
    this.actionProblem.set(null);
    try {
      await work();
    } catch (error) {
      this.actionProblem.set(toProblem(error));
    } finally {
      this.acting.set(false);
    }
  }

  protected closeDialogs(): void {
    this.confirmingDelete.set(false);
    this.confirmingRotate.set(false);
    this.dialogProblem.set(null);
  }

  protected async remove(): Promise<void> {
    if (this.dialogBusy()) return;
    this.dialogBusy.set(true);
    this.dialogProblem.set(null);
    try {
      await this.api.remove(this.channelId);
    } catch (error) {
      this.dialogProblem.set(toProblem(error));
      this.dialogBusy.set(false);
      return;
    }
    this.toast.show('Channel deleted');
    await this.router.navigate(this.listLink());
  }

  protected async rotate(): Promise<void> {
    if (this.dialogBusy()) return;
    this.dialogBusy.set(true);
    this.dialogProblem.set(null);
    try {
      const rotated = await this.api.rotateSecret(this.channelId);
      this.accept(rotated);
      this.secret.set(rotated.body.webhook?.signingSecret ?? null);
      this.toast.show('Signing secret rotated');
      this.closeDialogs();
    } catch (error) {
      this.dialogProblem.set(toProblem(error));
    } finally {
      this.dialogBusy.set(false);
    }
  }

  // Display

  protected readonly iso = (at: string | undefined) => (at ? isoOf(at) : null);
  protected readonly title = (at: string | undefined) => (at ? formatDateTime(at) : null);
  protected readonly status = recipientStatus;
  protected readonly kind = (recipient: { confirmed?: boolean; optedOut?: boolean }) =>
    recipientKind(recipientStatus(recipient));
  protected readonly isStale = (problem: Problem) => isStaleWrite(problem) || problem.status === 409;
  protected readonly retryText = retryMessage;

  protected projectName(channel: Channel): string {
    if (!channel.projectId) return 'All projects';
    const projects = this.projects();
    return projects.status === 'ready'
      ? projectNameOf(channel.projectId, projects.items)
      : EMPTY_VALUE;
  }

  protected event(delivery: Delivery): string {
    return eventLabel(delivery.eventType);
  }

  protected deliveryKind(delivery: Delivery): StateKind {
    return DELIVERY_KIND[delivery.status ?? ''] ?? 'pending';
  }

  protected deliveryLabel(delivery: Delivery): string {
    return DELIVERY_LABEL[delivery.status ?? ''] ?? '';
  }

  protected time(at: string | undefined): string {
    return at ? formatCheckTime(at, this.now()) : EMPTY_VALUE;
  }
}

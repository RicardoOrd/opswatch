import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DirectoryService } from '../../core/directory/directory.service';
import { Channel, ChannelApi } from '../../core/notification/channel-api';
import {
  ChannelFormValue,
  ChannelType,
  EMPTY_CHANNEL_FORM,
  LIMITS,
  buildCreateChannelBody,
  buildPatchChannelBody,
  channelFieldErrors,
  formFromChannel,
  isEmptyChannelPatch,
  recipientStatus,
  validateChannelForm,
} from '../../core/notification/channel-form';
import { can } from '../../core/permissions/permissions';
import { Problem, isStaleWrite, retryMessage, toProblem } from '../../core/problem/problem';
import { ToastService } from '../../core/toast/toast.service';
import { ShellNotFound } from '../../shell/shell-not-found';
import { Icon } from '../../shared/icons/icon';
import { ErrorGlyph } from '../../shared/ui/error-glyph';
import { Field } from '../../shared/ui/field';
import { focusFirstInvalid } from '../../shared/ui/focus-invalid';
import { FocusOnRender } from '../../shared/ui/focus-on-render';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { injectChannelAccess } from './channel-access';
import { ChannelsDenied, SecretPanel } from './channel-parts';

type Loaded = { readonly channel: Channel; readonly etag: string | null };

/**
 * `…/channels/new` and `…/channels/:channelId/edit`: one form for both. Creating sends what the
 * user filled in; editing sends only what changed, with the `ETag` in `If-Match`. The recipients
 * and the URL of a channel come masked, so an existing channel shows them and opens the editor
 * only on «Replace recipients» or «Replace URL». The signing secret of a new webhook is shown in
 * this page, once, and only here: no navigation carries it.
 */
@Component({
  selector: 'ow-channel-form-page',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    Field,
    ProblemAlert,
    Icon,
    ErrorGlyph,
    ShellNotFound,
    ChannelsDenied,
    SecretPanel,
    FocusOnRender,
  ],
  template: `
    @if (access.state() === 'denied') {
      <ow-channels-denied [backLink]="['/orgs', orgId]" backLabel="Back to the organization" />
    } @else if (access.state() === 'granted' && !canWrite()) {
      <ow-channels-denied
        title="You can't change notification channels."
        text="Only an owner or an admin of the organization can create and edit channels."
        [backLink]="listLink()"
        backLabel="Back to notification channels"
      />
    } @else if (notFound()) {
      <ow-shell-not-found title="Channel not found" />
    } @else {
      <div class="container page">
        <nav aria-label="Breadcrumb" class="crumbs">
          <ol>
            <li><a class="link" [routerLink]="listLink()">Notification channels</a></li>
            @if (editing() && loaded(); as current) {
              <li>
                <a class="link" [routerLink]="detailLink()">{{ current.channel.name }}</a>
              </li>
              <li aria-current="page">Edit</li>
            } @else {
              <li aria-current="page">New channel</li>
            }
          </ol>
        </nav>

        <header class="page-header">
          <div class="page-heading">
            <h1 class="page-title">{{ editing() ? 'Edit channel' : 'New channel' }}</h1>
          </div>
        </header>

        @if (created(); as done) {
          <section class="secret-section" aria-labelledby="secret-heading">
            <h2 class="section-title" id="secret-heading" owFocusOnRender>
              Save the signing secret
            </h2>
            <p class="section-text">
              {{ done.name }} is ready. Your receiver needs this secret to check the signature of
              each delivery.
            </p>
            <ow-secret-panel [secret]="done.secret" />
            <p class="form-actions">
              <a class="btn btn-primary" [routerLink]="[...listLink(), done.id]">
                Continue to channel
              </a>
            </p>
          </section>
        } @else if (access.state() !== 'granted' || (editing() && !loaded())) {
          @if (loadProblem() ?? access.problem(); as failure) {
            <ow-problem-alert [problem]="failure">
              <button type="button" class="btn btn-secondary btn-sm" (click)="reload()">
                Try again
              </button>
            </ow-problem-alert>
          } @else {
            <div aria-busy="true">
              <p class="visually-hidden" role="status">Loading</p>
              <span class="skeleton row-skeleton" aria-hidden="true"></span>
              <span class="skeleton row-skeleton" aria-hidden="true"></span>
            </div>
          }
        } @else {
          @if (problem(); as failure) {
            <ow-problem-alert [problem]="failure" [text]="retryText()">
              @if (stale()) {
                <button type="button" class="btn btn-secondary btn-sm" (click)="reload()">
                  Reload
                </button>
              }
            </ow-problem-alert>
          }

          <form class="form-narrow" [formGroup]="form" (ngSubmit)="submit()" novalidate>
            <ow-field
              label="Name"
              hint="1 to 100 characters."
              [control]="form.controls.name"
              [submitted]="submitted()"
              [serverError]="errors()['name']"
            />

            @if (!editing()) {
              <fieldset class="group">
                <legend class="field-label">Type</legend>
                <div class="segmented">
                  @for (option of types; track option.value) {
                    <label class="segment">
                      <input
                        type="radio"
                        class="visually-hidden"
                        name="type"
                        [value]="option.value"
                        [attr.value]="option.value"
                        formControlName="type"
                      />
                      <span>{{ option.label }}</span>
                    </label>
                  }
                </div>
              </fieldset>
            }

            <div class="field">
              <label class="field-label" for="channel-project">Project</label>
              <select id="channel-project" class="input select" formControlName="projectId">
                <option value="">All projects</option>
                @for (project of projects().items; track project.id) {
                  <option [value]="project.id">{{ project.name }}</option>
                }
              </select>
              <p class="field-help">{{ projectHint() }}</p>
            </div>

            @if (type() === 'EMAIL') {
              <fieldset class="group headers recipients">
                <legend class="section-title">Recipients</legend>
                @if (keepingRecipients()) {
                  <p class="field-help">
                    The addresses are masked. They only receive notices once they confirm.
                  </p>
                  <ul class="header-list">
                    @for (recipient of currentRecipients(); track $index) {
                      <li>
                        <span class="mono">{{ recipient.address }}</span>
                        <span class="header-note">{{ status(recipient) }}</span>
                      </li>
                    }
                  </ul>
                  <button type="button" class="btn btn-secondary" (click)="replaceRecipients()">
                    Replace recipients
                  </button>
                } @else {
                  <p class="field-help">
                    Up to {{ maxRecipients }}. Each address gets an email asking to confirm before
                    it receives any notice.
                  </p>
                  @if (editing()) {
                    <p class="field-help">
                      Enter every address again: the list below replaces the current one.
                    </p>
                  }
                  @for (row of rows(); track row; let i = $index) {
                    <div class="recipient-row">
                      <ow-field
                        [label]="'Recipient ' + (i + 1)"
                        type="email"
                        autocomplete="off"
                        [hideLabel]="true"
                        [control]="row"
                        [submitted]="submitted()"
                        [serverError]="errors()['recipients[' + i + ']']"
                      />
                      <button
                        type="button"
                        class="btn btn-secondary header-remove"
                        [attr.aria-label]="'Remove recipient ' + (i + 1)"
                        [disabled]="rows().length <= 1"
                        (click)="removeRecipient(i)"
                      >
                        <ow-icon name="trash" />
                        <span class="remove-text" aria-hidden="true">Remove</span>
                      </button>
                    </div>
                  }
                  @if (errors()['recipients']; as message) {
                    <p class="field-error"><ow-error-glyph />{{ message }}</p>
                  }
                  <div class="header-actions">
                    <button
                      type="button"
                      class="btn btn-secondary"
                      [disabled]="rows().length >= maxRecipients"
                      (click)="addRecipient()"
                    >
                      <ow-icon name="plus" />
                      <span>Add recipient</span>
                    </button>
                    @if (editing()) {
                      <button type="button" class="btn btn-secondary" (click)="keepRecipients()">
                        Keep current recipients
                      </button>
                    }
                  </div>
                }
              </fieldset>
            } @else {
              @if (keepingUrl()) {
                <div class="group">
                  <p class="field-label">URL</p>
                  <p class="static-value mono">{{ currentUrl() }}</p>
                  <p class="field-help">
                    Only the origin is shown. A new URL keeps the signing secret.
                  </p>
                  <button type="button" class="btn btn-secondary" (click)="replaceUrl()">
                    Replace URL
                  </button>
                </div>
              } @else {
                <ow-field
                  label="URL"
                  type="text"
                  inputmode="url"
                  placeholder="https://example.com/opswatch"
                  autocomplete="off"
                  hint="Must start with https://."
                  [mono]="true"
                  [control]="form.controls.url"
                  [submitted]="submitted()"
                  [serverError]="errors()['url']"
                />
                @if (editing()) {
                  <p class="header-actions">
                    <button type="button" class="btn btn-secondary" (click)="keepUrl()">
                      Keep current URL
                    </button>
                  </p>
                }
              }
            }

            <div class="form-actions form-submit">
              <button
                type="submit"
                class="btn btn-primary"
                [disabled]="busy()"
                [attr.aria-busy]="busy()"
              >
                {{ editing() ? 'Save changes' : 'Create channel' }}
              </button>
              <a class="btn btn-secondary" [routerLink]="editing() ? detailLink() : listLink()"
                >Cancel</a
              >
            </div>
          </form>
        }
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelFormPage {
  private readonly route = inject(ActivatedRoute);
  private readonly params = this.route.snapshot.paramMap;
  private readonly mode: 'create' | 'edit' =
    this.route.snapshot.data['mode'] === 'edit' ? 'edit' : 'create';
  protected readonly orgId = this.params.get('orgId') ?? '';
  private readonly channelId = this.params.get('channelId') ?? '';

  private readonly api = inject(ChannelApi);
  private readonly directory = inject(DirectoryService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected readonly access = injectChannelAccess(signal(this.orgId));
  protected readonly canWrite = computed(() =>
    can(this.directory.roleOf(this.orgId), 'CHANNEL_WRITE'),
  );
  protected readonly editing = signal(this.mode === 'edit');
  protected readonly types: readonly { value: ChannelType; label: string }[] = [
    { value: 'EMAIL', label: 'Email' },
    { value: 'WEBHOOK', label: 'Webhook' },
  ];
  protected readonly maxRecipients = LIMITS.recipientsMax;

  protected readonly form = new FormGroup({
    name: new FormControl('', { nonNullable: true }),
    type: new FormControl<ChannelType>('EMAIL', { nonNullable: true }),
    projectId: new FormControl('', { nonNullable: true }),
    url: new FormControl('', { nonNullable: true }),
  });
  protected readonly rows = signal<readonly FormControl<string>[]>([]);
  protected readonly type = signal<ChannelType>('EMAIL');
  /** The project chosen, for the hint under the selector; empty means every project. */
  protected readonly projectId = signal('');
  protected readonly projectHint = computed(() =>
    this.projectId() === ''
      ? 'The channel receives the incidents of every project.'
      : 'The channel receives the incidents of this project only.',
  );
  protected readonly projects = computed(() => this.directory.projectsOf(this.orgId));

  protected readonly loaded = signal<Loaded | null>(null);
  protected readonly loadProblem = signal<Problem | null>(null);
  protected readonly notFound = signal(false);
  protected readonly replacingRecipients = signal(false);
  protected readonly replacingUrl = signal(false);
  protected readonly currentRecipients = computed(
    () => this.loaded()?.channel.email?.recipients ?? [],
  );
  protected readonly currentUrl = computed(() => this.loaded()?.channel.webhook?.url ?? '');
  /** An existing channel shows its masked recipients until the user chooses to replace them. */
  protected readonly keepingRecipients = computed(() => this.editing() && !this.replacingRecipients());
  protected readonly keepingUrl = computed(() => this.editing() && !this.replacingUrl());

  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly problem = signal<Problem | null>(null);
  protected readonly errors = signal<Readonly<Record<string, string>>>({});
  protected readonly stale = computed(() => {
    const problem = this.problem();
    return problem !== null && (isStaleWrite(problem) || problem.status === 409);
  });
  protected readonly retryText = computed(() => {
    const problem = this.problem();
    return problem ? retryMessage(problem) : undefined;
  });

  /** The new webhook, once created: its secret is held here and nowhere else. */
  protected readonly created = signal<{
    readonly id: string;
    readonly name: string;
    readonly secret: string;
  } | null>(null);

  constructor() {
    void this.directory.loadProjects(this.orgId);
    this.addRow('');
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.errors.set({}));
    this.form.controls.projectId.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((projectId) => this.projectId.set(projectId));
    this.form.controls.type.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((type) => this.type.set(type));
    if (this.mode === 'edit') {
      // The channel is read once the role says the user may see it.
      effect(() => {
        // A member can read channels but not edit them: the page says so and asks for nothing.
        const granted = this.access.state() === 'granted' && this.canWrite();
        untracked(() => {
          if (granted && this.loaded() === null && !this.notFound()) void this.load();
        });
      });
    }
  }

  protected listLink(): string[] {
    return ['/orgs', this.orgId, 'channels'];
  }

  protected detailLink(): string[] {
    return [...this.listLink(), this.channelId];
  }

  protected reload(): void {
    this.problem.set(null);
    if (this.mode === 'edit') {
      void this.load();
    } else {
      this.access.retry();
    }
  }

  private async load(): Promise<void> {
    this.loadProblem.set(null);
    try {
      const { body, etag } = await this.api.get(this.channelId);
      if (body.organizationId !== this.orgId) {
        this.notFound.set(true);
        return;
      }
      this.loaded.set({ channel: body, etag });
      this.type.set(body.type === 'WEBHOOK' ? 'WEBHOOK' : 'EMAIL');
      this.replacingRecipients.set(false);
      this.replacingUrl.set(false);
      const initial = formFromChannel(body);
      this.form.patchValue(
        { name: initial.name, type: initial.type, projectId: initial.projectId, url: '' },
        { emitEvent: false },
      );
      this.projectId.set(initial.projectId);
      this.setRows(['']);
      this.submitted.set(false);
      this.errors.set({});
    } catch (error) {
      const problem = toProblem(error);
      if (problem.status === 404) {
        this.notFound.set(true);
      } else {
        this.loadProblem.set(problem);
      }
    }
  }

  // The rows of recipients

  private addRow(value: string): FormControl<string> {
    const control = new FormControl(value, { nonNullable: true });
    control.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.errors.set({}));
    this.rows.update((rows) => [...rows, control]);
    return control;
  }

  private setRows(values: readonly string[]): void {
    this.rows.set([]);
    values.forEach((value) => this.addRow(value));
  }

  protected addRecipient(): void {
    if (this.rows().length >= LIMITS.recipientsMax) return;
    this.addRow('');
    this.errors.set({});
  }

  protected removeRecipient(index: number): void {
    if (this.rows().length <= 1) return;
    this.rows.update((rows) => rows.filter((_, position) => position !== index));
    this.errors.set({});
  }

  /** «Replace recipients»: the editor opens with one empty row, as the masked addresses cannot be copied. */
  protected replaceRecipients(): void {
    this.replacingRecipients.set(true);
    this.setRows(['']);
  }

  protected keepRecipients(): void {
    this.replacingRecipients.set(false);
    this.setRows(['']);
    this.errors.set({});
  }

  protected replaceUrl(): void {
    this.replacingUrl.set(true);
    this.form.controls.url.setValue('', { emitEvent: false });
  }

  protected keepUrl(): void {
    this.replacingUrl.set(false);
    this.form.controls.url.setValue('', { emitEvent: false });
    this.errors.set({});
  }

  protected status = recipientStatus;

  // Submit

  private value(): ChannelFormValue {
    const raw = this.form.getRawValue();
    return {
      ...EMPTY_CHANNEL_FORM,
      name: raw.name,
      type: this.editing() ? this.type() : raw.type,
      projectId: raw.projectId,
      url: raw.url,
      recipients: this.rows().map((row) => row.value),
    };
  }

  protected async submit(): Promise<void> {
    // Zoneless: `[disabled]` arrives with the next render, so a quick second click gets here.
    if (this.busy()) return;
    this.submitted.set(true);
    const value = this.value();
    const replacing = {
      recipients: this.replacingRecipients(),
      url: this.replacingUrl(),
    };
    const clientErrors = validateChannelForm(value, this.mode, replacing);
    if (Object.keys(clientErrors).length > 0) {
      this.errors.set(clientErrors);
      focusFirstInvalid(this.host, this.injector);
      return;
    }
    this.busy.set(true);
    this.problem.set(null);
    try {
      if (this.mode === 'create') {
        await this.create(value);
      } else {
        await this.update(value, replacing);
      }
    } catch (error) {
      const problem = toProblem(error);
      this.problem.set(problem);
      this.errors.set(channelFieldErrors(problem));
      focusFirstInvalid(this.host, this.injector);
    } finally {
      this.busy.set(false);
    }
  }

  private async create(value: ChannelFormValue): Promise<void> {
    const { body } = await this.api.create(this.orgId, buildCreateChannelBody(value));
    const id = body.id ?? '';
    this.toast.show('Channel created');
    const secret = body.webhook?.signingSecret;
    if (value.type === 'WEBHOOK' && secret) {
      // No navigation: the secret stays in this component and is shown once.
      this.created.set({ id, name: body.name ?? value.name.trim(), secret });
      return;
    }
    await this.router.navigate([...this.listLink(), id]);
  }

  private async update(
    value: ChannelFormValue,
    replacing: { recipients: boolean; url: boolean },
  ): Promise<void> {
    const current = this.loaded();
    if (!current) return;
    const patch = buildPatchChannelBody(formFromChannel(current.channel), value, replacing);
    if (isEmptyChannelPatch(patch)) {
      await this.router.navigate(this.detailLink());
      return;
    }
    await this.api.update(this.channelId, patch, current.etag);
    this.toast.show('Channel saved');
    await this.router.navigate(this.detailLink());
  }
}

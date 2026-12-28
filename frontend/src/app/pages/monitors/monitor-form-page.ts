import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormArray, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DirectoryService } from '../../core/directory/directory.service';
import {
  DEFAULT_MONITOR_FORM,
  FormMode,
  MAX_HEADERS,
  MonitorFormValue,
  buildCreateBody,
  buildPatchBody,
  formFromMonitor,
  isEmptyPatch,
  monitorFieldErrors,
  validateMonitorForm,
} from '../../core/monitoring/monitor-form';
import { Monitor, MonitoringApi } from '../../core/monitoring/monitoring-api';
import { can } from '../../core/permissions/permissions';
import {
  Problem,
  isRuleViolation,
  isStaleWrite,
  ruleViolationText,
  toProblem,
} from '../../core/problem/problem';
import { ToastService } from '../../core/toast/toast.service';
import { notBlank } from '../../core/validators';
import { ShellNotFound } from '../../shell/shell-not-found';
import { Icon } from '../../shared/icons/icon';
import { ErrorGlyph } from '../../shared/ui/error-glyph';
import { Field } from '../../shared/ui/field';
import { focusFirstInvalid } from '../../shared/ui/focus-invalid';
import { ProblemAlert } from '../../shared/ui/problem-alert';

type HeaderGroup = FormGroup<{ name: FormControl<string>; value: FormControl<string> }>;
type Loaded = { readonly monitor: Monitor; readonly etag: string | null };

const newHeaderRow = (name = '', value = ''): HeaderGroup =>
  new FormGroup({
    name: new FormControl(name, { nonNullable: true }),
    value: new FormControl(value, { nonNullable: true }),
  });

/**
 * `…/monitors/new` and `…/monitors/:monitorId/edit`: one form for both. Creating sends what the
 * user filled in (a box left empty uses the API default); editing sends only what changed, with
 * the `ETag` of the monitor in `If-Match`. The values of the headers are write-only, so an
 * existing monitor lists their names and the editor opens only on «Replace headers».
 */
@Component({
  selector: 'ow-monitor-form-page',
  imports: [ReactiveFormsModule, RouterLink, Field, ProblemAlert, Icon, ErrorGlyph, ShellNotFound],
  template: `
    @if (notFound()) {
      <ow-shell-not-found title="Monitor not found" />
    } @else {
      <div class="container page">
        <nav aria-label="Breadcrumb" class="crumbs">
          <ol>
            <li><a class="link" [routerLink]="listLink()">Monitors</a></li>
            @if (editing() && loaded(); as current) {
              <li>
                <a class="link" [routerLink]="detailLink()">{{ current.monitor.name }}</a>
              </li>
              <li aria-current="page">Edit</li>
            } @else {
              <li aria-current="page">New monitor</li>
            }
          </ol>
        </nav>

        <header class="page-header">
          <div class="page-heading">
            <h1 class="page-title">{{ editing() ? 'Edit monitor' : 'New monitor' }}</h1>
            @if (projectName(); as name) {
              <p class="page-sub">{{ name }}</p>
            }
          </div>
        </header>

        @if (denied()) {
          <section class="empty">
            <h2 class="empty-title">You cannot change monitors here</h2>
            <p class="empty-text">
              Only an owner, an admin or a member of the organization can create and edit monitors.
            </p>
            <a class="btn btn-secondary" [routerLink]="listLink()">Back to monitors</a>
          </section>
        } @else if (editing() && !loaded()) {
          @if (loadProblem(); as failure) {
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
            <ow-problem-alert
              [problem]="failure"
              [text]="ruleText(failure)"
              [quiet]="isRuleViolation(failure)"
            >
              @if (stale()) {
                <button type="button" class="btn btn-secondary btn-sm" (click)="reload()">
                  Reload
                </button>
              }
            </ow-problem-alert>
          }

          <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
            <div class="form-row two">
              <ow-field
                label="Name"
                hint="1 to 100 characters, unique in the project."
                [control]="form.controls.name"
                [messages]="nameMessages"
                [submitted]="submitted()"
                [serverError]="errors()['name']"
              />
              <ow-field
                label="URL"
                type="text"
                inputmode="url"
                placeholder="https://example.com/health"
                [mono]="true"
                hint="An http or https address."
                [control]="form.controls.url"
                [messages]="urlMessages"
                [submitted]="submitted()"
                [serverError]="errors()['url']"
              />
            </div>

            <div class="form-row three">
              <fieldset class="group">
                <legend class="field-label">Method</legend>
                <div class="segmented">
                  @for (method of methods; track method) {
                    <label class="segment">
                      <input
                        type="radio"
                        class="visually-hidden"
                        name="httpMethod"
                        [value]="method"
                        [attr.value]="method"
                        formControlName="httpMethod"
                      />
                      <span class="mono">{{ method }}</span>
                    </label>
                  }
                </div>
                @if (errors()['httpMethod']; as message) {
                  <p class="field-error"><ow-error-glyph />{{ message }}</p>
                }
              </fieldset>

              <fieldset class="group">
                <legend class="field-label">Expected status</legend>
                <div class="range">
                  <ow-field
                    label="Expected status from"
                    inputmode="numeric"
                    [hideLabel]="true"
                    [mono]="true"
                    [control]="form.controls.statusMin"
                    [submitted]="submitted()"
                    [serverError]="errors()['expectedStatus.min'] ?? errors()['expectedStatus']"
                  />
                  <span class="range-sep" aria-hidden="true">to</span>
                  <ow-field
                    label="Expected status to"
                    inputmode="numeric"
                    [hideLabel]="true"
                    [mono]="true"
                    [control]="form.controls.statusMax"
                    [submitted]="submitted()"
                    [serverError]="errors()['expectedStatus.max']"
                  />
                </div>
              </fieldset>

              <div class="group check-group">
                <label class="check">
                  <input type="checkbox" formControlName="followRedirects" />
                  <span>Follow redirects</span>
                </label>
              </div>
            </div>

            <div class="form-row three">
              <ow-field
                label="Interval"
                inputmode="numeric"
                unit="s"
                hint="30 to 3,600"
                [mono]="true"
                [control]="form.controls.intervalSeconds"
                [submitted]="submitted()"
                [serverError]="errors()['intervalSeconds']"
              />
              <ow-field
                label="Timeout"
                inputmode="numeric"
                unit="ms"
                hint="1,000 to 30,000 and below the interval"
                [mono]="true"
                [control]="form.controls.timeoutMs"
                [submitted]="submitted()"
                [serverError]="errors()['timeoutMs']"
              />
              <ow-field
                label="Degraded above"
                inputmode="numeric"
                unit="ms"
                hint="Optional. Slower than this counts as degraded; leave empty to turn it off."
                [mono]="true"
                [control]="form.controls.degradedThresholdMs"
                [submitted]="submitted()"
                [serverError]="errors()['degradedThresholdMs']"
              />
            </div>

            <div class="form-row three">
              <ow-field
                label="Down after"
                inputmode="numeric"
                unit="checks"
                hint="Failed checks in a row, 1 to 10"
                [mono]="true"
                [control]="form.controls.failureThreshold"
                [submitted]="submitted()"
                [serverError]="errors()['failureThreshold']"
              />
              <ow-field
                label="Recovered after"
                inputmode="numeric"
                unit="checks"
                hint="Good checks in a row, 1 to 10"
                [mono]="true"
                [control]="form.controls.recoveryThreshold"
                [submitted]="submitted()"
                [serverError]="errors()['recoveryThreshold']"
              />
            </div>

            <fieldset class="group headers">
              <legend class="section-title">Headers</legend>
              <p class="field-help">
                Sent with every check, up to {{ maxHeaders }}. Values are stored encrypted and are
                never shown again.
              </p>

              @if (keepingHeaders()) {
                <ul class="header-list">
                  @for (name of existingHeaders(); track name) {
                    <li>
                      <span class="mono">{{ name }}</span>
                      <span class="header-note">value set, hidden</span>
                    </li>
                  }
                </ul>
                <button type="button" class="btn btn-secondary" (click)="replaceHeaders()">
                  Replace headers
                </button>
              } @else {
                @if (editing() && existingHeaders().length > 0) {
                  <p class="field-help">
                    Enter the values again: the headers below replace the current ones.
                  </p>
                }
                @for (row of rows(); track row; let i = $index) {
                  <div class="header-row">
                    <ow-field
                      [label]="'Header ' + (i + 1) + ' name'"
                      placeholder="Header name"
                      [hideLabel]="true"
                      [mono]="true"
                      [control]="row.controls.name"
                      [submitted]="submitted()"
                      [serverError]="errors()['headers[' + i + '].name']"
                    />
                    <ow-field
                      [label]="'Header ' + (i + 1) + ' value'"
                      placeholder="Value"
                      autocomplete="off"
                      [hideLabel]="true"
                      [mono]="true"
                      [control]="row.controls.value"
                      [submitted]="submitted()"
                      [serverError]="errors()['headers[' + i + '].value']"
                    />
                    <button
                      type="button"
                      class="btn btn-secondary header-remove"
                      [attr.aria-label]="'Remove header ' + (i + 1)"
                      (click)="removeHeader(i)"
                    >
                      <ow-icon name="trash" />
                      <span class="remove-text" aria-hidden="true">Remove</span>
                    </button>
                  </div>
                }
                @if (errors()['headers']; as message) {
                  <p class="field-error"><ow-error-glyph />{{ message }}</p>
                }
                <div class="header-actions">
                  <button
                    type="button"
                    class="btn btn-secondary"
                    [disabled]="rows().length >= maxHeaders"
                    (click)="addHeader()"
                  >
                    <ow-icon name="plus" />
                    <span>Add header</span>
                  </button>
                  @if (editing() && existingHeaders().length > 0) {
                    <button type="button" class="btn btn-secondary" (click)="keepHeaders()">
                      Keep current headers
                    </button>
                  }
                </div>
              }
            </fieldset>

            <div class="form-actions form-submit">
              <button
                type="submit"
                class="btn btn-primary"
                [disabled]="busy()"
                [attr.aria-busy]="busy()"
              >
                {{ editing() ? 'Save changes' : 'Create monitor' }}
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
export class MonitorFormPage {
  private readonly route = inject(ActivatedRoute);
  private readonly params = this.route.snapshot.paramMap;
  private readonly mode: FormMode = this.route.snapshot.data['mode'] === 'edit' ? 'edit' : 'create';
  protected readonly orgId = this.params.get('orgId') ?? '';
  protected readonly projectId = this.params.get('projectId') ?? '';
  private readonly monitorId = this.params.get('monitorId') ?? '';

  private readonly api = inject(MonitoringApi);
  private readonly directory = inject(DirectoryService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected readonly editing = signal(this.mode === 'edit');
  protected readonly methods = ['GET', 'HEAD'] as const;
  protected readonly maxHeaders = MAX_HEADERS;

  protected readonly form = new FormGroup({
    name: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, notBlank, Validators.maxLength(100)],
    }),
    url: new FormControl('', { nonNullable: true, validators: [Validators.required, notBlank] }),
    httpMethod: new FormControl<'GET' | 'HEAD'>('GET', { nonNullable: true }),
    statusMin: new FormControl('', { nonNullable: true }),
    statusMax: new FormControl('', { nonNullable: true }),
    followRedirects: new FormControl(true, { nonNullable: true }),
    intervalSeconds: new FormControl('', { nonNullable: true }),
    timeoutMs: new FormControl('', { nonNullable: true }),
    degradedThresholdMs: new FormControl('', { nonNullable: true }),
    failureThreshold: new FormControl('', { nonNullable: true }),
    recoveryThreshold: new FormControl('', { nonNullable: true }),
    headers: new FormArray<HeaderGroup>([]),
  });
  protected readonly rows = signal<readonly HeaderGroup[]>([]);

  protected readonly nameMessages = {
    required: 'Enter a name.',
    maxlength: 'Use at most 100 characters.',
  };
  protected readonly urlMessages = { required: 'Enter an address.' };

  protected readonly loaded = signal<Loaded | null>(null);
  protected readonly loadProblem = signal<Problem | null>(null);
  protected readonly notFound = signal(false);
  /** The names of the headers the monitor has; their values are never returned. */
  protected readonly existingHeaders = signal<readonly string[]>([]);
  /** An existing monitor with headers shows their names until the user chooses to replace them. */
  protected readonly replacing = signal(false);
  protected readonly keepingHeaders = computed(
    () => this.editing() && this.existingHeaders().length > 0 && !this.replacing(),
  );

  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly problem = signal<Problem | null>(null);
  protected readonly errors = signal<Readonly<Record<string, string>>>({});
  protected readonly isRuleViolation = isRuleViolation;
  protected readonly ruleText = ruleViolationText;
  protected readonly stale = computed(() => {
    const problem = this.problem();
    return problem !== null && isStaleWrite(problem);
  });

  protected readonly denied = computed(() => {
    const role = this.directory.roleOf(this.orgId);
    return role !== null && !can(role, 'MONITOR_WRITE');
  });
  protected readonly projectName = computed(
    () => this.directory.projectsOf(this.orgId).items.find((p) => p.id === this.projectId)?.name,
  );

  constructor() {
    void this.directory.loadOrganizations();
    this.apply(DEFAULT_MONITOR_FORM);
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.errors.set({}));
    if (this.mode === 'edit') {
      void this.load();
    }
  }

  protected listLink(): string[] {
    return ['/orgs', this.orgId, 'projects', this.projectId, 'monitors'];
  }

  protected detailLink(): string[] {
    return [...this.listLink(), this.monitorId];
  }

  protected reload(): void {
    this.problem.set(null);
    void this.load();
  }

  private async load(): Promise<void> {
    this.loadProblem.set(null);
    try {
      const { body, etag } = await this.api.get(this.monitorId);
      if (body.projectId !== this.projectId) {
        this.notFound.set(true);
        return;
      }
      this.loaded.set({ monitor: body, etag });
      this.existingHeaders.set((body.headers ?? []).map((header) => header.name ?? ''));
      this.replacing.set(false);
      this.apply(formFromMonitor(body));
    } catch (error) {
      const problem = toProblem(error);
      if (problem.status === 404) {
        this.notFound.set(true);
      } else {
        this.loadProblem.set(problem);
      }
    }
  }

  /** Puts a set of values in the form, with the header rows it lists. */
  private apply(value: MonitorFormValue): void {
    this.form.patchValue({ ...value, headers: undefined }, { emitEvent: false });
    this.setRows(value.headers.map((row) => newHeaderRow(row.name, row.value)));
    this.form.markAsUntouched();
    this.submitted.set(false);
    this.errors.set({});
  }

  private setRows(groups: readonly HeaderGroup[]): void {
    this.form.controls.headers.clear({ emitEvent: false });
    groups.forEach((group) => this.form.controls.headers.push(group, { emitEvent: false }));
    this.rows.set(groups);
  }

  protected addHeader(): void {
    if (this.rows().length >= MAX_HEADERS) return;
    this.setRows([...this.rows(), newHeaderRow()]);
    this.errors.set({});
  }

  protected removeHeader(index: number): void {
    this.setRows(this.rows().filter((_, position) => position !== index));
    this.errors.set({});
  }

  /** «Replace headers»: the editor opens with the names, and the values to be typed again. */
  protected replaceHeaders(): void {
    this.replacing.set(true);
    this.setRows(this.existingHeaders().map((name) => newHeaderRow(name, '')));
  }

  protected keepHeaders(): void {
    this.replacing.set(false);
    this.setRows([]);
    this.errors.set({});
  }

  private value(): MonitorFormValue {
    const raw = this.form.getRawValue();
    return {
      ...raw,
      headers: this.rows().map((row) => row.getRawValue()),
    };
  }

  protected async submit(): Promise<void> {
    this.submitted.set(true);
    const value = this.value();
    const clientErrors = validateMonitorForm(value, this.mode);
    if (this.form.invalid || Object.keys(clientErrors).length > 0) {
      this.errors.set(clientErrors);
      focusFirstInvalid(this.host, this.injector);
      return;
    }
    this.busy.set(true);
    this.problem.set(null);
    try {
      const saved = this.mode === 'create' ? await this.create(value) : await this.update(value);
      if (saved !== null) {
        this.toast.show(this.mode === 'create' ? 'Monitor created' : 'Monitor saved');
        await this.router.navigate([...this.listLink(), saved]);
      }
    } catch (error) {
      const problem = toProblem(error);
      this.problem.set(problem);
      this.errors.set(monitorFieldErrors(problem));
      focusFirstInvalid(this.host, this.injector);
    } finally {
      this.busy.set(false);
    }
  }

  private async create(value: MonitorFormValue): Promise<string> {
    const created = await this.api.create(this.projectId, buildCreateBody(value));
    return created.body.id ?? '';
  }

  /** `null` when nothing changed: no request, back to the detail. */
  private async update(value: MonitorFormValue): Promise<string | null> {
    const current = this.loaded();
    if (!current) return null;
    const headersReplaced =
      this.existingHeaders().length > 0 ? this.replacing() : value.headers.length > 0;
    const body = buildPatchBody(formFromMonitor(current.monitor), value, headersReplaced);
    if (isEmptyPatch(body)) {
      await this.router.navigate(this.detailLink());
      return null;
    }
    await this.api.update(this.monitorId, body, current.etag);
    return this.monitorId;
  }
}

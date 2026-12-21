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
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DirectoryService } from '../../core/directory/directory.service';
import { Project, OrganizationApi } from '../../core/organization/organization-api';
import { can } from '../../core/permissions/permissions';
import { Problem, fieldMessages, isStaleWrite, toProblem } from '../../core/problem/problem';
import { ToastService } from '../../core/toast/toast.service';
import { notBlank } from '../../core/validators';
import { ShellNotFound } from '../../shell/shell-not-found';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog';
import { Field } from '../../shared/ui/field';
import { focusFirstInvalid } from '../../shared/ui/focus-invalid';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { buildProjectPatch, projectFieldErrors } from './project-errors';

type Loaded = { readonly project: Project; readonly etag: string | null };

/** `/orgs/:orgId/projects/:projectId/settings`: edit the project and delete it. */
@Component({
  selector: 'ow-project-settings-page',
  imports: [ReactiveFormsModule, RouterLink, Field, ProblemAlert, ConfirmDialog, ShellNotFound],
  template: `
    @if (notFound()) {
      <ow-shell-not-found title="Project not found" />
    } @else {
      <div class="container page">
        <header class="page-header">
          <div class="page-heading">
            <h1 class="page-title">Project settings</h1>
            @if (loaded(); as current) {
              <p class="page-sub">{{ current.project.name }}</p>
            }
          </div>
        </header>

        @if (loaded(); as current) {
          <section class="form-narrow" aria-labelledby="project-details-heading">
            <h2 class="section-title" id="project-details-heading">Details</h2>
            @if (problem(); as failure) {
              <ow-problem-alert [problem]="failure">
                @if (stale()) {
                  <button type="button" class="btn btn-secondary btn-sm" (click)="reload()">
                    Reload
                  </button>
                }
              </ow-problem-alert>
            }
            @if (canWrite()) {
              <form [formGroup]="form" (ngSubmit)="save()" novalidate>
                <ow-field
                  label="Name"
                  hint="1 to 100 characters, unique in the organization."
                  [control]="form.controls.name"
                  [messages]="nameMessages"
                  [submitted]="submitted()"
                  [serverError]="serverErrors()['name']"
                />
                <ow-field
                  label="Description"
                  hint="Optional. Up to 500 characters."
                  [multiline]="true"
                  [control]="form.controls.description"
                  [messages]="descriptionMessages"
                  [submitted]="submitted()"
                  [serverError]="serverErrors()['description']"
                />
                <div class="form-actions">
                  <button
                    type="submit"
                    class="btn btn-primary"
                    [disabled]="busy()"
                    [attr.aria-busy]="busy()"
                  >
                    Save changes
                  </button>
                  <a class="btn btn-secondary" [routerLink]="['/orgs', orgId, 'projects']"
                    >Cancel</a
                  >
                </div>
              </form>
            } @else {
              <dl class="guides">
                <div class="guide">
                  <dt>Name</dt>
                  <dd>{{ current.project.name }}</dd>
                </div>
                <div class="guide">
                  <dt>Description</dt>
                  <dd>{{ current.project.description || '–' }}</dd>
                </div>
              </dl>
              <p class="field-help">Only an owner or an admin can edit the project.</p>
            }
          </section>

          @if (canWrite()) {
            <section class="form-narrow danger-zone" aria-labelledby="project-delete-heading">
              <h2 class="section-title" id="project-delete-heading">Delete project</h2>
              <p class="section-text">
                Deleting the project also deletes its monitors and their history. This cannot be
                undone.
              </p>
              <button type="button" class="btn btn-danger-outline" (click)="confirming.set(true)">
                Delete project
              </button>
            </section>
          }

          @if (confirming()) {
            <ow-confirm-dialog
              title="Delete project?"
              confirmLabel="Delete project"
              [busy]="deleting()"
              [problem]="deleteProblem()"
              (confirmed)="remove()"
              (dismissed)="closeDialog()"
            >
              <p>
                This deletes <strong>{{ current.project.name }}</strong
                >, its monitors and their history.
              </p>
            </ow-confirm-dialog>
          }
        } @else if (loadProblem(); as failure) {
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
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectSettingsPage {
  private readonly params = inject(ActivatedRoute).snapshot.paramMap;
  protected readonly orgId = this.params.get('orgId') ?? '';
  private readonly projectId = this.params.get('projectId') ?? '';
  private readonly api = inject(OrganizationApi);
  private readonly directory = inject(DirectoryService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected readonly loaded = signal<Loaded | null>(null);
  protected readonly loadProblem = signal<Problem | null>(null);
  protected readonly notFound = signal(false);
  protected readonly canWrite = computed(() =>
    can(this.directory.roleOf(this.orgId), 'PROJECT_WRITE'),
  );

  protected readonly form = new FormGroup({
    name: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, notBlank, Validators.maxLength(100)],
    }),
    description: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(500)] }),
  });
  protected readonly nameMessages = {
    required: 'Enter a name.',
    maxlength: 'Use at most 100 characters.',
  };
  protected readonly descriptionMessages = { maxlength: 'Use at most 500 characters.' };

  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly problem = signal<Problem | null>(null);
  protected readonly stale = computed(() => {
    const problem = this.problem();
    return problem !== null && isStaleWrite(problem);
  });
  protected readonly serverErrors = signal<Readonly<Record<string, string>>>({});

  protected readonly confirming = signal(false);
  protected readonly deleting = signal(false);
  protected readonly deleteProblem = signal<Problem | null>(null);

  constructor() {
    void this.directory.loadOrganizations();
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.serverErrors.set({}));
    void this.load();
  }

  protected reload(): void {
    this.problem.set(null);
    void this.load();
  }

  private async load(): Promise<void> {
    this.loadProblem.set(null);
    try {
      const { body, etag } = await this.api.getProject(this.projectId);
      if (body.organizationId !== this.orgId) {
        this.notFound.set(true);
        return;
      }
      this.start({ project: body, etag });
    } catch (error) {
      const problem = toProblem(error);
      if (problem.status === 404) {
        this.notFound.set(true);
      } else {
        this.loadProblem.set(problem);
      }
    }
  }

  private start(loaded: Loaded): void {
    this.loaded.set(loaded);
    this.form.setValue(
      { name: loaded.project.name ?? '', description: loaded.project.description ?? '' },
      { emitEvent: false },
    );
    this.form.markAsUntouched();
    this.submitted.set(false);
    this.serverErrors.set({});
  }

  protected async save(): Promise<void> {
    const current = this.loaded();
    if (!current) return;
    this.submitted.set(true);
    if (this.form.invalid) {
      focusFirstInvalid(this.host, this.injector);
      return;
    }
    const body = buildProjectPatch(
      { name: current.project.name ?? '', description: current.project.description ?? '' },
      this.form.getRawValue(),
    );
    if (Object.keys(body).length === 0) {
      return; // nothing changed: nothing to send
    }
    this.busy.set(true);
    this.problem.set(null);
    try {
      const saved = await this.api.updateProject(this.projectId, body, current.etag);
      this.start({ project: saved.body, etag: saved.etag });
      await this.directory.loadProjects(this.orgId, true, true);
      this.toast.show('Project saved');
    } catch (error) {
      const problem = toProblem(error);
      this.problem.set(problem);
      this.serverErrors.set(projectFieldErrors(problem, fieldMessages(problem)));
      focusFirstInvalid(this.host, this.injector);
    } finally {
      this.busy.set(false);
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
      await this.api.deleteProject(this.projectId);
    } catch (error) {
      this.deleteProblem.set(toProblem(error));
      this.deleting.set(false);
      return;
    }
    this.toast.show('Project deleted');
    // Leave first, then forget it: the organization page must not pick the deleted project.
    await this.router.navigate(['/orgs', this.orgId]);
    this.directory.removeProject(this.orgId, this.projectId);
    void this.directory.loadProjects(this.orgId, true, true);
  }
}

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
import { OrganizationApi } from '../../core/organization/organization-api';
import { can } from '../../core/permissions/permissions';
import { Problem, fieldMessages, toProblem } from '../../core/problem/problem';
import { ToastService } from '../../core/toast/toast.service';
import { notBlank } from '../../core/validators';
import { Field } from '../../shared/ui/field';
import { focusFirstInvalid } from '../../shared/ui/focus-invalid';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { projectFieldErrors } from './project-errors';

/** `/orgs/:orgId/projects/new`: creates a project; it opens on the monitors of the new project. */
@Component({
  selector: 'ow-project-new-page',
  imports: [ReactiveFormsModule, RouterLink, Field, ProblemAlert],
  template: `
    <div class="container page">
      <header class="page-header">
        <div class="page-heading">
          <h1 class="page-title">New project</h1>
          <p class="page-sub">Monitors live inside a project.</p>
        </div>
      </header>

      @if (denied()) {
        <section class="empty">
          <h2 class="empty-title">You cannot create projects here</h2>
          <p class="empty-text">Only an owner or an admin of the organization can create a project.</p>
          <a class="btn btn-secondary" [routerLink]="['/orgs', orgId, 'projects']">Back to projects</a>
        </section>
      } @else {
        <div class="form-narrow">
          @if (problem(); as current) {
            <ow-problem-alert [problem]="current" />
          }
          <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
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
                Create project
              </button>
              <a class="btn btn-secondary" [routerLink]="['/orgs', orgId, 'projects']">Cancel</a>
            </div>
          </form>
        </div>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectNewPage {
  protected readonly orgId = inject(ActivatedRoute).snapshot.paramMap.get('orgId') ?? '';
  private readonly api = inject(OrganizationApi);
  private readonly directory = inject(DirectoryService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** Only once the role is known: while the list loads the form shows. */
  protected readonly denied = computed(() => {
    const role = this.directory.roleOf(this.orgId);
    return role !== null && !can(role, 'PROJECT_WRITE');
  });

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
  protected readonly serverErrors = signal<Readonly<Record<string, string>>>({});

  constructor() {
    void this.directory.loadOrganizations();
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.serverErrors.set({}));
  }

  protected async submit(): Promise<void> {
    this.submitted.set(true);
    if (this.form.invalid) {
      focusFirstInvalid(this.host, this.injector);
      return;
    }
    this.busy.set(true);
    this.problem.set(null);
    const { name, description } = this.form.getRawValue();
    try {
      const created = await this.api.createProject(this.orgId, {
        name: name.trim(),
        ...(description.trim() !== '' ? { description: description.trim() } : {}),
      });
      // The shell must know the project before the page that belongs to it opens.
      await this.directory.loadProjects(this.orgId, true, true);
      this.toast.show('Project created');
      await this.router.navigate(['/orgs', this.orgId, 'projects', created.id, 'monitors']);
    } catch (error) {
      const problem = toProblem(error);
      this.problem.set(problem);
      this.serverErrors.set(projectFieldErrors(problem, fieldMessages(problem)));
      focusFirstInvalid(this.host, this.injector);
    } finally {
      this.busy.set(false);
    }
  }
}

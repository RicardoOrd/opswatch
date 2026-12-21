import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { DirectoryService } from '../../core/directory/directory.service';
import { OrganizationApi } from '../../core/organization/organization-api';
import { Problem, fieldMessages, toProblem } from '../../core/problem/problem';
import { ToastService } from '../../core/toast/toast.service';
import { notBlank } from '../../core/validators';
import { Field } from '../../shared/ui/field';
import { focusFirstInvalid } from '../../shared/ui/focus-invalid';
import { ProblemAlert } from '../../shared/ui/problem-alert';

/** `/orgs/new`: creates an organization; whoever creates it is its owner. */
@Component({
  selector: 'ow-org-new-page',
  imports: [ReactiveFormsModule, RouterLink, Field, ProblemAlert],
  template: `
    <div class="container page">
      <header class="page-header">
        <div class="page-heading">
          <h1 class="page-title">New organization</h1>
          <p class="page-sub">An organization holds the projects and the members of a team.</p>
        </div>
      </header>

      <div class="form-narrow">
        @if (problem(); as current) {
          <ow-problem-alert [problem]="current" />
        }
        <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
          <ow-field
            label="Name"
            autocomplete="organization"
            hint="1 to 100 characters."
            [control]="form.controls.name"
            [messages]="nameMessages"
            [submitted]="submitted()"
            [serverError]="serverErrors()['name']"
          />
          <div class="form-actions">
            <button
              type="submit"
              class="btn btn-primary"
              [disabled]="busy()"
              [attr.aria-busy]="busy()"
            >
              Create organization
            </button>
            <a class="btn btn-secondary" routerLink="/orgs">Cancel</a>
          </div>
        </form>
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrgNewPage {
  private readonly api = inject(OrganizationApi);
  private readonly directory = inject(DirectoryService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected readonly form = new FormGroup({
    name: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, notBlank, Validators.maxLength(100)],
    }),
  });
  protected readonly nameMessages = {
    required: 'Enter a name.',
    maxlength: 'Use at most 100 characters.',
  };

  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly problem = signal<Problem | null>(null);
  protected readonly serverErrors = signal<Readonly<Record<string, string>>>({});

  constructor() {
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
    try {
      const created = await this.api.createOrganization(this.form.controls.name.value.trim());
      // The shell must know the organization before the page that belongs to it opens.
      await this.directory.loadOrganizations(true, true);
      this.toast.show('Organization created');
      await this.router.navigate(['/orgs', created.id, 'projects', 'new']);
    } catch (error) {
      const problem = toProblem(error);
      this.problem.set(problem);
      this.serverErrors.set(fieldMessages(problem));
      focusFirstInvalid(this.host, this.injector);
    } finally {
      this.busy.set(false);
    }
  }
}

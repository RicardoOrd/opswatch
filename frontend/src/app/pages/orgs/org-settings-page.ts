import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { DirectoryService } from '../../core/directory/directory.service';
import { OrganizationApi } from '../../core/organization/organization-api';
import { can } from '../../core/permissions/permissions';
import { Problem, fieldMessages, toProblem } from '../../core/problem/problem';
import { ToastService } from '../../core/toast/toast.service';
import { notBlank } from '../../core/validators';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog';
import { Field } from '../../shared/ui/field';
import { focusFirstInvalid } from '../../shared/ui/focus-invalid';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { labelOf } from '../../shared/ui/status';

/** `/orgs/:orgId/settings`: rename the organization and delete it, each with its own permission. */
@Component({
  selector: 'ow-org-settings-page',
  imports: [ReactiveFormsModule, Field, ProblemAlert, ConfirmDialog],
  template: `
    <div class="container page">
      <header class="page-header">
        <div class="page-heading">
          <h1 class="page-title">Organization settings</h1>
          @if (org(); as current) {
            <p class="page-sub">Your role: {{ roleLabel(current.myRole) }}</p>
          }
        </div>
      </header>

      @if (org(); as current) {
        <section class="form-narrow" aria-labelledby="org-name-heading">
          <h2 class="section-title" id="org-name-heading">Details</h2>
          @if (problem(); as failure) {
            <ow-problem-alert [problem]="failure" />
          }
          @if (canRename()) {
            <form [formGroup]="form" (ngSubmit)="save()" novalidate>
              <ow-field
                label="Name"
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
                  Save changes
                </button>
              </div>
            </form>
          } @else {
            <p class="static-value">{{ current.name }}</p>
            <p class="field-help">Only an owner or an admin can rename the organization.</p>
          }
        </section>

        @if (canDelete()) {
          <section class="form-narrow danger-zone" aria-labelledby="org-delete-heading">
            <h2 class="section-title" id="org-delete-heading">Delete organization</h2>
            <p class="section-text">
              Deleting the organization also deletes its projects and monitors, for every member.
              This cannot be undone.
            </p>
            <button type="button" class="btn btn-danger-outline" (click)="confirming.set(true)">
              Delete organization
            </button>
          </section>
        }

        @if (confirming()) {
          <ow-confirm-dialog
            title="Delete organization?"
            confirmLabel="Delete organization"
            requireLabel="Organization name"
            [requireText]="current.name"
            [busy]="deleting()"
            [problem]="deleteProblem()"
            (confirmed)="remove(current.id)"
            (dismissed)="closeDialog()"
          >
            <p>
              This deletes <strong>{{ current.name }}</strong
              >, its projects and its monitors. Type the name of the organization to confirm.
            </p>
          </ow-confirm-dialog>
        }
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrgSettingsPage {
  private readonly orgId = inject(ActivatedRoute).snapshot.paramMap.get('orgId') ?? '';
  private readonly api = inject(OrganizationApi);
  private readonly directory = inject(DirectoryService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected readonly org = computed(() =>
    this.directory.organizations().items.find((item) => item.id === this.orgId),
  );
  protected readonly canRename = computed(() => can(this.org()?.myRole, 'ORGANIZATION_UPDATE'));
  protected readonly canDelete = computed(() => can(this.org()?.myRole, 'ORGANIZATION_DELETE'));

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

  protected readonly confirming = signal(false);
  protected readonly deleting = signal(false);
  protected readonly deleteProblem = signal<Problem | null>(null);

  constructor() {
    void this.directory.loadOrganizations();
    // The form starts with the name the first time the organization is known.
    let started = false;
    effect(() => {
      const current = this.org();
      if (current && !started) {
        started = true;
        untracked(() => this.form.controls.name.setValue(current.name, { emitEvent: false }));
      }
    });
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.serverErrors.set({}));
  }

  protected roleLabel(role: string | null): string {
    return labelOf(role);
  }

  protected async save(): Promise<void> {
    this.submitted.set(true);
    if (this.form.invalid) {
      focusFirstInvalid(this.host, this.injector);
      return;
    }
    const name = this.form.controls.name.value.trim();
    if (name === this.org()?.name) {
      return; // nothing changed: nothing to send
    }
    this.busy.set(true);
    this.problem.set(null);
    try {
      await this.api.renameOrganization(this.orgId, name);
      await this.directory.loadOrganizations(true, true);
      this.form.controls.name.setValue(name, { emitEvent: false });
      this.submitted.set(false);
      this.toast.show('Organization saved');
    } catch (error) {
      const problem = toProblem(error);
      this.problem.set(problem);
      this.serverErrors.set(fieldMessages(problem));
      focusFirstInvalid(this.host, this.injector);
    } finally {
      this.busy.set(false);
    }
  }

  protected closeDialog(): void {
    this.confirming.set(false);
    this.deleteProblem.set(null);
  }

  protected async remove(orgId: string): Promise<void> {
    this.deleting.set(true);
    this.deleteProblem.set(null);
    try {
      await this.api.deleteOrganization(orgId);
    } catch (error) {
      this.deleteProblem.set(toProblem(error));
      this.deleting.set(false);
      return;
    }
    this.toast.show('Organization deleted');
    // Leave first, then forget it: the start page must not pick the deleted organization.
    await this.router.navigateByUrl('/');
    this.directory.removeOrganization(orgId);
    void this.directory.loadOrganizations(true, true);
  }
}

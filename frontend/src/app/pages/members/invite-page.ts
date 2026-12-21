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
import { injectOrgAccess } from '../../core/directory/org-access';
import { MemberApi } from '../../core/members/member-api';
import { Role, invitableRoles } from '../../core/permissions/permissions';
import { Problem, fieldMessages, retryMessage, toProblem } from '../../core/problem/problem';
import { ToastService } from '../../core/toast/toast.service';
import { PageDenied } from '../../shell/page-denied';
import { Field } from '../../shared/ui/field';
import { focusFirstInvalid } from '../../shared/ui/focus-invalid';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { RoleRadios } from './role-radios';

/**
 * `/orgs/:orgId/members/invite`: invite someone by email with a role. The roles on offer are the ones
 * the user can give; `Viewer`, the least privilege, is marked. The invitation email carries a link
 * the person has to accept, signed in with an account for that address.
 */
@Component({
  selector: 'ow-invite-page',
  imports: [ReactiveFormsModule, RouterLink, Field, ProblemAlert, RoleRadios, PageDenied],
  template: `
    @if (access.state() === 'denied') {
      <ow-page-denied
        title="You can't invite people to this organization."
        text="Only an owner or an admin can invite people."
        [backLink]="membersLink()"
        backLabel="Back to members"
      />
    } @else {
      <div class="container page">
        <nav aria-label="Breadcrumb" class="crumbs">
          <ol>
            <li><a class="link" [routerLink]="membersLink()">Members</a></li>
            <li aria-current="page">Invite someone</li>
          </ol>
        </nav>

        <header class="page-header">
          <div class="page-heading">
            <h1 class="page-title">Invite someone</h1>
          </div>
        </header>

        @if (access.state() !== 'granted') {
          @if (access.problem(); as failure) {
            <ow-problem-alert [problem]="failure">
              <button type="button" class="btn btn-secondary btn-sm" (click)="access.retry()">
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
            <ow-problem-alert [problem]="failure" [text]="retryText()" />
          }

          <form class="form-narrow" [formGroup]="form" (ngSubmit)="submit()" novalidate>
            <ow-field
              label="Email"
              type="email"
              autocomplete="off"
              [control]="form.controls.email"
              [messages]="emailMessages"
              [submitted]="submitted()"
              [serverError]="serverErrors()['email']"
            />
            <ow-role-radios
              [roles]="roles()"
              [value]="role()"
              (valueChange)="chooseRole($event)"
              [error]="serverErrors()['role']"
            />
            <p class="section-text">
              We email them a link that works for 7 days. They join when they accept it, signed in
              with an account for this address.
            </p>
            <div class="form-actions form-submit">
              <button
                type="submit"
                class="btn btn-primary"
                [disabled]="busy()"
                [attr.aria-busy]="busy()"
              >
                Send invitation
              </button>
              <a class="btn btn-secondary" [routerLink]="membersLink()">Cancel</a>
            </div>
          </form>
        }
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InvitePage {
  private readonly orgId = inject(ActivatedRoute).snapshot.paramMap.get('orgId') ?? '';
  private readonly api = inject(MemberApi);
  private readonly directory = inject(DirectoryService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected readonly access = injectOrgAccess(signal(this.orgId), 'MEMBER_MANAGE_BASIC');
  protected readonly membersLink = computed(() => ['/orgs', this.orgId, 'members']);
  protected readonly roles = computed(() => invitableRoles(this.directory.roleOf(this.orgId)));

  protected readonly form = new FormGroup({
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email, Validators.maxLength(254)],
    }),
  });
  protected readonly emailMessages = {
    required: 'Enter an email address.',
    email: 'Enter a valid email address.',
    maxlength: 'Use at most 254 characters.',
  };
  /** The least privilege by default: an invitation never gives more than was asked for. */
  protected readonly role = signal<Role | null>('VIEWER');

  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly problem = signal<Problem | null>(null);
  protected readonly serverErrors = signal<Readonly<Record<string, string>>>({});
  protected readonly retryText = computed(() => {
    const problem = this.problem();
    return problem ? retryMessage(problem) : undefined;
  });

  constructor() {
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.serverErrors.set({}));
  }

  protected chooseRole(role: Role | null): void {
    this.role.set(role);
    // The error of the server was about the role that was chosen: it does not follow the new one.
    if (this.serverErrors()['role'] !== undefined) {
      this.serverErrors.update((errors) => {
        const rest = { ...errors };
        delete rest['role'];
        return rest;
      });
    }
  }

  protected async submit(): Promise<void> {
    if (this.busy()) return;
    this.submitted.set(true);
    const role = this.role();
    if (this.form.invalid || role === null) {
      focusFirstInvalid(this.host, this.injector);
      return;
    }
    this.busy.set(true);
    this.problem.set(null);
    this.serverErrors.set({});
    try {
      await this.api.invite(this.orgId, this.form.controls.email.value.trim(), role);
    } catch (error) {
      this.fail(toProblem(error));
      this.busy.set(false);
      return;
    }
    this.toast.show('Invitation sent');
    await this.router.navigate(this.membersLink());
  }

  private fail(problem: Problem): void {
    const fields = fieldMessages(problem);
    if (problem.status === 409 && problem.code === 'conflict') {
      // Already a member, or already invited: the API says which, and it belongs to the address.
      this.serverErrors.set({
        email: problem.detail ?? 'This address is already a member or has an invitation.',
      });
    } else {
      this.problem.set(problem);
      this.serverErrors.set(fields);
    }
    focusFirstInvalid(this.host, this.injector);
  }
}

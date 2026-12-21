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
import { AccountApi } from '../../core/account/account-api';
import {
  FieldProblem,
  Problem,
  fieldMessage,
  fieldMessages,
  isStaleWrite,
  retryMessage,
  toProblem,
} from '../../core/problem/problem';
import { SessionService } from '../../core/session/session.service';
import { ToastService } from '../../core/toast/toast.service';
import { notBlank, passwordPolicy } from '../../core/validators';
import { Field } from '../../shared/ui/field';
import { focusFirstInvalid } from '../../shared/ui/focus-invalid';
import { ProblemAlert } from '../../shared/ui/problem-alert';

/** The text of the field for the one error the contract words in its own way. */
function passwordFieldMessage(error: FieldProblem): string {
  return error.field === 'currentPassword' && error.code === 'incorrect-password'
    ? "That isn't your current password."
    : fieldMessage(error);
}

/**
 * `/account`: the display name of the signed-in user and the password. The email is shown and cannot
 * change. Saving the name sends the `ETag` of `GET /me` in `If-Match`; the user menu of the shell
 * follows without a reload. A new password ends every session, this one included: the page forgets it
 * and goes to the sign-in page.
 */
@Component({
  selector: 'ow-account-page',
  imports: [ReactiveFormsModule, Field, ProblemAlert],
  template: `
    <div class="container page">
      <header class="page-header">
        <div class="page-heading">
          <h1 class="page-title">Account</h1>
        </div>
      </header>

      <section class="form-narrow" aria-labelledby="profile-heading">
        <h2 class="section-title" id="profile-heading">Profile</h2>
        @if (profileProblem(); as failure) {
          <ow-problem-alert [problem]="failure" [text]="retryText(failure)">
            @if (stale()) {
              <button type="button" class="btn btn-secondary btn-sm" (click)="reload()">
                Reload
              </button>
            }
          </ow-problem-alert>
        }
        @if (loaded() === null) {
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
          <p class="static-value">{{ email() }}</p>
          <p class="field-help email-help">Your email address can't be changed.</p>
          <form [formGroup]="profileForm" (ngSubmit)="saveProfile()" novalidate>
            <ow-field
              label="Display name"
              autocomplete="name"
              [control]="profileForm.controls.displayName"
              [messages]="nameMessages"
              [submitted]="profileSubmitted()"
              [serverError]="profileErrors()['displayName']"
            />
            <div class="form-actions">
              <button
                type="submit"
                class="btn btn-primary"
                [disabled]="profileBusy()"
                [attr.aria-busy]="profileBusy()"
              >
                Save changes
              </button>
            </div>
          </form>
        }
      </section>

      <section class="form-narrow account-section" aria-labelledby="password-heading">
        <h2 class="section-title" id="password-heading">Password</h2>
        <p class="section-text">Changing it signs you out everywhere, this browser included.</p>
        @if (passwordProblem(); as failure) {
          <ow-problem-alert [problem]="failure" [text]="retryText(failure)" />
        }
        <form [formGroup]="passwordForm" (ngSubmit)="changePassword()" novalidate>
          <ow-field
            label="Current password"
            type="password"
            autocomplete="current-password"
            [control]="passwordForm.controls.currentPassword"
            [messages]="currentMessages"
            [submitted]="passwordSubmitted()"
            [serverError]="passwordErrors()['currentPassword']"
          />
          <ow-field
            label="New password"
            type="password"
            autocomplete="new-password"
            hint="At least 12 characters."
            [control]="passwordForm.controls.newPassword"
            [messages]="newMessages"
            [submitted]="passwordSubmitted()"
            [serverError]="passwordErrors()['newPassword']"
          />
          <div class="form-actions">
            <button
              type="submit"
              class="btn btn-primary"
              [disabled]="passwordBusy()"
              [attr.aria-busy]="passwordBusy()"
            >
              Change password
            </button>
          </div>
        </form>
      </section>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountPage {
  private readonly api = inject(AccountApi);
  private readonly session = inject(SessionService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** The account as the API gave it, with the `ETag` for the `If-Match` of the next save. */
  protected readonly loaded = signal<{ displayName: string; etag: string | null } | null>(null);
  protected readonly loadProblem = signal<Problem | null>(null);
  protected readonly email = computed(() => this.session.user()?.email ?? '');

  protected readonly profileForm = new FormGroup({
    displayName: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, notBlank, Validators.maxLength(100)],
    }),
  });
  protected readonly nameMessages = {
    required: 'Enter your name.',
    maxlength: 'Use at most 100 characters.',
  };
  protected readonly profileSubmitted = signal(false);
  protected readonly profileBusy = signal(false);
  protected readonly profileProblem = signal<Problem | null>(null);
  protected readonly profileErrors = signal<Readonly<Record<string, string>>>({});
  protected readonly stale = computed(() => {
    const problem = this.profileProblem();
    return problem !== null && isStaleWrite(problem);
  });

  protected readonly passwordForm = new FormGroup({
    currentPassword: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    newPassword: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, passwordPolicy],
    }),
  });
  protected readonly currentMessages = { required: 'Enter your current password.' };
  protected readonly newMessages = {
    required: 'Choose a new password.',
    minlength: 'Use at least 12 characters.',
    maxbytes: 'Use at most 72 bytes: accented letters and emoji count for more than one.',
  };
  protected readonly passwordSubmitted = signal(false);
  protected readonly passwordBusy = signal(false);
  protected readonly passwordProblem = signal<Problem | null>(null);
  protected readonly passwordErrors = signal<Readonly<Record<string, string>>>({});

  constructor() {
    this.profileForm.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.profileErrors.set({}));
    this.passwordForm.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.passwordErrors.set({}));
    void this.load();
  }

  protected retryText(problem: Problem): string | undefined {
    return retryMessage(problem);
  }

  protected reload(): void {
    this.profileProblem.set(null);
    void this.load();
  }

  private async load(): Promise<void> {
    this.loadProblem.set(null);
    try {
      const { body, etag } = await this.api.getMe();
      this.start(body.displayName ?? '', etag);
    } catch (error) {
      this.loadProblem.set(toProblem(error));
    }
  }

  private start(displayName: string, etag: string | null): void {
    this.loaded.set({ displayName, etag });
    this.profileForm.controls.displayName.setValue(displayName, { emitEvent: false });
    this.profileForm.markAsUntouched();
    this.profileSubmitted.set(false);
    this.profileErrors.set({});
  }

  protected async saveProfile(): Promise<void> {
    if (this.profileBusy()) return;
    this.profileSubmitted.set(true);
    if (this.profileForm.invalid) {
      focusFirstInvalid(this.host, this.injector);
      return;
    }
    const displayName = this.profileForm.controls.displayName.value.trim();
    const current = this.loaded();
    if (!current || displayName === current.displayName) {
      return; // nothing changed: nothing to send
    }
    this.profileBusy.set(true);
    this.profileProblem.set(null);
    try {
      const saved = await this.api.updateProfile(displayName, current.etag);
      this.start(saved.body.displayName ?? displayName, saved.etag);
      const user = this.session.user();
      if (user) {
        this.session.setProfile({ ...user, displayName: saved.body.displayName ?? displayName });
      }
      this.toast.show('Profile saved');
    } catch (error) {
      const problem = toProblem(error);
      this.profileProblem.set(problem);
      this.profileErrors.set(fieldMessages(problem));
      focusFirstInvalid(this.host, this.injector);
    } finally {
      this.profileBusy.set(false);
    }
  }

  protected async changePassword(): Promise<void> {
    if (this.passwordBusy()) return;
    this.passwordSubmitted.set(true);
    if (this.passwordForm.invalid) {
      focusFirstInvalid(this.host, this.injector);
      return;
    }
    this.passwordBusy.set(true);
    this.passwordProblem.set(null);
    const { currentPassword, newPassword } = this.passwordForm.getRawValue();
    try {
      await this.api.changePassword(currentPassword, newPassword);
    } catch (error) {
      const problem = toProblem(error);
      this.passwordProblem.set(problem);
      const messages: Record<string, string> = {};
      for (const item of problem.errors) {
        messages[item.field] ??= passwordFieldMessage(item);
      }
      this.passwordErrors.set(messages);
      this.passwordBusy.set(false);
      focusFirstInvalid(this.host, this.injector);
      return;
    }
    // The API ended every session: this one is over too, with no call to log out.
    await this.session.endLocal('/login?reason=password-changed');
  }
}

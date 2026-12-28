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
import { RouterLink } from '@angular/router';
import { AccountApi } from '../../core/account/account-api';
import { Problem, fieldMessages, toProblem } from '../../core/problem/problem';
import { notBlank, passwordPolicy } from '../../core/validators';
import { Field } from '../../shared/ui/field';
import { FocusOnRender } from '../../shared/ui/focus-on-render';
import { focusFirstInvalid } from '../../shared/ui/focus-invalid';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { AccountLayout } from './account-layout';

@Component({
  selector: 'ow-register-page',
  imports: [ReactiveFormsModule, RouterLink, AccountLayout, Field, ProblemAlert, FocusOnRender],
  templateUrl: './register-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RegisterPage {
  private readonly api = inject(AccountApi);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected readonly form = new FormGroup({
    displayName: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, notBlank, Validators.maxLength(100)],
    }),
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email, Validators.maxLength(254)],
    }),
    password: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, passwordPolicy],
    }),
  });

  protected readonly nameMessages = {
    required: 'Enter your name.',
    maxlength: 'Use at most 100 characters.',
  };
  protected readonly emailMessages = {
    required: 'Enter your email.',
    email: 'Enter a valid email address.',
    maxlength: 'Use at most 254 characters.',
  };
  protected readonly passwordMessages = {
    required: 'Choose a password.',
    minlength: 'Use at least 12 characters.',
    maxbytes: 'Use at most 72 bytes: accented letters and emoji count for more than one.',
  };

  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly problem = signal<Problem | null>(null);
  protected readonly serverErrors = signal<Readonly<Record<string, string>>>({});
  /** The address the form was sent with: the confirmation never says whether it was new. */
  protected readonly sentTo = signal<string | null>(null);
  /** The API refused the sign-up because the registration is closed: not an error, a state of its own. */
  protected readonly closed = signal(false);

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
    const { displayName, email, password } = this.form.getRawValue();
    try {
      await this.api.register({ displayName: displayName.trim(), email: email.trim(), password });
      this.sentTo.set(email.trim());
    } catch (error) {
      const problem = toProblem(error);
      if (problem.status === 403 && problem.code === 'registration-closed') {
        // Nothing of the form is kept: the password must not stay in memory in a page that cannot use it.
        this.form.reset();
        this.closed.set(true);
        return;
      }
      this.problem.set(problem);
      this.serverErrors.set(fieldMessages(problem));
      focusFirstInvalid(this.host, this.injector);
    } finally {
      this.busy.set(false);
    }
  }
}

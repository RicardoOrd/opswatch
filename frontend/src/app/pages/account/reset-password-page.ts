import { DOCUMENT } from '@angular/common';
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
import { takeFragmentToken } from '../../core/session/fragment-token';
import { passwordPolicy } from '../../core/validators';
import { Field } from '../../shared/ui/field';
import { FocusOnRender } from '../../shared/ui/focus-on-render';
import { focusFirstInvalid } from '../../shared/ui/focus-invalid';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { AccountLayout } from './account-layout';

type State = 'form' | 'done' | 'invalid';

/**
 * `/reset-password#token=…`. Same rule as the verification page: the fragment leaves the address
 * as soon as the page reads it. The token stays in memory only until the form is sent, because the
 * user types the new password afterwards; it is never stored.
 */
@Component({
  selector: 'ow-reset-password-page',
  imports: [ReactiveFormsModule, RouterLink, AccountLayout, Field, ProblemAlert, FocusOnRender],
  templateUrl: './reset-password-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ResetPasswordPage {
  private readonly api = inject(AccountApi);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private token: string | null = takeFragmentToken(inject(DOCUMENT));

  protected readonly form = new FormGroup({
    newPassword: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, passwordPolicy],
    }),
  });
  protected readonly passwordMessages = {
    required: 'Choose a new password.',
    minlength: 'Use at least 12 characters.',
    maxbytes: 'Use at most 72 bytes: accented letters and emoji count for more than one.',
  };

  protected readonly state = signal<State>(this.token === null ? 'invalid' : 'form');
  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly problem = signal<Problem | null>(null);
  protected readonly serverErrors = signal<Readonly<Record<string, string>>>({});

  constructor() {
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.serverErrors.set({}));
  }

  protected async submit(): Promise<void> {
    this.submitted.set(true);
    const token = this.token;
    if (token === null) {
      return;
    }
    if (this.form.invalid) {
      focusFirstInvalid(this.host, this.injector);
      return;
    }
    this.busy.set(true);
    this.problem.set(null);
    try {
      await this.api.confirmPasswordReset(token, this.form.getRawValue().newPassword);
      this.token = null;
      this.state.set('done');
    } catch (error) {
      const problem = toProblem(error);
      if (problem.code === 'invalid-token') {
        this.token = null;
        this.state.set('invalid');
      } else {
        this.problem.set(problem);
        this.serverErrors.set(fieldMessages(problem));
        focusFirstInvalid(this.host, this.injector);
      }
    } finally {
      this.busy.set(false);
    }
  }
}

import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  inject,
  signal,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AccountApi } from '../../core/account/account-api';
import { Problem, toProblem } from '../../core/problem/problem';
import { Field } from '../../shared/ui/field';
import { FocusOnRender } from '../../shared/ui/focus-on-render';
import { focusFirstInvalid } from '../../shared/ui/focus-invalid';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { AccountLayout } from './account-layout';

@Component({
  selector: 'ow-forgot-password-page',
  imports: [ReactiveFormsModule, RouterLink, AccountLayout, Field, ProblemAlert, FocusOnRender],
  templateUrl: './forgot-password-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ForgotPasswordPage {
  private readonly api = inject(AccountApi);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected readonly form = new FormGroup({
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
  });
  protected readonly emailMessages = {
    required: 'Enter your email.',
    email: 'Enter a valid email address.',
  };

  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly problem = signal<Problem | null>(null);
  protected readonly sentTo = signal<string | null>(null);

  protected async submit(): Promise<void> {
    this.submitted.set(true);
    if (this.form.invalid) {
      focusFirstInvalid(this.host, this.injector);
      return;
    }
    this.busy.set(true);
    this.problem.set(null);
    const email = this.form.getRawValue().email.trim();
    try {
      await this.api.requestPasswordReset(email);
      this.sentTo.set(email);
    } catch (error) {
      this.problem.set(toProblem(error));
    } finally {
      this.busy.set(false);
    }
  }
}

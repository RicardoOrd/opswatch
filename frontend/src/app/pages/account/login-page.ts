import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  inject,
  signal,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccountApi } from '../../core/account/account-api';
import { Problem, toProblem } from '../../core/problem/problem';
import { safeReturnUrl } from '../../core/session/safe-return-url';
import { SessionService } from '../../core/session/session.service';
import { Field } from '../../shared/ui/field';
import { focusFirstInvalid } from '../../shared/ui/focus-invalid';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { AccountLayout } from './account-layout';

@Component({
  selector: 'ow-login-page',
  imports: [ReactiveFormsModule, RouterLink, AccountLayout, Field, ProblemAlert],
  templateUrl: './login-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginPage {
  private readonly session = inject(SessionService);
  private readonly accountApi = inject(AccountApi);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  private readonly returnUrl = this.query.get('returnUrl');
  /** Coming from the change of password: it ended every session, and the page says so. */
  protected readonly passwordChanged = this.query.get('reason') === 'password-changed';

  protected readonly form = new FormGroup({
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
    password: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  protected readonly emailMessages = {
    required: 'Enter your email.',
    email: 'Enter a valid email address.',
  };
  protected readonly passwordMessages = { required: 'Enter your password.' };

  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly problem = signal<Problem | null>(null);
  protected readonly resend = signal<'idle' | 'sending' | 'sent'>('idle');

  protected async submit(): Promise<void> {
    this.submitted.set(true);
    if (this.form.invalid) {
      focusFirstInvalid(this.host, this.injector);
      return;
    }
    this.busy.set(true);
    this.problem.set(null);
    this.resend.set('idle');
    try {
      const { email, password } = this.form.getRawValue();
      await this.session.login(email.trim(), password);
      await this.router.navigateByUrl(safeReturnUrl(this.returnUrl));
    } catch (error) {
      this.problem.set(toProblem(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected async resendVerification(): Promise<void> {
    this.resend.set('sending');
    try {
      await this.accountApi.resendVerification(this.form.getRawValue().email.trim());
      this.problem.set(null);
      this.resend.set('sent');
    } catch (error) {
      this.problem.set(toProblem(error));
      this.resend.set('idle');
    }
  }
}

import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AccountApi } from '../../core/account/account-api';
import { Problem, toProblem } from '../../core/problem/problem';
import { takeFragmentToken } from '../../core/session/fragment-token';
import { FocusOnRender } from '../../shared/ui/focus-on-render';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { AccountLayout } from './account-layout';

type State = 'verifying' | 'verified' | 'invalid' | 'failed';

/**
 * `/verify-email#token=…` (the link of the verification email). The token is read from the
 * fragment, the fragment is removed from the address, and only then is the API called. The page
 * never keeps the token.
 */
@Component({
  selector: 'ow-verify-email-page',
  imports: [RouterLink, AccountLayout, ProblemAlert, FocusOnRender],
  templateUrl: './verify-email-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VerifyEmailPage {
  private readonly api = inject(AccountApi);

  protected readonly state = signal<State>('verifying');
  protected readonly problem = signal<Problem | null>(null);

  constructor() {
    const token = takeFragmentToken(inject(DOCUMENT));
    if (token === null) {
      this.state.set('invalid');
    } else {
      void this.verify(token);
    }
  }

  private async verify(token: string): Promise<void> {
    try {
      await this.api.verifyEmail(token);
      this.state.set('verified');
    } catch (error) {
      const problem = toProblem(error);
      if (problem.code === 'invalid-token' || problem.code === 'validation-error') {
        this.state.set('invalid');
      } else {
        this.problem.set(problem);
        this.state.set('failed');
      }
    }
  }
}

import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RecipientsApi } from '../../core/notification/recipients-api';
import { Problem, toProblem } from '../../core/problem/problem';
import { takeFragmentToken } from '../../core/session/fragment-token';
import { FocusOnRender } from '../../shared/ui/focus-on-render';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { AccountLayout } from '../account/account-layout';

type State = 'confirming' | 'confirmed' | 'invalid' | 'limited' | 'failed';

/**
 * `/notification-recipients/confirm#token=…` (the link of the confirmation email of a channel). The
 * token is read from the fragment, the fragment is removed from the address, and only then is the
 * API called; the page never keeps the token. Open to everyone, with or without a session.
 */
@Component({
  selector: 'ow-confirm-recipient-page',
  imports: [AccountLayout, ProblemAlert, FocusOnRender],
  template: `
    <ow-account-layout>
      @switch (state()) {
        @case ('confirming') {
          <h1 class="form-title">Confirming your email address</h1>
          <p class="form-lede" role="status">One moment.</p>
        }
        @case ('confirmed') {
          <h1 class="form-title" owFocusOnRender>Email address confirmed</h1>
          <p class="form-lede">
            You will receive the notices of the notification channels of that organization. Every
            email has a link to unsubscribe.
          </p>
        }
        @case ('invalid') {
          <h1 class="form-title" owFocusOnRender>This link doesn't work</h1>
          <p class="form-lede">
            It may have expired, been used already, or been replaced by a more recent email. Ask
            whoever added your address to send you another one.
          </p>
        }
        @case ('limited') {
          <h1 class="form-title" owFocusOnRender>Too many attempts</h1>
          <p class="form-lede">Try again in a minute.</p>
        }
        @case ('failed') {
          <h1 class="form-title" owFocusOnRender>We could not confirm your address</h1>
          @if (problem(); as current) {
            <ow-problem-alert [problem]="current" />
          }
          <p class="form-lede">Open the link in your email again to retry.</p>
        }
      }
    </ow-account-layout>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConfirmRecipientPage {
  private readonly api = inject(RecipientsApi);

  protected readonly state = signal<State>('confirming');
  protected readonly problem = signal<Problem | null>(null);

  constructor() {
    const token = takeFragmentToken(inject(DOCUMENT));
    if (token === null) {
      this.state.set('invalid');
    } else {
      void this.confirm(token);
    }
  }

  private async confirm(token: string): Promise<void> {
    try {
      await this.api.confirm(token);
      this.state.set('confirmed');
    } catch (error) {
      const problem = toProblem(error);
      if (problem.code === 'invalid-token' || problem.code === 'validation-error') {
        this.state.set('invalid');
      } else if (problem.status === 429) {
        this.state.set('limited');
      } else {
        this.problem.set(problem);
        this.state.set('failed');
      }
    }
  }
}

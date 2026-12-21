import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RecipientsApi } from '../../core/notification/recipients-api';
import { Problem, toProblem } from '../../core/problem/problem';
import { takeFragmentToken } from '../../core/session/fragment-token';
import { FocusOnRender } from '../../shared/ui/focus-on-render';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { AccountLayout } from '../account/account-layout';

type State = 'ready' | 'unsubscribed' | 'resubscribed' | 'invalid';

/**
 * `/notification-recipients/unsubscribe#token=…` (the link at the foot of every notice). Unlike the
 * confirmation, it sends nothing on load: a link scanner that runs JavaScript must not unsubscribe
 * anybody. The token is read from the fragment, the fragment is removed, and the token waits in
 * memory for the click. The same token undoes the unsubscription.
 */
@Component({
  selector: 'ow-unsubscribe-page',
  imports: [AccountLayout, ProblemAlert, FocusOnRender],
  template: `
    <ow-account-layout>
      @switch (state()) {
        @case ('ready') {
          <h1 class="form-title" owFocusOnRender>Unsubscribe from notices</h1>
          <p class="form-lede">
            You will stop receiving the notices of the notification channels of that organization,
            including this address in any other channel of it. You can undo it right after.
          </p>
          @if (problem(); as current) {
            <ow-problem-alert [problem]="current" [text]="limitedText()" />
          }
          <button
            type="button"
            class="btn btn-primary"
            [disabled]="busy()"
            [attr.aria-busy]="busy()"
            (click)="unsubscribe()"
          >
            Unsubscribe
          </button>
        }
        @case ('unsubscribed') {
          <h1 class="form-title" owFocusOnRender>You're unsubscribed</h1>
          <p class="form-lede">
            That organization will not send you anything else. If you did it by mistake, you can
            subscribe again.
          </p>
          @if (problem(); as current) {
            <ow-problem-alert [problem]="current" [text]="limitedText()" />
          }
          <button
            type="button"
            class="btn btn-secondary"
            [disabled]="busy()"
            [attr.aria-busy]="busy()"
            (click)="resubscribe()"
          >
            Resubscribe
          </button>
        }
        @case ('resubscribed') {
          <h1 class="form-title" owFocusOnRender>You're subscribed again</h1>
          <p class="form-lede">
            You will receive the notices of that organization again. Every email has a link to
            unsubscribe.
          </p>
        }
        @case ('invalid') {
          <h1 class="form-title" owFocusOnRender>This link doesn't work</h1>
          <p class="form-lede">
            It may be incomplete or no longer valid. Use the link at the foot of a recent email.
          </p>
        }
      }
    </ow-account-layout>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UnsubscribePage {
  private readonly api = inject(RecipientsApi);
  /** In memory only, from the fragment to the click; it is never written to a signal or the address. */
  private readonly token: string | null;

  protected readonly state = signal<State>('ready');
  protected readonly busy = signal(false);
  protected readonly problem = signal<Problem | null>(null);

  constructor() {
    this.token = takeFragmentToken(inject(DOCUMENT));
    if (this.token === null) {
      this.state.set('invalid');
    }
  }

  protected limitedText(): string | undefined {
    return this.problem()?.status === 429 ? 'Too many attempts. Try again in a minute.' : undefined;
  }

  protected async unsubscribe(): Promise<void> {
    await this.send(() => this.api.unsubscribe(this.token ?? ''), 'unsubscribed');
  }

  protected async resubscribe(): Promise<void> {
    await this.send(() => this.api.resubscribe(this.token ?? ''), 'resubscribed');
  }

  private async send(request: () => Promise<void>, next: State): Promise<void> {
    if (this.token === null || this.busy()) return;
    this.busy.set(true);
    this.problem.set(null);
    try {
      await request();
      this.state.set(next);
    } catch (error) {
      const problem = toProblem(error);
      if (problem.code === 'invalid-token' || problem.code === 'validation-error') {
        this.state.set('invalid');
      } else {
        this.problem.set(problem);
      }
    } finally {
      this.busy.set(false);
    }
  }
}

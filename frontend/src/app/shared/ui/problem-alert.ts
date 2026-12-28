import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { Problem, problemMessage, showsReference } from '../../core/problem/problem';
import { ErrorGlyph } from './error-glyph';
import { Icon } from '../icons/icon';

/**
 * The error notice of a form or page: the message for the `code` of a Problem Details body and,
 * for unexpected failures, the code and the request ID with a button to copy it (for support).
 * Anything projected goes under the message (a retry or resend button).
 */
@Component({
  selector: 'ow-problem-alert',
  imports: [ErrorGlyph, Icon],
  template: `
    <div class="notice notice-error" role="alert">
      <ow-error-glyph class="glyph" />
      <div class="notice-body">
        <p class="notice-title">{{ message() }}</p>
        @if (reference(); as ref) {
          <dl class="reference">
            <dt>Code</dt>
            <dd class="mono">{{ ref.code }}</dd>
            <dt>Request ID</dt>
            <dd class="request">
              <span class="mono">{{ ref.requestId }}</span>
              <button
                type="button"
                class="btn btn-secondary btn-sm"
                aria-label="Copy request ID"
                (click)="copy(ref.requestId)"
              >
                <ow-icon [name]="copied() ? 'check' : 'copy'" />
                <span>{{ copied() ? 'Copied' : 'Copy' }}</span>
              </button>
            </dd>
          </dl>
          <p class="notice-text">Quote the request ID if you contact support.</p>
        }
        <ng-content />
      </div>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .glyph {
      margin-top: 5px;
    }
    .reference {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: var(--s2) var(--s4);
      align-items: center;
      margin: 0 0 var(--s3);
      font-size: 14px;
    }
    .reference dt {
      font-weight: 600;
    }
    .reference dd {
      margin: 0;
      min-width: 0;
    }
    .request {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--s3);
    }
    .request .mono {
      overflow-wrap: anywhere;
      font-size: 13px;
    }
    .btn-secondary {
      color: var(--on-down);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProblemAlert {
  readonly problem = input.required<Problem>();
  /** Replaces the message of the `code` when a page knows better (for example a `401` on login). */
  readonly text = input<string>();
  /** For a problem nobody needs support for (a refused action that explains itself): no code or request ID. */
  readonly quiet = input(false);

  protected readonly copied = signal(false);
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected readonly message = computed(() => this.text() ?? problemMessage(this.problem()));
  protected readonly reference = computed(() => {
    const problem = this.problem();
    return !this.quiet() && showsReference(problem) && problem.requestId
      ? { code: problem.code, requestId: problem.requestId }
      : null;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  protected async copy(requestId: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(requestId);
    } catch {
      return;
    }
    this.copied.set(true);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.copied.set(false), 2000);
  }
}

import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ToastService } from '../../core/toast/toast.service';
import { Icon } from '../icons/icon';
import { StatusGlyph } from './status';

/**
 * Where the toasts appear: one live region (`role="status"`) that exists from the start, so a
 * screen reader announces what is added to it. It sits in the shell.
 */
@Component({
  selector: 'ow-toast-host',
  imports: [Icon, StatusGlyph],
  template: `
    <div class="region" role="status" aria-live="polite">
      @for (toast of toasts.toasts(); track toast.id) {
        <div class="toast">
          <ow-status-glyph class="glyph" kind="resolved" />
          <p class="text">{{ toast.message }}</p>
          <button
            type="button"
            class="close"
            aria-label="Dismiss notification"
            (click)="toasts.dismiss(toast.id)"
          >
            <ow-icon name="x" />
          </button>
        </div>
      }
    </div>
  `,
  styles: `
    .region {
      position: fixed;
      right: var(--pad-x);
      bottom: var(--s5);
      left: var(--pad-x);
      z-index: 40;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--s2);
      pointer-events: none;
    }
    .toast {
      display: flex;
      align-items: center;
      gap: var(--s3);
      max-width: min(420px, 100%);
      padding: var(--s3) var(--s2) var(--s3) var(--s4);
      border-radius: var(--r-md);
      background: var(--surface);
      color: var(--ink);
      box-shadow:
        0 8px 24px var(--sh),
        0 0 0 1px var(--sh-line);
      font-size: 14px;
      pointer-events: auto;
      animation: toast-in var(--dur-base) var(--ease-out);
    }
    .glyph {
      color: var(--up);
    }
    .text {
      min-width: 0;
      margin: 0;
      overflow-wrap: anywhere;
    }
    .close {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 32px;
      height: 32px;
      flex: none;
      padding: 0;
      border: 0;
      border-radius: var(--r-sm);
      background: none;
      color: var(--ink-2);
      font-size: 16px;
      cursor: pointer;
    }
    .close:hover {
      color: var(--ink);
      background: var(--paper-2);
    }
    @keyframes toast-in {
      from {
        opacity: 0;
        transform: translateY(8px);
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ToastHost {
  protected readonly toasts = inject(ToastService);
}

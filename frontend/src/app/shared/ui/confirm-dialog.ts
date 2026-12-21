import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl } from '@angular/forms';
import { Problem } from '../../core/problem/problem';
import { Field } from './field';
import { ProblemAlert } from './problem-alert';

let nextId = 0;

/**
 * The confirmation of a destructive action, in the native `<dialog>` opened with `showModal()`: the
 * page behind is inert, Esc cancels and the focus goes back to the button that opened it. The
 * parent shows it with `@if` and removes it on `confirmed` or `dismissed`. With `requireText` the
 * user must type that text (the name of the organization) before the button works.
 *
 * Projected content goes between the title and the buttons; a button for the alert of the problem
 * (a «Reload» after a `412`) is projected with the attribute `dialogProblem`.
 */
@Component({
  selector: 'ow-confirm-dialog',
  imports: [Field, ProblemAlert],
  template: `
    <dialog
      #dialog
      class="dialog"
      [attr.aria-labelledby]="titleId"
      (cancel)="onCancel($event)"
      (close)="onClose()"
    >
      <div class="panel">
        <h2 class="title" [id]="titleId">{{ title() }}</h2>
        <div class="body"><ng-content /></div>
        @if (requireText() !== undefined) {
          <ow-field [label]="requireLabel()" [control]="typed" />
        }
        @if (problem(); as current) {
          <ow-problem-alert [problem]="current" [text]="problemText()">
            <ng-content select="[dialogProblem]" />
          </ow-problem-alert>
        }
        <div class="actions">
          <button type="button" class="btn btn-secondary" [disabled]="busy()" (click)="dismiss()">
            Cancel
          </button>
          <button
            type="button"
            class="btn"
            [class.btn-danger]="tone() === 'danger'"
            [class.btn-primary]="tone() === 'primary'"
            [disabled]="!ready() || confirmDisabled() || busy()"
            [attr.aria-busy]="busy()"
            (click)="confirm()"
          >
            {{ confirmLabel() }}
          </button>
        </div>
      </div>
    </dialog>
  `,
  styles: `
    .dialog {
      width: min(480px, calc(100vw - 2 * var(--s4)));
      padding: 0;
      border: 0;
      border-radius: var(--r-md);
      background: var(--surface);
      color: var(--ink);
      box-shadow:
        0 8px 24px var(--sh),
        0 0 0 1px var(--sh-line);
    }
    .dialog[open] {
      animation: dialog-in var(--dur-base) var(--ease-out);
    }
    .dialog::backdrop {
      background: var(--scrim);
    }
    .panel {
      padding: var(--s6) var(--s5) var(--s5);
    }
    .title {
      margin: 0 0 var(--s3);
      font-size: 22px;
      line-height: 1.2;
      font-weight: 700;
    }
    .body {
      margin: 0 0 var(--s5);
      color: var(--ink-2);
      overflow-wrap: anywhere;
    }
    .body:empty {
      display: none;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: var(--s3);
    }
    @keyframes dialog-in {
      from {
        opacity: 0;
        transform: translateY(4px);
      }
    }
    @media (max-width: 760px) {
      .actions .btn {
        min-height: 44px;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConfirmDialog implements OnDestroy {
  readonly title = input.required<string>();
  readonly confirmLabel = input.required<string>();
  /** The text the user must type to enable the button; leave it out for a plain confirmation. */
  readonly requireText = input<string>();
  readonly requireLabel = input('Type to confirm');
  readonly busy = input(false);
  readonly problem = input<Problem | null>(null);
  /** Replaces the message of the problem (for a `429`, the sentence with the wait). */
  readonly problemText = input<string>();
  /** `danger` (the default) for what cannot be undone; `primary` for a choice, like a new role. */
  readonly tone = input<'danger' | 'primary'>('danger');
  /** The parent holds the button back until the projected choice is made. */
  readonly confirmDisabled = input(false);

  readonly confirmed = output<void>();
  readonly dismissed = output<void>();

  protected readonly titleId = `ow-dialog-${nextId++}`;
  protected readonly typed = new FormControl('', { nonNullable: true });
  private readonly typedValue = toSignal(this.typed.valueChanges, { initialValue: '' });
  protected readonly ready = computed(() => {
    const required = this.requireText();
    return required === undefined || this.typedValue() === required;
  });

  private readonly document = inject(DOCUMENT);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private opener: HTMLElement | null = null;
  private finished = false;

  constructor() {
    afterNextRender(() => {
      const element = this.dialog().nativeElement;
      this.opener = this.document.activeElement as HTMLElement | null;
      // A click on the dark area (the target is the dialog itself, not its panel) cancels.
      element.addEventListener('click', (event) => {
        if (event.target === element) this.dismiss();
      });
      if (typeof element.showModal === 'function') {
        element.showModal();
      } else {
        element.setAttribute('open', '');
      }
    });
  }

  ngOnDestroy(): void {
    const element = this.dialog().nativeElement;
    this.finished = true;
    if (element.open && typeof element.close === 'function') {
      element.close();
    }
    if (this.opener?.isConnected) {
      this.opener.focus();
    }
  }

  protected confirm(): void {
    if (this.ready() && !this.confirmDisabled() && !this.busy()) {
      this.confirmed.emit();
    }
  }

  protected dismiss(): void {
    if (!this.busy()) {
      this.dismissed.emit();
    }
  }

  /** Esc: while a request is on its way the dialog stays. */
  protected onCancel(event: Event): void {
    if (this.busy()) {
      event.preventDefault();
    }
  }

  /** The native dialog closed itself (Esc): the parent takes it out. */
  protected onClose(): void {
    if (!this.finished) {
      this.finished = true;
      this.dismissed.emit();
    }
  }

}

import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/**
 * The shape of each state (docs/design/README.md, «Glifos de estado»). Monitor states and incident
 * states share the component: the incident ones come with the incident screens.
 */
export type StateKind =
  | 'up'
  | 'degraded'
  | 'down'
  | 'paused'
  | 'pending'
  | 'open'
  | 'acknowledged'
  | 'resolved';

const KINDS: readonly string[] = [
  'up',
  'degraded',
  'down',
  'paused',
  'pending',
  'open',
  'acknowledged',
  'resolved',
];

/** `UP` becomes `up`; anything that is not a known state becomes `pending` (a neutral shape). */
export function kindOf(state: string | null | undefined): StateKind {
  const lower = (state ?? '').toLowerCase();
  return (KINDS.includes(lower) ? lower : 'pending') as StateKind;
}

/** `DEGRADED` becomes `Degraded`: the word that always goes with the shape. */
export function labelOf(state: string | null | undefined): string {
  const lower = (state ?? '').toLowerCase();
  return lower.length === 0 ? '' : lower.charAt(0).toUpperCase() + lower.slice(1);
}

/** Only the shape, 12 px (14 px in the large badge). It is decoration: the word says the state. */
@Component({
  selector: 'ow-status-glyph',
  template: `
    <svg class="sg" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
      @switch (kind()) {
        @case ('up') {
          <circle cx="6" cy="6" r="4.6" fill="currentColor" />
        }
        @case ('degraded') {
          <path d="M6 1 11.4 10.6H.6z" fill="currentColor" />
        }
        @case ('down') {
          <rect class="pulse" x="1.6" y="1.6" width="8.8" height="8.8" rx="1" fill="currentColor" />
          <rect x="1.6" y="1.6" width="8.8" height="8.8" rx="1" fill="currentColor" />
        }
        @case ('paused') {
          <rect x="2" y="1.6" width="2.8" height="8.8" fill="currentColor" />
          <rect x="7.2" y="1.6" width="2.8" height="8.8" fill="currentColor" />
        }
        @case ('pending') {
          <circle
            cx="6"
            cy="6"
            r="4.1"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-dasharray="2.3 1.7"
          />
        }
        @case ('open') {
          <rect x="1.6" y="1.6" width="8.8" height="8.8" rx="1" fill="currentColor" />
        }
        @case ('acknowledged') {
          <circle cx="6" cy="6" r="4.2" fill="none" stroke="currentColor" stroke-width="1.6" />
          <path d="M6 1.8a4.2 4.2 0 0 0 0 8.4z" fill="currentColor" />
        }
        @case ('resolved') {
          <path
            d="M1.8 6.4 4.8 9.3 10.4 2.9"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="square"
          />
        }
      }
    </svg>
  `,
  styles: `
    :host {
      display: inline-flex;
      flex: none;
    }
    .sg {
      width: 12px;
      height: 12px;
      overflow: visible;
    }
    :host-context(.large) .sg {
      width: 14px;
      height: 14px;
    }
    .pulse {
      transform-box: fill-box;
      transform-origin: center;
      animation: pulse 2.4s var(--ease-out) infinite;
    }
    @keyframes pulse {
      0% {
        transform: scale(1);
        opacity: 0.45;
      }
      70%,
      100% {
        transform: scale(2);
        opacity: 0;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .pulse {
        display: none;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatusGlyph {
  readonly kind = input.required<StateKind>();
}

/**
 * A state as its shape and its word, in the color of the state. `text` is plain (tables, tiles);
 * `badge` puts the word on the tone of the state; `large` is the badge of a detail header.
 */
@Component({
  selector: 'ow-status',
  imports: [StatusGlyph],
  template: `
    <ow-status-glyph [kind]="kind()" />
    <span>{{ label() }}</span>
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: var(--s2);
      font-weight: 600;
      white-space: nowrap;
    }
    :host(.badge),
    :host(.large) {
      padding: var(--s1) var(--s3);
      border-radius: var(--r-sm);
      font-size: 13px;
    }
    :host(.large) {
      font-size: 15px;
    }
    :host(.st-up) {
      color: var(--up);
    }
    :host(.st-degraded),
    :host(.st-acknowledged) {
      color: var(--deg);
    }
    :host(.st-down),
    :host(.st-open) {
      color: var(--down);
    }
    :host(.st-paused) {
      color: var(--paused);
    }
    :host(.st-pending) {
      color: var(--pending);
    }
    :host(.st-resolved) {
      color: var(--up);
    }
    :host(.badge.st-up),
    :host(.large.st-up),
    :host(.badge.st-resolved),
    :host(.large.st-resolved) {
      background: var(--up-bg);
    }
    :host(.badge.st-degraded),
    :host(.large.st-degraded),
    :host(.badge.st-acknowledged),
    :host(.large.st-acknowledged) {
      background: var(--deg-bg);
    }
    :host(.badge.st-down),
    :host(.large.st-down),
    :host(.badge.st-open),
    :host(.large.st-open) {
      background: var(--down-bg);
    }
    :host(.badge.st-paused),
    :host(.large.st-paused) {
      background: var(--paused-bg);
    }
    :host(.badge.st-pending),
    :host(.large.st-pending) {
      background: var(--pending-bg);
    }
  `,
  host: { '[class]': 'hostClass()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Status {
  /** `UP`, `DEGRADED`, `DOWN`, `PAUSED`, `PENDING` (or an incident state). */
  readonly state = input.required<string | null | undefined>();
  readonly variant = input<'text' | 'badge' | 'large'>('text');

  protected readonly kind = computed(() => kindOf(this.state()));
  protected readonly label = computed(() => labelOf(this.state()));
  protected readonly hostClass = computed(() => `st-${this.kind()} ${this.variant()}`);
}

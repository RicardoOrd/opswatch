import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../../shared/icons/icon';
import { StatusGlyph } from '../../shared/ui/status';

/**
 * What a page of the channels shows to someone who may not use it: a `VIEWER` opening any of the
 * four routes, or a member opening the form of a channel. The page does not call the channels API.
 */
@Component({
  selector: 'ow-channels-denied',
  imports: [RouterLink],
  template: `
    <div class="container page">
      <section class="empty">
        <h1 class="empty-title">{{ title() }}</h1>
        <p class="empty-text">{{ text() }}</p>
        <a class="btn btn-secondary" [routerLink]="backLink()">{{ backLabel() }}</a>
      </section>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelsDenied {
  readonly title = input("You don't have access to notification channels.");
  readonly text = input('Only an owner, an admin or a member of the organization can see them.');
  readonly backLink = input<readonly string[]>(['/']);
  readonly backLabel = input('Go to the start page');
}

/** `Enabled` or `Disabled`, with the shape of the state: a filled circle, or the two bars. */
@Component({
  selector: 'ow-channel-state',
  imports: [StatusGlyph],
  template: `
    <ow-status-glyph [kind]="enabled() ? 'up' : 'paused'" />
    <span>{{ enabled() ? 'Enabled' : 'Disabled' }}</span>
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: var(--s2);
      font-weight: 600;
      white-space: nowrap;
    }
    :host(.on) {
      color: var(--up);
    }
    :host(.off) {
      color: var(--paused);
    }
    :host(.badge) {
      padding: var(--s1) var(--s3);
      border-radius: var(--r-sm);
      font-size: 15px;
    }
    :host(.badge.on) {
      background: var(--up-bg);
    }
    :host(.badge.off) {
      background: var(--paused-bg);
    }
  `,
  host: {
    '[class.on]': 'enabled()',
    '[class.off]': '!enabled()',
    '[class.badge]': 'badge()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChannelState {
  readonly enabled = input.required<boolean>();
  readonly badge = input(false);
}

/**
 * The signing secret of a webhook, shown once: read-only field, copy button and the warning that it
 * will not come back. The value lives only in the component that holds it: it never goes to the
 * router state, the address or the browser storage.
 */
@Component({
  selector: 'ow-secret-panel',
  imports: [Icon],
  template: `
    <div class="secret-panel">
      <div class="field">
        <label class="field-label" for="signing-secret">Signing secret</label>
        <input
          id="signing-secret"
          class="input mono"
          type="text"
          readonly
          autocomplete="off"
          spellcheck="false"
          [value]="secret()"
          (focus)="select($event)"
        />
      </div>
      <div class="secret-actions">
        <button type="button" class="btn btn-secondary" (click)="copy()">
          <ow-icon name="copy" />
          <span>Copy secret</span>
        </button>
        <span class="field-help" aria-live="polite">{{ feedback() }}</span>
      </div>
      <p class="section-text">It won't be shown again.</p>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SecretPanel {
  readonly secret = input.required<string>();
  protected readonly feedback = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  protected select(event: Event): void {
    (event.target as HTMLInputElement).select();
  }

  protected async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.secret());
      this.feedback.set('Copied');
    } catch {
      this.feedback.set('Could not copy. Select the text and copy it.');
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.feedback.set(''), 4000);
  }
}

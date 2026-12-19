import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ICON_PATHS, IconName } from './icon-paths';

/**
 * Phosphor icon (regular weight). Decorative: always `aria-hidden`; the text next to it
 * (or the `aria-label` of the button that holds it) carries the meaning.
 * Size follows the font size of the parent; colour follows `currentColor`.
 */
@Component({
  selector: 'ow-icon',
  template: `
    <svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" focusable="false">
      @for (d of paths(); track $index) {
        <path [attr.d]="d" />
      }
    </svg>
  `,
  styles: `
    :host {
      display: inline-flex;
      flex: none;
      width: 1em;
      height: 1em;
    }
    svg {
      width: 100%;
      height: 100%;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Icon {
  readonly name = input.required<IconName>();

  protected readonly paths = computed<readonly string[]>(() => ICON_PATHS[this.name()]);
}

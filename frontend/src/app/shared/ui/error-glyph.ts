import { ChangeDetectionStrategy, Component } from '@angular/core';

/** The shape of «Down» (rounded square, no pulse): the mark of every error. Always next to text. */
@Component({
  selector: 'ow-error-glyph',
  template: `
    <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">
      <rect x="1.6" y="1.6" width="8.8" height="8.8" rx="1" fill="currentColor" />
    </svg>
  `,
  styles: `
    :host {
      display: inline-flex;
      flex: none;
      width: 12px;
      height: 12px;
    }
    svg {
      width: 100%;
      height: 100%;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ErrorGlyph {}

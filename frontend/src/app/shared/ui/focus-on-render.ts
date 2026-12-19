import { Directive, ElementRef, afterNextRender, inject } from '@angular/core';

/**
 * Moves the focus to a heading when it appears (a form that turns into «Check your email»), so a
 * screen reader reads the new state. The heading is not part of the tab order.
 */
@Directive({
  selector: '[owFocusOnRender]',
  host: { tabindex: '-1' },
})
export class FocusOnRender {
  constructor() {
    const element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterNextRender(() => element.focus({ preventScroll: true }));
  }
}

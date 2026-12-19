import { Injector, afterNextRender } from '@angular/core';

/** After the next render, focuses the first field marked invalid (the error is then announced). */
export function focusFirstInvalid(host: HTMLElement, injector: Injector): void {
  afterNextRender(() => host.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), {
    injector,
  });
}

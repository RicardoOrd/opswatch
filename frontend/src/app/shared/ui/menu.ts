import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { Icon } from '../icons/icon';

let nextId = 0;

const ITEMS = '[role="menuitem"], [role="menuitemradio"]';

/**
 * A menu button. The trigger label goes in `[menuTrigger]`, an optional heading in `[menuHeader]`
 * and the items (`<button role="menuitem">` or `menuitemradio`, class `menu-item`) in the rest.
 * Keyboard: Enter, Space or Arrow keys open it with the focus on the first (or the checked) item;
 * Arrow keys, Home and End move; Esc closes it and gives the focus back to the button; Tab leaves.
 * Choosing an item closes it and gives the focus back to the button.
 */
@Component({
  selector: 'ow-menu',
  imports: [Icon],
  template: `
    <button
      #trigger
      type="button"
      class="trigger"
      aria-haspopup="menu"
      [attr.aria-expanded]="open()"
      [attr.aria-controls]="open() ? panelId : null"
      [attr.aria-label]="ariaLabel() || null"
      (click)="toggle()"
      (keydown)="onTriggerKey($event)"
    >
      <ng-content select="[menuTrigger]" />
      <ow-icon class="caret" name="caret-down" />
    </button>
    @if (open()) {
      <div #panel class="panel" [class.end]="placement() === 'end'" [id]="panelId">
        <ng-content select="[menuHeader]" />
        <div role="menu" class="items" [attr.aria-label]="menuLabel() || null">
          <ng-content />
        </div>
      </div>
    }
  `,
  styles: `
    :host {
      position: relative;
      display: inline-block;
      min-width: 0;
    }
    .trigger {
      display: inline-flex;
      align-items: center;
      gap: var(--s2);
      max-width: 100%;
      min-height: 44px;
      padding: 0 var(--s2);
      border: 0;
      border-radius: var(--r-sm);
      background: none;
      color: var(--ink);
      font: inherit;
      font-size: 15px;
      cursor: pointer;
    }
    .trigger:hover,
    .trigger[aria-expanded='true'] {
      background: var(--paper-3);
    }
    .caret {
      color: var(--ink-2);
      font-size: 14px;
    }
    .panel {
      position: absolute;
      top: calc(100% + var(--s1));
      left: 0;
      z-index: 30;
      min-width: 220px;
      max-width: min(320px, calc(100vw - 2 * var(--pad-x)));
      max-height: 70vh;
      overflow-y: auto;
      padding: var(--s2) 0;
      border-radius: var(--r-md);
      background: var(--surface);
      color: var(--ink);
      box-shadow:
        0 8px 24px var(--sh),
        0 0 0 1px var(--sh-line);
      animation: menu-in var(--dur-base) var(--ease-out);
    }
    .panel.end {
      left: auto;
      right: 0;
    }
    @keyframes menu-in {
      from {
        opacity: 0;
        transform: translateY(4px);
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(keydown.escape)': 'onEscape($event)',
    '(keydown)': 'onPanelKey($event)',
    '(click)': 'onPanelClick($event)',
    '(document:click)': 'onDocumentClick($event)',
  },
})
export class Menu {
  /** Accessible name of the button, when the visible text is not enough. */
  readonly ariaLabel = input<string>();
  /** Accessible name of the list of items. */
  readonly menuLabel = input<string>();
  readonly placement = input<'start' | 'end'>('start');

  protected readonly open = signal(false);
  protected readonly panelId = `ow-menu-${nextId++}`;

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  private readonly changes = inject(ChangeDetectorRef);
  private readonly document = inject(DOCUMENT);
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');

  protected toggle(): void {
    if (this.open()) {
      this.close(false);
    } else {
      this.openMenu();
    }
  }

  protected onTriggerKey(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!this.open()) this.openMenu();
    }
  }

  protected onPanelKey(event: KeyboardEvent): void {
    if (!this.open() || !this.panel()?.nativeElement.contains(event.target as Node)) return;
    const items = this.items();
    if (event.key === 'Tab') {
      this.close(false);
      return;
    }
    const target = this.targetIndex(event.key, items);
    if (target !== null) {
      event.preventDefault();
      items[target]?.focus();
    }
  }

  private targetIndex(key: string, items: HTMLElement[]): number | null {
    if (items.length === 0) return null;
    const index = items.indexOf(this.document.activeElement as HTMLElement);
    switch (key) {
      case 'ArrowDown':
        return (index + 1) % items.length;
      case 'ArrowUp':
        return (index <= 0 ? items.length : index) - 1;
      case 'Home':
        return 0;
      case 'End':
        return items.length - 1;
      default:
        return null;
    }
  }

  protected onPanelClick(event: Event): void {
    if (
      this.panel()?.nativeElement.contains(event.target as Node) &&
      (event.target as Element).closest(ITEMS)
    ) {
      // After the item's own handler has run (it is deeper in the tree, so it ran first).
      this.close(true);
    }
  }

  protected onEscape(event: Event): void {
    if (this.open()) {
      event.stopPropagation();
      this.close(true);
    }
  }

  protected onDocumentClick(event: Event): void {
    if (this.open() && !this.host.contains(event.target as Node)) {
      this.close(false);
    }
  }

  private openMenu(): void {
    this.open.set(true);
    afterNextRender(
      () => {
        const items = this.items();
        const checked = items.find((item) => item.getAttribute('aria-checked') === 'true');
        (checked ?? items[0])?.focus();
      },
      { injector: this.injector },
    );
  }

  private close(restoreFocus: boolean): void {
    this.open.set(false);
    // The panel leaves the page within the same event, not on a later tick: whoever acts right after
    // an Esc (a script, a test) never finds a menu that is closing.
    this.changes.detectChanges();
    if (restoreFocus) {
      this.trigger().nativeElement.focus();
    }
  }

  private items(): HTMLElement[] {
    return Array.from(this.panel()?.nativeElement.querySelectorAll<HTMLElement>(ITEMS) ?? []);
  }
}

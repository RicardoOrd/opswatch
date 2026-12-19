import { DOCUMENT } from '@angular/common';
import { Injectable, inject, signal } from '@angular/core';

export type ThemeChoice = 'system' | 'light' | 'dark';

/** The only thing the interface keeps in the browser. Same key as public/theme-init.js. */
export const THEME_STORAGE_KEY = 'ow-theme';

/** How long `html.theming` stays on: the colour fade of base.css. */
export const THEME_FADE_MS = 260;

/**
 * Light / Dark / System. "System" means no `data-theme` attribute and no stored value, so
 * `color-scheme` follows `prefers-color-scheme`. theme-init.js applies the stored choice before
 * the first paint; this service takes over from there.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly document = inject(DOCUMENT);
  private readonly selected = signal<ThemeChoice>(this.readStored());
  private fadeTimer: ReturnType<typeof setTimeout> | undefined;

  readonly choice = this.selected.asReadonly();

  constructor() {
    this.applyAttribute(this.selected());
  }

  set(choice: ThemeChoice): void {
    this.store(choice);
    const root = this.document.documentElement;
    const fade = !this.prefersReducedMotion();
    if (fade) {
      root.classList.add('theming');
    }
    this.applyAttribute(choice);
    this.selected.set(choice);
    if (this.fadeTimer !== undefined) {
      clearTimeout(this.fadeTimer);
      this.fadeTimer = undefined;
    }
    if (fade) {
      this.fadeTimer = setTimeout(() => {
        root.classList.remove('theming');
        this.fadeTimer = undefined;
      }, THEME_FADE_MS);
    }
  }

  private readStored(): ThemeChoice {
    try {
      const value = this.document.defaultView?.localStorage.getItem(THEME_STORAGE_KEY);
      return value === 'light' || value === 'dark' ? value : 'system';
    } catch {
      return 'system';
    }
  }

  private store(choice: ThemeChoice): void {
    try {
      const storage = this.document.defaultView?.localStorage;
      if (choice === 'system') {
        storage?.removeItem(THEME_STORAGE_KEY);
      } else {
        storage?.setItem(THEME_STORAGE_KEY, choice);
      }
    } catch {
      // Storage blocked: the choice lasts until the page closes.
    }
  }

  private applyAttribute(choice: ThemeChoice): void {
    const root = this.document.documentElement;
    if (choice === 'system') {
      root.removeAttribute('data-theme');
    } else {
      root.setAttribute('data-theme', choice);
    }
  }

  private prefersReducedMotion(): boolean {
    return this.document.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  }
}

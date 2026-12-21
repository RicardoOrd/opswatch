import { DOCUMENT } from '@angular/common';
import { DestroyRef, Signal, inject, signal } from '@angular/core';

/** The breakpoint of the phone layout (the stacked list, 10 checks at a time, one window at a time). */
export const COMPACT_QUERY = '(max-width: 760px)';

/**
 * The clock of a page: a signal with the current time that moves every second, so the relative
 * times («18 s ago», «Next check in 41 s») advance. It stops when the page is destroyed. Call it
 * in an injection context.
 */
export function injectNow(): Signal<number> {
  const now = signal(Date.now());
  const timer = setInterval(() => now.set(Date.now()), 1000);
  inject(DestroyRef).onDestroy(() => clearInterval(timer));
  return now.asReadonly();
}

/**
 * Calls `refresh` every `everyMs` while the tab is visible, and once when the tab comes back after
 * being hidden for longer than that. Stops when the page is destroyed. Call it in an injection
 * context.
 */
export function injectVisibleRefresh(refresh: () => void, everyMs = 30_000): void {
  const document = inject(DOCUMENT);
  let last = Date.now();
  const run = () => {
    last = Date.now();
    refresh();
  };
  const timer = setInterval(() => {
    if (document.visibilityState === 'visible') run();
  }, everyMs);
  const onVisible = () => {
    if (document.visibilityState === 'visible' && Date.now() - last >= everyMs) run();
  };
  document.addEventListener('visibilitychange', onVisible);
  inject(DestroyRef).onDestroy(() => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
  });
}

/**
 * Like `injectVisibleRefresh`, but the wait is asked again each second, so it can change while the
 * page is open (the deliveries reload every 5 s while one is pending, and every 30 s otherwise).
 * Only runs while the tab is visible; coming back to a tab that waited longer than the current
 * interval reloads at once. Call it in an injection context.
 */
export function injectAdaptiveRefresh(refresh: () => void, everyMs: () => number): void {
  const document = inject(DOCUMENT);
  let last = Date.now();
  const due = () => document.visibilityState === 'visible' && Date.now() - last >= everyMs();
  const run = () => {
    last = Date.now();
    refresh();
  };
  const timer = setInterval(() => {
    if (due()) run();
  }, 1000);
  const onVisible = () => {
    if (due()) run();
  };
  document.addEventListener('visibilitychange', onVisible);
  inject(DestroyRef).onDestroy(() => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
  });
}

/** Whether the viewport is a phone (up to 760 px); `false` where `matchMedia` does not exist. */
export function injectCompact(): Signal<boolean> {
  const view = inject(DOCUMENT).defaultView;
  if (!view || typeof view.matchMedia !== 'function') {
    return signal(false).asReadonly();
  }
  const query = view.matchMedia(COMPACT_QUERY);
  const compact = signal(query.matches);
  const listener = (event: MediaQueryListEvent) => compact.set(event.matches);
  query.addEventListener('change', listener);
  inject(DestroyRef).onDestroy(() => query.removeEventListener('change', listener));
  return compact.asReadonly();
}

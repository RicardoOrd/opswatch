import { Injector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { injectNow, injectVisibleRefresh } from './page-timers';

describe('page timers', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const inContext = <T>(work: () => T): T =>
    runInInjectionContext(TestBed.inject(Injector), work);

  it('moves the clock every second and stops when the page is destroyed', () => {
    vi.setSystemTime(new Date(2026, 11, 18, 9, 30, 0));
    const now = inContext(() => injectNow());
    const start = now();

    vi.advanceTimersByTime(3000);
    expect(now() - start).toBe(3000);

    TestBed.resetTestingModule();
    vi.advanceTimersByTime(5000);
    expect(now() - start).toBe(3000);
  });

  it('refreshes every 30 s while the tab is visible and not while it is hidden', () => {
    const refresh = vi.fn();
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    visibility.mockReturnValue('visible');
    inContext(() => injectVisibleRefresh(refresh));

    vi.advanceTimersByTime(30_000);
    expect(refresh).toHaveBeenCalledTimes(1);

    visibility.mockReturnValue('hidden');
    vi.advanceTimersByTime(90_000);
    expect(refresh).toHaveBeenCalledTimes(1);

    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('does not refresh again when the tab comes back soon', () => {
    const refresh = vi.fn();
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    visibility.mockReturnValue('visible');
    inContext(() => injectVisibleRefresh(refresh));

    vi.advanceTimersByTime(10_000);
    document.dispatchEvent(new Event('visibilitychange'));

    expect(refresh).not.toHaveBeenCalled();
  });

  it('stops refreshing when the page is destroyed', () => {
    const refresh = vi.fn();
    inContext(() => injectVisibleRefresh(refresh));

    TestBed.resetTestingModule();
    vi.advanceTimersByTime(120_000);

    expect(refresh).not.toHaveBeenCalled();
  });
});

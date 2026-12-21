import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { text } from '../../testing/dom';
import { ToastHost } from '../../shared/ui/toast-host';
import { TOAST_MS, ToastService } from './toast.service';

describe('ToastService', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shows a message and removes it after a while', () => {
    const toasts = TestBed.inject(ToastService);

    toasts.show('Monitor saved');
    expect(toasts.toasts().map((toast) => toast.message)).toEqual(['Monitor saved']);

    vi.advanceTimersByTime(TOAST_MS);
    expect(toasts.toasts()).toEqual([]);
  });

  it('keeps each message on its own clock and lets the user close one early', () => {
    const toasts = TestBed.inject(ToastService);

    toasts.show('first');
    vi.advanceTimersByTime(TOAST_MS - 1000);
    toasts.show('second');
    const first = toasts.toasts()[0];
    vi.advanceTimersByTime(1000);
    expect(toasts.toasts().map((toast) => toast.message)).toEqual(['second']);

    toasts.dismiss(toasts.toasts()[0]?.id ?? -1);
    expect(toasts.toasts()).toEqual([]);
    expect(first?.message).toBe('first');
  });

  it('puts them in a polite live region that exists before the first message', () => {
    const fixture = TestBed.createComponent(ToastHost);
    fixture.detectChanges();
    const region = (fixture.nativeElement as HTMLElement).querySelector('[role="status"]');

    expect(region?.getAttribute('aria-live')).toBe('polite');
    expect(text(region)).toBe('');

    TestBed.inject(ToastService).show('Project created');
    fixture.detectChanges();
    expect(text(region)).toBe('Project created');
    expect(region?.querySelector('button')?.getAttribute('aria-label')).toBe('Dismiss notification');
  });
});

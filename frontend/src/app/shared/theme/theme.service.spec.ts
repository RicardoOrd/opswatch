import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THEME_FADE_MS, THEME_STORAGE_KEY, ThemeService } from './theme.service';

function stubReducedMotion(reduced: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({ matches: reduced && query.includes('reduce'), media: query })),
  );
}

function createService(): ThemeService {
  return TestBed.inject(ThemeService);
}

describe('ThemeService', () => {
  const root = document.documentElement;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    root.removeAttribute('data-theme');
    root.classList.remove('theming');
    stubReducedMotion(false);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('starts in System with no attribute when nothing is stored', () => {
    const service = createService();

    expect(service.choice()).toBe('system');
    expect(root.hasAttribute('data-theme')).toBe(false);
  });

  it.each(['light', 'dark'] as const)('restores a stored %s choice', (stored) => {
    localStorage.setItem(THEME_STORAGE_KEY, stored);

    const service = createService();

    expect(service.choice()).toBe(stored);
    expect(root.getAttribute('data-theme')).toBe(stored);
  });

  it('ignores an unknown stored value', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'sepia');

    const service = createService();

    expect(service.choice()).toBe('system');
    expect(root.hasAttribute('data-theme')).toBe(false);
  });

  it.each(['light', 'dark'] as const)('stores %s and sets the attribute', (choice) => {
    const service = createService();

    service.set(choice);

    expect(service.choice()).toBe(choice);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe(choice);
    expect(root.getAttribute('data-theme')).toBe(choice);
  });

  it('removes the stored value and the attribute when System is chosen', () => {
    const service = createService();
    service.set('dark');

    service.set('system');

    expect(service.choice()).toBe('system');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(root.hasAttribute('data-theme')).toBe(false);
  });

  it('fades the change with the theming class for 260 ms', () => {
    const service = createService();

    service.set('dark');

    expect(THEME_FADE_MS).toBe(260);
    expect(root.classList.contains('theming')).toBe(true);
    vi.advanceTimersByTime(THEME_FADE_MS - 1);
    expect(root.classList.contains('theming')).toBe(true);
    vi.advanceTimersByTime(1);
    expect(root.classList.contains('theming')).toBe(false);
  });

  it('keeps the class until the last of two quick changes finishes its fade', () => {
    const service = createService();

    service.set('dark');
    vi.advanceTimersByTime(200);
    service.set('light');
    vi.advanceTimersByTime(200);

    expect(root.classList.contains('theming')).toBe(true);
    vi.advanceTimersByTime(60);
    expect(root.classList.contains('theming')).toBe(false);
  });

  it('changes instantly, without the theming class, with reduced motion', () => {
    stubReducedMotion(true);
    const service = createService();

    service.set('dark');

    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(root.classList.contains('theming')).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('still changes the theme when matchMedia does not exist', () => {
    vi.stubGlobal('matchMedia', undefined);
    const service = createService();

    service.set('light');

    expect(root.getAttribute('data-theme')).toBe('light');
  });

  describe('with storage blocked', () => {
    beforeEach(() => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new DOMException('blocked', 'SecurityError');
      });
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('blocked', 'SecurityError');
      });
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new DOMException('blocked', 'SecurityError');
      });
    });

    it('falls back to System when reading fails', () => {
      const service = createService();

      expect(service.choice()).toBe('system');
      expect(root.hasAttribute('data-theme')).toBe(false);
    });

    it('applies and remembers the choice for the session even if saving fails', () => {
      const service = createService();

      service.set('dark');
      expect(service.choice()).toBe('dark');
      expect(root.getAttribute('data-theme')).toBe('dark');

      service.set('system');
      expect(service.choice()).toBe('system');
      expect(root.hasAttribute('data-theme')).toBe(false);
    });
  });
});

import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { PlaceholderPage } from './placeholder-page';

describe('PlaceholderPage', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  it('shows the brand, a mono sample and an icon', async () => {
    const fixture = TestBed.createComponent(PlaceholderPage);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;

    expect(page.querySelector('.brand')?.textContent).toBe('OpsWatch');
    expect(page.querySelector('.mono')).not.toBeNull();
    expect(page.querySelector('ow-icon svg')).not.toBeNull();
  });

  it('offers System, Light and Dark as radios with System checked', async () => {
    const fixture = TestBed.createComponent(PlaceholderPage);
    await fixture.whenStable();
    const radios = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>('input[type=radio]'),
    );

    expect(radios.map((r) => r.value)).toEqual(['system', 'light', 'dark']);
    expect(radios.filter((r) => r.checked).map((r) => r.value)).toEqual(['system']);
  });

  it('changes the theme when a radio is chosen', async () => {
    const fixture = TestBed.createComponent(PlaceholderPage);
    await fixture.whenStable();
    const dark = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
      'input[value=dark]',
    );

    dark?.click();
    await fixture.whenStable();

    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem('ow-theme')).toBe('dark');
    expect(dark?.checked).toBe(true);
  });
});

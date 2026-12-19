import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { Icon } from './icon';
import { ICON_PATHS, IconName } from './icon-paths';

@Component({
  imports: [Icon],
  template: '<ow-icon [name]="name()" />',
})
class Host {
  readonly name = signal<IconName>('check');
}

describe('Icon', () => {
  it('draws the paths of the icon as a decorative svg', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();

    const svg = (fixture.nativeElement as HTMLElement).querySelector('svg');
    const paths = Array.from(svg?.querySelectorAll('path') ?? []).map((p) => p.getAttribute('d'));

    expect(svg?.getAttribute('viewBox')).toBe('0 0 256 256');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('fill')).toBe('currentColor');
    expect(paths).toEqual([...ICON_PATHS.check]);
  });

  it('follows the name input', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();

    fixture.componentInstance.name.set('warning');
    await fixture.whenStable();

    const d = (fixture.nativeElement as HTMLElement).querySelector('path')?.getAttribute('d');
    expect(d).toBe(ICON_PATHS.warning[0]);
  });
});

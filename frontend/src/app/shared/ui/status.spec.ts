import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { text } from '../../testing/dom';
import { Status, kindOf, labelOf } from './status';

@Component({
  selector: 'ow-status-host',
  imports: [Status],
  template: `<ow-status [state]="state" variant="badge" />`,
})
class StatusHost {
  state: string | null = 'DOWN';
}

describe('status helpers', () => {
  it('turns the API state into its shape and its word', () => {
    expect(kindOf('UP')).toBe('up');
    expect(kindOf('DEGRADED')).toBe('degraded');
    expect(labelOf('PAUSED')).toBe('Paused');
    expect(labelOf(null)).toBe('');
  });

  it('gives an unknown state the neutral shape', () => {
    expect(kindOf('SOMETHING')).toBe('pending');
    expect(kindOf(undefined)).toBe('pending');
  });
});

describe('Status', () => {
  it.each([
    ['UP', 'Up', 'circle'],
    ['DEGRADED', 'Degraded', 'path'],
    ['DOWN', 'Down', 'rect'],
    ['PAUSED', 'Paused', 'rect'],
    ['PENDING', 'Pending', 'circle'],
  ])('draws %s as the word and its own shape, never as colour alone', (state, label, shape) => {
    const fixture = TestBed.createComponent(StatusHost);
    fixture.componentInstance.state = state;
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    expect(text(element)).toBe(label);
    const svg = element.querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('focusable')).toBe('false');
    expect(svg?.querySelector(shape)).not.toBeNull();
    expect(element.querySelector('ow-status')?.className).toContain(`st-${state.toLowerCase()}`);
  });

  it('pulses only the shape of Down', () => {
    const fixture = TestBed.createComponent(StatusHost);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('.pulse').length).toBe(1);

    fixture.componentInstance.state = 'UP';
    fixture.changeDetectorRef.markForCheck();
    const other = TestBed.createComponent(StatusHost);
    other.componentInstance.state = 'UP';
    other.detectChanges();
    expect((other.nativeElement as HTMLElement).querySelectorAll('.pulse').length).toBe(0);
  });
});

import { describe, expect, it } from 'vitest';
import {
  formatAgo,
  formatCheckTime,
  formatClock,
  formatDate,
  formatDateTime,
  formatDay,
  formatDuration,
  formatInt,
  formatMs,
  formatNextCheck,
  formatPercent,
  formatSince,
  splitUrl,
} from './format';

const at = (h: number, m: number, s: number, day = 18) => new Date(2026, 11, day, h, m, s);

describe('numbers', () => {
  it('groups thousands in en-US and leaves a dash where there is nothing', () => {
    expect(formatInt(43200)).toBe('43,200');
    expect(formatInt(0)).toBe('0');
    expect(formatInt(null)).toBe('–');
    expect(formatMs(2340)).toBe('2,340 ms');
    expect(formatMs(undefined)).toBe('–');
  });

  it('shows up to three decimals of a percentage', () => {
    expect(formatPercent(98.681)).toBe('98.681%');
    expect(formatPercent(99.5)).toBe('99.5%');
    expect(formatPercent(100)).toBe('100%');
    expect(formatPercent(null)).toBe('–');
  });
});

describe('formatDuration', () => {
  it.each([
    [0, '0 s'],
    [18, '18 s'],
    [59.9, '59 s'],
    [60, '1 min'],
    [16 * 60 + 30, '16 min'],
    [2 * 3600 + 5 * 60, '2 h 5 min'],
    [3 * 3600, '3 h'],
    [24 * 3600, '1 d'],
    [4 * 86400 + 5000, '4 d'],
    [-5, '0 s'],
  ])('%s s is %s', (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected);
  });
});

describe('relative times', () => {
  const now = at(9, 30, 0);

  it('says how long ago, and never negative', () => {
    expect(formatAgo(at(9, 29, 42), now)).toBe('18 s ago');
    expect(formatAgo(at(9, 14, 0), now)).toBe('16 min ago');
    expect(formatAgo(at(9, 30, 5), now)).toBe('0 s ago');
    expect(formatAgo(null, now)).toBe('–');
  });

  it('says how long in this state', () => {
    expect(formatSince(at(9, 14, 0), now)).toBe('16 min');
    expect(formatSince(at(9, 30, 0, 14), now)).toBe('4 d');
  });

  it('counts down to the next check, rounding up, and reports a check that is due', () => {
    expect(formatNextCheck(at(9, 30, 41), now)).toBe('Next check in 41 s');
    expect(formatNextCheck(new Date(now.getTime() + 40_200), now)).toBe('Next check in 41 s');
    expect(formatNextCheck(at(9, 29, 0), now)).toBe('Check due');
    expect(formatNextCheck(undefined, now)).toBe('–');
  });
});

describe('clock times', () => {
  it('uses 24 hours with zeros, also at midnight', () => {
    expect(formatClock(at(9, 5, 7))).toBe('09:05:07');
    expect(formatClock(at(0, 0, 0))).toBe('00:00:00');
    expect(formatClock(at(23, 59, 59))).toBe('23:59:59');
  });

  it('writes a day and a full time', () => {
    expect(formatDay(new Date(2026, 10, 2, 12))).toBe('Nov 2');
    expect(formatDateTime(at(9, 30, 0))).toBe('Dec 18, 2026, 09:30:00');
  });

  it('shows the day only for a check that is not from today', () => {
    expect(formatCheckTime(at(9, 30, 0), at(12, 0, 0))).toBe('09:30:00');
    expect(formatCheckTime(at(9, 30, 0, 17), at(12, 0, 0))).toBe('Dec 17 09:30:00');
  });
});

describe('formatDate', () => {
  it('writes the month, the day and the year', () => {
    expect(formatDate(at(9, 30, 0))).toBe('Dec 18, 2026');
  });
});

describe('splitUrl', () => {
  it('breaks after a slash or a dot and keeps every character', () => {
    const pieces = splitUrl('https://api.example.org/pay/health');

    expect(pieces).toEqual(['https:/', '/', 'api.', 'example.', 'org/', 'pay/', 'health']);
    expect(pieces.join('')).toBe('https://api.example.org/pay/health');
  });

  it('returns nothing for an empty address', () => {
    expect(splitUrl('')).toEqual([]);
  });
});

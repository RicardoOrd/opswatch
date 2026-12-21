import { describe, expect, it } from 'vitest';
import {
  ChartCheck,
  buildChart,
  failureRuns,
  hasLine,
  linearScale,
  niceStep,
  niceTicks,
  runLabel,
  timeTicks,
} from './chart';

const MIN = 60_000;
const START = new Date(2026, 11, 18, 6, 0, 0).getTime();

function check(
  minute: number,
  status: ChartCheck['status'],
  responseTimeMs: number | null,
  failureReason: string | null = null,
): ChartCheck {
  return {
    checkedAt: new Date(START + minute * MIN).toISOString(),
    status,
    responseTimeMs,
    failureReason,
  };
}

describe('niceStep and niceTicks', () => {
  it('rounds a raw step to 1, 2, 5 or 10 times a power of ten', () => {
    expect(niceStep(585)).toBe(500);
    expect(niceStep(35.75)).toBe(50);
    expect(niceStep(0.9)).toBe(1);
    expect(niceStep(160)).toBe(200);
    expect(niceStep(0)).toBe(1);
  });

  it('goes from 0 to a round number that covers the maximum', () => {
    expect(niceTicks(2340)).toEqual({ ticks: [0, 500, 1000, 1500, 2000, 2500], top: 2500 });
    expect(niceTicks(143).top).toBe(150);
    expect(niceTicks(143).ticks).toEqual([0, 50, 100, 150]);
  });

  it('copes with a maximum of zero', () => {
    expect(niceTicks(0)).toEqual({ ticks: [0, 1], top: 1 });
  });
});

describe('linearScale', () => {
  it('maps the domain to the range, also reversed', () => {
    const y = linearScale([0, 100], [200, 0]);
    expect(y(0)).toBe(200);
    expect(y(50)).toBe(100);
    expect(y(100)).toBe(0);
  });

  it('puts a flat domain in the middle', () => {
    expect(linearScale([5, 5], [0, 10])(5)).toBe(5);
  });
});

describe('timeTicks', () => {
  it('lands on round clock times and stays under the limit', () => {
    const from = START + 11 * MIN; // 06:11
    const to = START + 210 * MIN; // 09:30
    const { ticks, step } = timeTicks(from, to, 8, -new Date(START).getTimezoneOffset() * MIN);

    expect(step).toBe(30 * MIN);
    expect(ticks.length).toBeLessThanOrEqual(8);
    expect(ticks[0]).toBe(START + 30 * MIN); // 06:30
    expect(ticks[ticks.length - 1]).toBe(START + 210 * MIN); // 09:30
    expect(ticks.every((t) => (t - START) % (30 * MIN) === 0)).toBe(true);
  });

  it('takes a longer step when the range is long', () => {
    const { step } = timeTicks(START, START + 8 * 86_400_000, 6, 0);
    expect(step).toBe(2 * 86_400_000);
  });

  it('aligns to the offset of the time zone', () => {
    const { ticks } = timeTicks(0, 3 * 3_600_000, 4, 30 * MIN);
    // The local time is UTC+0:30, so the round local hours are at :30 UTC.
    expect(ticks.map((t) => t / MIN)).toEqual([30, 90, 150]);
  });
});

describe('failureRuns', () => {
  it('finds the runs of consecutive DOWN checks and their common reason', () => {
    const checks = [
      check(0, 'UP', 100),
      check(1, 'DOWN', null, 'TIMEOUT'),
      check(2, 'DOWN', null, 'TIMEOUT'),
      check(3, 'UP', 100),
      check(4, 'DOWN', 500, 'UNEXPECTED_STATUS'),
      check(5, 'DOWN', null, 'TIMEOUT'),
    ];
    expect(failureRuns(checks)).toEqual([
      { start: 1, end: 2, count: 2, reason: 'TIMEOUT' },
      { start: 4, end: 5, count: 2, reason: null },
    ]);
  });

  it('has no runs without failures, and a run can fill the whole list', () => {
    expect(failureRuns([check(0, 'UP', 1)])).toEqual([]);
    expect(failureRuns([check(0, 'DOWN', null, 'TIMEOUT')])).toEqual([
      { start: 0, end: 0, count: 1, reason: 'TIMEOUT' },
    ]);
  });

  it('labels a run by its reason', () => {
    expect(runLabel({ start: 0, end: 18, count: 19, reason: 'TIMEOUT' })).toBe('19 timeouts in a row');
    expect(runLabel({ start: 0, end: 3, count: 4, reason: null })).toBe('4 failed checks in a row');
    expect(runLabel({ start: 2, end: 2, count: 1, reason: 'TIMEOUT' })).toBe('1 timeout');
    expect(runLabel({ start: 2, end: 2, count: 1, reason: 'CONNECTION_FAILED' })).toBe('1 failed check');
  });
});

describe('hasLine', () => {
  it('needs two checks with a response', () => {
    expect(hasLine([check(0, 'UP', 100), check(1, 'DOWN', null, 'TIMEOUT')])).toBe(false);
    expect(hasLine([check(0, 'UP', 100), check(1, 'UP', 120)])).toBe(true);
    expect(hasLine([])).toBe(false);
  });
});

describe('buildChart', () => {
  const options = { width: 720, height: 280, utcOffsetMs: 0 };

  it('draws the line with the response times, high values higher up', () => {
    const model = buildChart([check(0, 'UP', 100), check(1, 'UP', 200), check(2, 'UP', 100)], options);

    expect(model.line.startsWith('M')).toBe(true);
    expect(model.line.match(/L/g)).toHaveLength(2);
    const [, y0, y1] = model.line.match(/M[\d.]+ ([\d.]+) L[\d.]+ ([\d.]+)/) ?? [];
    expect(Number(y1)).toBeLessThan(Number(y0));
    expect(model.responses).toBe(3);
    expect(model.yTicks[0]).toMatchObject({ value: 0, label: '0' });
    expect(model.plot.bottom).toBeGreaterThan(model.plot.top);
  });

  it('breaks the line where a check has no response and keeps a lone check as a dot', () => {
    const model = buildChart(
      [
        check(0, 'UP', 100),
        check(1, 'UP', 110),
        check(2, 'DOWN', null, 'TIMEOUT'),
        check(3, 'UP', 120),
        check(4, 'DOWN', null, 'TIMEOUT'),
        check(5, 'UP', 100),
        check(6, 'UP', 105),
      ],
      options,
    );

    expect(model.line.match(/M/g)).toHaveLength(2);
    expect(model.dots).toHaveLength(1);
    expect(model.failures).toHaveLength(2);
    expect(model.bands).toEqual([]);
  });

  it('marks a run of failures with a band, labels only the longest and counts the failures', () => {
    const checks = [
      check(0, 'UP', 100),
      check(1, 'UP', 100),
      check(2, 'DOWN', null, 'TIMEOUT'),
      check(3, 'DOWN', null, 'TIMEOUT'),
      check(4, 'UP', 100),
      ...Array.from({ length: 10 }, (_, i) => check(5 + i, 'DOWN', null, 'TIMEOUT')),
    ];
    const model = buildChart(checks, options);

    expect(model.bands).toHaveLength(2);
    expect(model.runLabel?.text).toBe('10 timeouts in a row');
    expect(model.failedChecks).toBe(12);
    expect(model.summary).toContain('12 failed');
  });

  it('labels the longest run however narrow its band is, ending where the run ends', () => {
    const checks = [
      ...Array.from({ length: 181 }, (_, i) => check(i, 'UP', 100)),
      ...Array.from({ length: 19 }, (_, i) => check(181 + i, 'DOWN', null, 'TIMEOUT')),
    ];
    const model = buildChart(checks, options);
    const band = model.bands[0];

    expect(band && band.width < 110).toBe(true);
    expect(model.runLabel?.text).toBe('19 timeouts in a row');
    expect(model.runLabel?.anchor).toBe('end');
    expect(model.runLabel?.x).toBeLessThanOrEqual(model.plot.right);
  });

  it('starts the label at the left edge when the run is too close to it to end there', () => {
    const checks = [
      ...Array.from({ length: 3 }, (_, i) => check(i, 'DOWN', null, 'TIMEOUT')),
      ...Array.from({ length: 60 }, (_, i) => check(3 + i, 'UP', 100)),
    ];
    const model = buildChart(checks, options);

    expect(model.runLabel?.anchor).toBe('start');
    expect(model.runLabel?.x).toBeGreaterThanOrEqual(model.plot.left);
  });

  it('labels a single failure in the singular, with no band', () => {
    const model = buildChart(
      [check(0, 'UP', 100), check(1, 'DOWN', null, 'TIMEOUT'), check(2, 'UP', 100)],
      options,
    );

    expect(model.bands).toEqual([]);
    expect(model.runLabel?.text).toBe('1 timeout');
  });

  it('has no run label when nothing failed', () => {
    expect(buildChart([check(0, 'UP', 1), check(1, 'UP', 2)], options).runLabel).toBeNull();
  });

  it('puts a triangle on every degraded check', () => {
    const model = buildChart(
      [check(0, 'UP', 100), check(1, 'DEGRADED', 2300), check(2, 'UP', 100)],
      { ...options, thresholdMs: 2000 },
    );

    expect(model.degraded).toHaveLength(1);
    expect(model.degraded[0]?.path).toMatch(/^M[\d.]+ [\d.]+L[\d.]+ [\d.]+L[\d.]+ [\d.]+Z$/);
  });

  it('draws the threshold on the scale, and makes room for it above the slowest check', () => {
    const model = buildChart([check(0, 'UP', 100), check(1, 'UP', 150)], {
      ...options,
      thresholdMs: 2000,
    });

    expect(model.threshold?.label).toBe('Degraded above 2,000 ms');
    expect(model.threshold?.y).toBeGreaterThanOrEqual(model.plot.top);
    expect(model.yTicks[model.yTicks.length - 1]?.value).toBeGreaterThanOrEqual(2000);
  });

  it('labels the time axis every 30 minutes when they fit', () => {
    const model = buildChart(
      Array.from({ length: 191 }, (_, i) => check(i, i % 2 ? 'UP' : 'UP', 100 + i)),
      { ...options, width: 700, maxTimeTicks: 8, utcOffsetMs: 0 },
    );

    expect(model.xTicks.map((tick) => tick.label)).toEqual([
      '06:00', '06:30', '07:00', '07:30', '08:00', '08:30', '09:00',
    ]);
  });

  it('has no threshold unless the monitor has one', () => {
    expect(buildChart([check(0, 'UP', 1), check(1, 'UP', 2)], options).threshold).toBeNull();
  });

  it('describes itself for a screen reader, starting with the fixed phrase', () => {
    const model = buildChart([check(0, 'UP', 98), check(210, 'UP', 2340)], options);

    expect(model.summary.startsWith('Response time of the latest 2 checks')).toBe(true);
    expect(model.summary).toContain('06:00 to 09:30');
    expect(model.summary).toContain('from 98 to 2,340 ms');
    expect(model.summary).toContain('none failed');
  });

  it('labels the time axis with the day when the range spans more than a day and a half', () => {
    const model = buildChart([check(0, 'UP', 10), check(3 * 24 * 60, 'UP', 20)], options);

    expect(model.xTicks.length).toBeGreaterThan(1);
    expect(model.xTicks.every((tick) => /^[A-Z][a-z]{2} \d+/.test(tick.label))).toBe(true);
  });
});

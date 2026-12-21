import { formatClockShort, formatDay, formatInt } from '../format/format';

/**
 * The geometry of the response-time chart: scales, «nice» ticks, the line, the runs of failures
 * and the degraded marks. Pure functions over plain data, so the SVG in the template only prints
 * numbers (and a test can check them without a browser).
 */

/** One check as the chart needs it. The list goes from the oldest to the newest. */
export type ChartCheck = {
  readonly checkedAt: string;
  readonly status: 'UP' | 'DEGRADED' | 'DOWN';
  readonly responseTimeMs: number | null;
  readonly failureReason: string | null;
};

export type FailureRun = {
  /** Index of the first and the last failed check of the run, both included. */
  readonly start: number;
  readonly end: number;
  readonly count: number;
  /** The reason of every failure of the run, or `null` when they differ. */
  readonly reason: string | null;
};

export type ChartOptions = {
  readonly width: number;
  readonly height: number;
  /** The `degradedThresholdMs` of the monitor, drawn as a dashed line. */
  readonly thresholdMs?: number | null;
  /** The most labels the time axis may carry (it depends on the width). */
  readonly maxTimeTicks?: number;
  /** Offset of the time zone in ms (local minus UTC); the browser's own by default. */
  readonly utcOffsetMs?: number;
};

export type ChartModel = {
  readonly width: number;
  readonly height: number;
  readonly plot: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
  readonly yTicks: readonly { readonly value: number; readonly y: number; readonly label: string }[];
  readonly xTicks: readonly { readonly x: number; readonly label: string }[];
  /** `d` of the line: one `M…L…` piece for each stretch of checks with a response. */
  readonly line: string;
  /** Checks with a response between two without one: nothing to join them to. */
  readonly dots: readonly { readonly x: number; readonly y: number }[];
  readonly degraded: readonly { readonly path: string }[];
  /** One small mark at the foot of the chart for every failed check. */
  readonly failures: readonly { readonly x: number; readonly y: number; readonly width: number; readonly height: number }[];
  /** A tonal band behind every run of two or more failures. */
  readonly bands: readonly {
    readonly x: number;
    readonly width: number;
    readonly count: number;
  }[];
  /**
   * The label of the longest run of failures, at the top of the chart and ending where the run
   * ends. When it would leave the plot on the left it starts at the left edge instead.
   */
  readonly runLabel: { readonly text: string; readonly x: number; readonly anchor: 'start' | 'end' } | null;
  readonly threshold: { readonly y: number; readonly label: string } | null;
  readonly responses: number;
  readonly rangeLabel: string;
  readonly summary: string;
  readonly failedChecks: number;
};

const MARGIN_TOP = 12;
const MARGIN_RIGHT = 8;
const MARGIN_BOTTOM = 26;
const FAILURE_MARK_HEIGHT = 4;
/** Rough width of a character of the label (12 px, semibold), to keep it inside the plot. */
const LABEL_CHAR_WIDTH = 6.6;
const LABEL_PAD = 6;

/** Smallest 1, 2, 5 or 10 times a power of ten that is near the raw step (the usual «nice number»). */
export function niceStep(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) {
    return 1;
  }
  const power = Math.pow(10, Math.floor(Math.log10(raw)));
  const fraction = raw / power;
  const nice = fraction <= 1.5 ? 1 : fraction <= 3 ? 2 : fraction <= 7 ? 5 : 10;
  return nice * power;
}

/** Ticks from 0 up to a round number that covers `max`: `2340` gives 0, 500 … 2,500. */
export function niceTicks(max: number, target = 5): { ticks: number[]; top: number } {
  if (!(max > 0) || !Number.isFinite(max)) {
    return { ticks: [0, 1], top: 1 };
  }
  const step = niceStep(max / Math.max(1, target - 1));
  const top = Math.ceil(max / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let value = 0; value <= top + step / 1000; value += step) {
    ticks.push(Math.round(value * 1e6) / 1e6);
  }
  return { ticks, top };
}

/** Linear map of a value of `domain` to a coordinate of `range`. A flat domain maps to its middle. */
export function linearScale(
  domain: readonly [number, number],
  range: readonly [number, number],
): (value: number) => number {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  if (d0 === d1) {
    return () => (r0 + r1) / 2;
  }
  return (value) => r0 + ((value - d0) / (d1 - d0)) * (r1 - r0);
}

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const TIME_STEPS: readonly number[] = [
  MINUTE,
  2 * MINUTE,
  5 * MINUTE,
  10 * MINUTE,
  15 * MINUTE,
  30 * MINUTE,
  HOUR,
  2 * HOUR,
  3 * HOUR,
  6 * HOUR,
  12 * HOUR,
  DAY,
  2 * DAY,
  7 * DAY,
  14 * DAY,
  30 * DAY,
];

/** Instants (ms) on round clock times between `from` and `to`, at most `maxTicks` of them. */
export function timeTicks(
  from: number,
  to: number,
  maxTicks: number,
  utcOffsetMs = -new Date(from).getTimezoneOffset() * MINUTE,
): { ticks: number[]; step: number } {
  const span = Math.max(0, to - from);
  const limit = Math.max(2, maxTicks);
  const step = TIME_STEPS.find((candidate) => span / candidate + 1 <= limit) ?? DAY * 30;
  const first = Math.ceil((from + utcOffsetMs) / step) * step - utcOffsetMs;
  const ticks: number[] = [];
  for (let t = first; t <= to; t += step) {
    ticks.push(t);
  }
  return { ticks, step };
}

/** The runs of consecutive `DOWN` checks. */
export function failureRuns(checks: readonly ChartCheck[]): FailureRun[] {
  const runs: FailureRun[] = [];
  let start = -1;
  const close = (end: number) => {
    const reasons = new Set(checks.slice(start, end + 1).map((check) => check.failureReason));
    const only = reasons.size === 1 ? [...reasons][0] : null;
    runs.push({ start, end, count: end - start + 1, reason: only ?? null });
    start = -1;
  };
  checks.forEach((check, index) => {
    if (check.status === 'DOWN') {
      if (start < 0) start = index;
    } else if (start >= 0) {
      close(index - 1);
    }
  });
  if (start >= 0) {
    close(checks.length - 1);
  }
  return runs;
}

/**
 * `19 timeouts in a row`, or `4 failed checks in a row` when the reasons differ; a single failure
 * is `1 timeout` or `1 failed check`.
 */
export function runLabel(run: FailureRun): string {
  const timeouts = run.reason === 'TIMEOUT';
  if (run.count === 1) {
    return timeouts ? '1 timeout' : '1 failed check';
  }
  return timeouts ? `${run.count} timeouts in a row` : `${run.count} failed checks in a row`;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[middle] ?? 0) : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Whether there is something to draw: at least two checks with a response. */
export function hasLine(checks: readonly ChartCheck[]): boolean {
  return checks.filter((check) => check.responseTimeMs !== null).length >= 2;
}

/**
 * The model of the chart for the checks (oldest first). Call it only when `hasLine` is true.
 */
export function buildChart(checks: readonly ChartCheck[], options: ChartOptions): ChartModel {
  const times = checks.map((check) => new Date(check.checkedAt).getTime());
  const first = times[0] ?? 0;
  const last = times[times.length - 1] ?? first;
  const responses = checks.flatMap((check) =>
    check.responseTimeMs === null ? [] : [check.responseTimeMs],
  );
  const threshold = options.thresholdMs ?? null;
  const top = niceTicks(Math.max(...responses, threshold ?? 0));

  const labelChars = Math.max(...top.ticks.map((tick) => formatInt(tick).length));
  const left = Math.max(36, Math.ceil(labelChars * 7.4) + 14);
  const plot = {
    left,
    top: MARGIN_TOP,
    right: Math.max(left + 40, options.width - MARGIN_RIGHT),
    bottom: Math.max(MARGIN_TOP + 60, options.height - MARGIN_BOTTOM),
  };

  const x = linearScale([first, last], [plot.left, plot.right]);
  const y = linearScale([0, top.top], [plot.bottom, plot.top]);
  const px = (index: number) => x(times[index] ?? first);

  // Line: one piece for each stretch of checks that have a response.
  const pieces: string[] = [];
  const dots: { x: number; y: number }[] = [];
  let piece: { x: number; y: number }[] = [];
  const flush = () => {
    const [only] = piece;
    if (piece.length === 1 && only) {
      dots.push(only);
    } else if (piece.length > 1) {
      pieces.push(piece.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`).join(' '));
    }
    piece = [];
  };
  checks.forEach((check, index) => {
    if (check.responseTimeMs === null) {
      flush();
      return;
    }
    piece.push({ x: round(px(index)), y: round(y(check.responseTimeMs)) });
  });
  flush();

  const degraded = checks.flatMap((check, index) =>
    check.status === 'DEGRADED' && check.responseTimeMs !== null
      ? [{ path: triangle(px(index), y(check.responseTimeMs)) }]
      : [],
  );

  // Failures: a mark per check, and a band behind a run of two or more.
  const typicalGap = median(times.slice(1).map((time, index) => time - (times[index] ?? time)));
  const unit = last > first ? ((plot.right - plot.left) * typicalGap) / (last - first) : 0;
  const markWidth = Math.max(2, unit * 0.8);
  const failures = checks.flatMap((check, index) =>
    check.status === 'DOWN'
      ? [
          {
            x: round(px(index) - markWidth / 2),
            y: plot.bottom - FAILURE_MARK_HEIGHT,
            width: round(markWidth),
            height: FAILURE_MARK_HEIGHT,
          },
        ]
      : [],
  );
  const runs = failureRuns(checks);
  const longest = runs.reduce<FailureRun | null>(
    (best, run) => (best === null || run.count > best.count ? run : best),
    null,
  );
  const bands = runs
    .filter((run) => run.count >= 2)
    .map((run) => {
      const x0 = Math.max(plot.left, px(run.start) - unit / 2);
      const x1 = Math.min(plot.right, px(run.end) + unit / 2);
      return {
        x: round(x0),
        width: round(Math.max(2, x1 - x0)),
        count: run.count,
      };
    });
  let placed: ChartModel['runLabel'] = null;
  if (longest) {
    const text = runLabel(longest);
    const end = Math.min(plot.right, px(longest.end) + unit / 2);
    const fits = end - LABEL_PAD - text.length * LABEL_CHAR_WIDTH >= plot.left;
    placed = fits
      ? { text, x: round(end - LABEL_PAD), anchor: 'end' }
      : { text, x: round(plot.left + LABEL_PAD), anchor: 'start' };
  }

  const ticks = timeTicks(first, last, options.maxTimeTicks ?? 6, options.utcOffsetMs);
  const multiDay = last - first > 36 * HOUR;
  const xTicks = ticks.ticks.map((tick) => ({
    x: round(x(tick)),
    label:
      ticks.step >= DAY
        ? formatDay(tick)
        : multiDay
          ? `${formatDay(tick)} ${formatClockShort(tick)}`
          : formatClockShort(tick),
  }));

  const failedChecks = checks.filter((check) => check.status === 'DOWN').length;
  const rangeLabel = `${stampOf(first, last)} to ${formatClockShort(last)}`;
  const summary =
    `Response time of the latest ${checks.length} checks, ${rangeLabel}: ` +
    `from ${formatInt(Math.min(...responses))} to ${formatInt(Math.max(...responses))} ms` +
    (failedChecks > 0 ? `, ${failedChecks} failed.` : ', none failed.');

  return {
    width: options.width,
    height: options.height,
    plot,
    yTicks: top.ticks.map((value) => ({ value, y: round(y(value)), label: formatInt(value) })),
    xTicks,
    line: pieces.join(' '),
    dots,
    degraded,
    failures,
    bands,
    runLabel: placed,
    threshold:
      threshold === null ? null : { y: round(y(threshold)), label: `Degraded above ${formatInt(threshold)} ms` },
    responses: responses.length,
    rangeLabel,
    summary,
    failedChecks,
  };
}

/** The start of the range: the day too when the range crosses days. */
function stampOf(first: number, last: number): string {
  return last - first > 36 * HOUR
    ? `${formatDay(first)} ${formatClockShort(first)}`
    : formatClockShort(first);
}

function triangle(cx: number, cy: number): string {
  return `M${round(cx)} ${round(cy - 6)}L${round(cx + 5)} ${round(cy + 4)}L${round(cx - 5)} ${round(cy + 4)}Z`;
}

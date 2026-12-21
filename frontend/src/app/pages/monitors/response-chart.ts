import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { ChartCheck, buildChart, hasLine } from '../../core/chart/chart';
import { formatInt } from '../../core/format/format';

const FALLBACK_WIDTH = 720;
/** Under this width the chart is shorter and carries fewer labels on the time axis. */
const NARROW = 520;
const LABEL_SPACE = 76;
const HEIGHT = 330;
const HEIGHT_NARROW = 230;

/**
 * The response-time chart of a monitor, drawn as an SVG from the numbers of `buildChart`: the line
 * in ink, a band and marks at the foot for the failures, triangles for the degraded checks and a
 * dashed line for the threshold. The SVG is an image for assistive technology (`role="img"` with a
 * label that gives the range and the totals); the table of recent checks has the detail. The
 * width follows the container.
 */
@Component({
  selector: 'ow-response-chart',
  template: `
    @if (model(); as chart) {
      <svg
        class="chart"
        role="img"
        [attr.aria-label]="chart.summary"
        [attr.viewBox]="'0 0 ' + chart.width + ' ' + chart.height"
        [attr.width]="chart.width"
        [attr.height]="chart.height"
      >
        @for (band of chart.bands; track $index) {
          <rect
            class="band"
            [attr.x]="band.x"
            [attr.y]="chart.plot.top"
            [attr.width]="band.width"
            [attr.height]="chart.plot.bottom - chart.plot.top"
          />
        }
        @for (tick of chart.yTicks; track tick.value) {
          <line
            class="grid"
            [attr.x1]="chart.plot.left"
            [attr.x2]="chart.plot.right"
            [attr.y1]="tick.y"
            [attr.y2]="tick.y"
          />
          <text class="tick" text-anchor="end" [attr.x]="chart.plot.left - 8" [attr.y]="tick.y + 4">
            {{ tick.label }}
          </text>
        }
        @for (tick of chart.xTicks; track tick.x) {
          <text class="tick" text-anchor="middle" [attr.x]="tick.x" [attr.y]="chart.plot.bottom + 18">
            {{ tick.label }}
          </text>
        }
        @if (chart.threshold; as threshold) {
          <line
            class="threshold"
            [attr.x1]="chart.plot.left"
            [attr.x2]="chart.plot.right"
            [attr.y1]="threshold.y"
            [attr.y2]="threshold.y"
          />
        }
        <path class="line" pathLength="1" [attr.d]="chart.line" />
        @for (dot of chart.dots; track $index) {
          <circle class="dot" r="1.6" [attr.cx]="dot.x" [attr.cy]="dot.y" />
        }
        @for (mark of chart.degraded; track $index) {
          <path class="degraded" [attr.d]="mark.path" />
        }
        @for (mark of chart.failures; track $index) {
          <rect
            class="failure"
            [attr.x]="mark.x"
            [attr.y]="mark.y"
            [attr.width]="mark.width"
            [attr.height]="mark.height"
          />
        }
        <!-- The labels come last so their halo sits over the line and the marks. -->
        @if (chart.threshold; as threshold) {
          <text class="threshold-label" [attr.x]="chart.plot.left + 6" [attr.y]="threshold.y - 6">
            {{ threshold.label }}
          </text>
        }
        @if (chart.runLabel; as run) {
          <text
            class="band-label"
            [attr.text-anchor]="run.anchor"
            [attr.x]="run.x"
            [attr.y]="chart.plot.top + 14"
          >
            {{ run.text }}
          </text>
        }
      </svg>
      <ul class="legend">
        <li><span class="key key-line" aria-hidden="true"></span>Response time, ms</li>
        @if (chart.degraded.length > 0 || chart.threshold) {
          <li>
            <svg class="key-shape" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
              <path d="M6 1 11.4 10.6H.6z" fill="currentColor" />
            </svg>
            Degraded
          </li>
        }
        @if (chart.failedChecks > 0) {
          <li>
            <svg class="key-shape down" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
              <rect x="1.6" y="1.6" width="8.8" height="8.8" rx="1" fill="currentColor" />
            </svg>
            Failed checks ({{ count(chart.failedChecks) }})
          </li>
        }
        @if (chart.threshold) {
          <li><span class="key key-dash" aria-hidden="true"></span>Degraded threshold</li>
        }
      </ul>
      <p class="caption">
        The chart shows the latest {{ count(checks().length) }} checks, {{ chart.rangeLabel }}. It is
        not a time window: windows of 24 hours or more are in the statistics.
      </p>
    } @else {
      <p class="no-chart">
        Not enough checks to chart yet: it needs at least two that got an answer.
      </p>
    }
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    .chart {
      display: block;
      max-width: 100%;
      height: auto;
      overflow: visible;
    }
    .grid {
      stroke: var(--rule);
      stroke-width: 1;
    }
    .tick {
      fill: var(--ink-3);
      font: 12px var(--font-mono);
    }
    .threshold {
      stroke: var(--edge);
      stroke-width: 1;
      stroke-dasharray: 4 3;
    }
    .threshold-label {
      fill: var(--ink-3);
      font: 12px var(--font-mono);
      paint-order: stroke;
      stroke: var(--paper);
      stroke-width: 4px;
      stroke-linejoin: round;
    }
    .line {
      fill: none;
      stroke: var(--ink);
      stroke-width: 1.25;
      stroke-linejoin: round;
      animation: draw var(--dur-draw) var(--ease-out) 1;
    }
    .dot {
      fill: var(--ink);
    }
    .degraded {
      fill: var(--deg);
    }
    .failure {
      fill: var(--down);
    }
    .band {
      fill: var(--down-bg);
    }
    .band-label {
      fill: var(--down);
      font: 600 12px var(--font-ui);
      paint-order: stroke;
      stroke: var(--down-bg);
      stroke-width: 3px;
      stroke-linejoin: round;
    }
    @keyframes draw {
      from {
        stroke-dasharray: 1;
        stroke-dashoffset: 1;
      }
      to {
        stroke-dasharray: 1;
        stroke-dashoffset: 0;
      }
    }
    .legend {
      display: flex;
      flex-wrap: wrap;
      gap: var(--s2) var(--s5);
      margin: var(--s4) 0 var(--s2);
      padding: 0;
      list-style: none;
      font-size: 13px;
      color: var(--ink-2);
    }
    .legend li {
      display: inline-flex;
      align-items: center;
      gap: var(--s2);
    }
    .key-line {
      width: 16px;
      border-top: 1.25px solid var(--ink);
    }
    .key-dash {
      width: 16px;
      border-top: 1px dashed var(--edge);
    }
    .key-shape {
      width: 12px;
      height: 12px;
      color: var(--deg);
    }
    .key-shape.down {
      color: var(--down);
    }
    .caption {
      margin: 0;
      font-size: 13px;
      color: var(--ink-3);
    }
    .no-chart {
      margin: 0;
      padding: var(--s5) var(--s4);
      border-radius: var(--r-sm);
      background: var(--paper-2);
      color: var(--ink-2);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ResponseChart {
  /** The checks from the oldest to the newest. */
  readonly checks = input.required<readonly ChartCheck[]>();
  readonly thresholdMs = input<number | null>(null);

  private readonly width = signal(FALLBACK_WIDTH);

  protected readonly model = computed(() => {
    const checks = this.checks();
    if (!hasLine(checks)) {
      return null;
    }
    const width = this.width();
    return buildChart(checks, {
      width,
      height: width < NARROW ? HEIGHT_NARROW : HEIGHT,
      thresholdMs: this.thresholdMs(),
      maxTimeTicks: Math.max(2, Math.floor(width / LABEL_SPACE)),
    });
  });

  protected readonly count = formatInt;

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const measure = (value: number) => {
        if (value > 0) this.width.set(Math.round(value));
      };
      measure(host.clientWidth);
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver((entries) => {
        measure(entries[0]?.contentRect.width ?? 0);
      });
      observer.observe(host);
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }
}

import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatAgo, formatClockShort } from '../../core/format/format';
import { ActiveIncident } from '../../core/incidents/incident-api';
import { StatusGlyph } from '../../shared/ui/status';

/** The most notices the list of monitors shows; with more, a link goes to the list of incidents. */
export const MAX_NOTICES = 3;

/**
 * The red notice of the list of monitors: one per active incident of the project, up to three. They
 * are not live regions: the time moves every second, and the page reloads them with its own list.
 */
@Component({
  selector: 'ow-project-incident-notices',
  imports: [RouterLink, StatusGlyph],
  template: `
    @for (entry of shown(); track entry.incident.id) {
      <div class="notice notice-error incident-notice">
        <ow-status-glyph class="notice-glyph" kind="down" />
        <div class="notice-body">
          <p class="notice-title">{{ entry.incident.monitorName }} is down.</p>
          <p class="notice-text">{{ sentence(entry) }}</p>
        </div>
        <a class="notice-link" [routerLink]="link(entry)">View incident</a>
      </div>
    }
    @if (total() > shown().length) {
      <p class="notice-more">
        <a class="link" [routerLink]="allLink()" [queryParams]="allQuery()">View all active incidents</a>
      </p>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectIncidentNotices {
  readonly orgId = input.required<string>();
  readonly projectId = input.required<string>();
  readonly incidents = input.required<readonly ActiveIncident[]>();
  /** How many active incidents the project has in all (it may be more than the ones given). */
  readonly total = input.required<number>();
  readonly now = input.required<number>();

  protected readonly shown = computed(() => this.incidents().slice(0, MAX_NOTICES));
  protected readonly allLink = computed(() => ['/orgs', this.orgId(), 'incidents']);
  protected readonly allQuery = computed(() => ({
    status: 'active',
    projectId: this.projectId(),
  }));

  protected link(entry: ActiveIncident): string[] {
    return ['/orgs', this.orgId(), 'incidents', entry.incident.id ?? ''];
  }

  /** `Incident open since 09:14, 16 min ago.` */
  protected sentence(entry: ActiveIncident): string {
    const { incident, acknowledgedBy } = entry;
    const opened = incident.openedAt ? formatClockShort(incident.openedAt) : '';
    const ago = incident.openedAt ? formatAgo(incident.openedAt, this.now()) : '';
    if (incident.status !== 'ACKNOWLEDGED') {
      return `Incident open since ${opened}, ${ago}.`;
    }
    const at = incident.acknowledgedAt ? ` at ${formatClockShort(incident.acknowledgedAt)}` : '';
    const by = acknowledgedByText(acknowledgedBy);
    return `Incident acknowledged${by}${at}, opened ${opened}, ${ago}.`;
  }
}

/**
 * The notice of the detail of a monitor: its active incident, with the cause and, if somebody took
 * it, who and when. Nothing is drawn without an incident.
 */
@Component({
  selector: 'ow-monitor-incident-notice',
  imports: [RouterLink, StatusGlyph],
  template: `
    @if (entry(); as current) {
      <div class="notice notice-error incident-notice">
        <ow-status-glyph class="notice-glyph" kind="down" />
        <div class="notice-body">
          <p class="notice-title">Active incident, {{ state() }}.</p>
          <p class="notice-text">
            Opened {{ opened() }}, cause <span class="mono">{{ current.incident.cause }}</span
            >.@if (acknowledged(); as text) {
              {{ text }}
            }
          </p>
        </div>
        <a class="notice-link" [routerLink]="link()">View incident</a>
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MonitorIncidentNotice {
  readonly orgId = input.required<string>();
  readonly entry = input.required<ActiveIncident | null>();

  protected readonly state = computed(() =>
    this.entry()?.incident.status === 'ACKNOWLEDGED' ? 'acknowledged' : 'open',
  );
  protected readonly opened = computed(() => {
    const at = this.entry()?.incident.openedAt;
    return at ? formatClockShort(at) : '';
  });
  protected readonly link = computed(() => [
    '/orgs',
    this.orgId(),
    'incidents',
    this.entry()?.incident.id ?? '',
  ]);

  /** `Acknowledged by Ana Ruiz at 09:17.` */
  protected readonly acknowledged = computed(() => {
    const current = this.entry();
    if (current?.incident.status !== 'ACKNOWLEDGED') return null;
    const at = current.incident.acknowledgedAt
      ? ` at ${formatClockShort(current.incident.acknowledgedAt)}`
      : '';
    return `Acknowledged${acknowledgedByText(current.acknowledgedBy)}${at}.`;
  });
}

/** ` by Ana Ruiz`, ` by a deleted account`, or nothing when the name could not be read. */
function acknowledgedByText(by: string | null | undefined): string {
  if (by === undefined) return '';
  return ` by ${by ?? 'a deleted account'}`;
}

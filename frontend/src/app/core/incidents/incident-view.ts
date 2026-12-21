import { EMPTY_VALUE, Instant, formatDuration, formatSince } from '../format/format';
import { ACTIVE_STATUSES, IncidentStatus, IncidentSummary } from './incident-api';

/**
 * The pure rules the incident screens share: which incident is the active one of a monitor, what a
 * project is called when the incident outlived it, the filter of the list and the sentences the
 * pages build from an incident. No clock and no HTTP in here: the time comes in as an argument.
 */

/** What an incident of a project that no longer exists shows in place of the project. */
export const DELETED_PROJECT = 'Deleted project';

export type StatusFilter = 'all' | 'active' | 'resolved';

export const STATUS_FILTERS: readonly StatusFilter[] = ['all', 'active', 'resolved'];

export function isActiveStatus(status: IncidentStatus | string | null | undefined): boolean {
  return status === 'OPEN' || status === 'ACKNOWLEDGED';
}

/** The `status` of the query string (`?status=active`) as a filter; anything else is «All». */
export function parseStatusFilter(value: string | null | undefined): StatusFilter {
  return value === 'active' || value === 'resolved' ? value : 'all';
}

/** The `status` parameter of the API for a filter; `undefined` asks for every status. */
export function apiStatusOf(filter: StatusFilter): string | undefined {
  if (filter === 'active') return ACTIVE_STATUSES;
  if (filter === 'resolved') return 'RESOLVED';
  return undefined;
}

/**
 * The active incident of a monitor in a list of incidents, or `null`. A monitor has one at a time;
 * if the list holds more than one (a stale answer), the most recently opened wins.
 */
export function activeIncidentOf(
  monitorId: string | null | undefined,
  incidents: readonly IncidentSummary[],
): IncidentSummary | null {
  if (!monitorId) return null;
  let found: IncidentSummary | null = null;
  for (const incident of incidents) {
    if (incident.monitorId !== monitorId || !isActiveStatus(incident.status)) continue;
    if (found === null || time(incident.openedAt) > time(found.openedAt)) {
      found = incident;
    }
  }
  return found;
}

/** The name of the project of an incident from the projects of the organization, or `Deleted project`. */
export function projectNameOf(
  projectId: string | null | undefined,
  projects: readonly { readonly id: string; readonly name: string }[],
): string {
  return projects.find((project) => project.id === projectId)?.name ?? DELETED_PROJECT;
}

/** The time since an incident opened while it is active, or how long it lasted once resolved. */
export function incidentElapsed(incident: IncidentSummary, now: Instant): string {
  if (isActiveStatus(incident.status)) {
    return formatSince(incident.openedAt, now);
  }
  return incident.durationSeconds === undefined || incident.durationSeconds === null
    ? EMPTY_VALUE
    : formatDuration(incident.durationSeconds);
}

/** Why a resolved incident closed, in a sentence. */
export function resolutionText(resolution: string | null | undefined): string {
  switch (resolution) {
    case 'AUTO_RECOVERED':
      return 'The monitor recovered.';
    case 'MONITOR_PAUSED':
      return 'The monitor was paused.';
    case 'MONITOR_DELETED':
      return 'The monitor was deleted.';
    default:
      return 'The incident is resolved.';
  }
}

/** The title of an entry of the timeline. */
export function timelineTitle(type: string | null | undefined): string {
  switch (type) {
    case 'OPENED':
      return 'Opened';
    case 'ACKNOWLEDGED':
      return 'Acknowledged';
    case 'RESOLVED':
      return 'Resolved';
    default:
      return type ?? '';
  }
}

/** The shape of an entry of the timeline: the one of the incident state it marks. */
export function timelineKind(type: string | null | undefined): 'open' | 'acknowledged' | 'resolved' {
  return type === 'ACKNOWLEDGED' ? 'acknowledged' : type === 'RESOLVED' ? 'resolved' : 'open';
}

/** `<monitorName> is down` while it is going on, `was down` once resolved. */
export function incidentTitle(monitorName: string | undefined, status: string | undefined): string {
  return `${monitorName ?? 'Monitor'} ${status === 'RESOLVED' ? 'was' : 'is'} down`;
}

function time(value: string | undefined): number {
  return value ? new Date(value).getTime() : 0;
}

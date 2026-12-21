import { describe, expect, it } from 'vitest';
import type { IncidentSummary } from './incident-api';
import {
  DELETED_PROJECT,
  activeIncidentOf,
  apiStatusOf,
  incidentElapsed,
  incidentTitle,
  parseStatusFilter,
  projectNameOf,
  resolutionText,
  timelineKind,
  timelineTitle,
} from './incident-view';

const incident = (changes: Partial<IncidentSummary>): IncidentSummary => ({
  id: 'i1',
  monitorId: 'm1',
  projectId: 'p1',
  status: 'OPEN',
  openedAt: '2026-12-18T09:14:00Z',
  ...changes,
});

describe('activeIncidentOf', () => {
  it('finds the open or acknowledged incident of the monitor', () => {
    const list = [
      incident({ id: 'a', monitorId: 'other' }),
      incident({ id: 'b', monitorId: 'm1', status: 'ACKNOWLEDGED' }),
    ];

    expect(activeIncidentOf('m1', list)?.id).toBe('b');
  });

  it('ignores resolved incidents and the ones of other monitors', () => {
    const list = [
      incident({ id: 'old', status: 'RESOLVED' }),
      incident({ id: 'other', monitorId: 'm2' }),
    ];

    expect(activeIncidentOf('m1', list)).toBeNull();
  });

  it('takes the most recently opened when a stale list has two', () => {
    const list = [
      incident({ id: 'old', openedAt: '2026-12-18T08:00:00Z' }),
      incident({ id: 'new', openedAt: '2026-12-18T09:00:00Z' }),
    ];

    expect(activeIncidentOf('m1', list)?.id).toBe('new');
  });

  it('is null with no monitor or an empty list', () => {
    expect(activeIncidentOf(undefined, [incident({})])).toBeNull();
    expect(activeIncidentOf('m1', [])).toBeNull();
  });
});

describe('projectNameOf', () => {
  const projects = [
    { id: 'p1', name: 'Donations platform' },
    { id: 'p2', name: 'Public site' },
  ];

  it('gives the name of the project', () => {
    expect(projectNameOf('p2', projects)).toBe('Public site');
  });

  it('says «Deleted project» for a project that is no longer in the list', () => {
    expect(projectNameOf('gone', projects)).toBe('Deleted project');
    expect(projectNameOf(undefined, projects)).toBe(DELETED_PROJECT);
    expect(projectNameOf('p1', [])).toBe('Deleted project');
  });
});

describe('the filter of the list', () => {
  it('reads the status of the address, and anything else is All', () => {
    expect(parseStatusFilter('active')).toBe('active');
    expect(parseStatusFilter('resolved')).toBe('resolved');
    expect(parseStatusFilter('OPEN')).toBe('all');
    expect(parseStatusFilter(null)).toBe('all');
  });

  it('maps each filter to the status parameter of the API', () => {
    expect(apiStatusOf('all')).toBeUndefined();
    expect(apiStatusOf('active')).toBe('OPEN,ACKNOWLEDGED');
    expect(apiStatusOf('resolved')).toBe('RESOLVED');
  });
});

describe('what the screens say about an incident', () => {
  const now = new Date('2026-12-18T09:30:00Z').getTime();

  it('counts the time since it opened while it is active', () => {
    expect(incidentElapsed(incident({}), now)).toBe('16 min');
  });

  it('gives the duration of a resolved one', () => {
    expect(incidentElapsed(incident({ status: 'RESOLVED', durationSeconds: 7500 }), now)).toBe(
      '2 h 5 min',
    );
    expect(incidentElapsed(incident({ status: 'RESOLVED' }), now)).toBe('–');
  });

  it('words the title by state', () => {
    expect(incidentTitle('Payments API', 'OPEN')).toBe('Payments API is down');
    expect(incidentTitle('Payments API', 'ACKNOWLEDGED')).toBe('Payments API is down');
    expect(incidentTitle('Payments API', 'RESOLVED')).toBe('Payments API was down');
  });

  it('says why a resolved incident closed', () => {
    expect(resolutionText('AUTO_RECOVERED')).toBe('The monitor recovered.');
    expect(resolutionText('MONITOR_PAUSED')).toBe('The monitor was paused.');
    expect(resolutionText('MONITOR_DELETED')).toBe('The monitor was deleted.');
  });

  it('titles and shapes the entries of the timeline', () => {
    expect(timelineTitle('OPENED')).toBe('Opened');
    expect(timelineTitle('ACKNOWLEDGED')).toBe('Acknowledged');
    expect(timelineTitle('RESOLVED')).toBe('Resolved');
    expect(timelineKind('OPENED')).toBe('open');
    expect(timelineKind('ACKNOWLEDGED')).toBe('acknowledged');
    expect(timelineKind('RESOLVED')).toBe('resolved');
  });
});

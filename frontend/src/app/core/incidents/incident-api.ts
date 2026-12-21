import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { components } from '../../api/schema';

type Schemas = components['schemas'];

export type IncidentSummary = Schemas['IncidentSummaryResponse'];
export type Incident = Schemas['IncidentResponse'];
export type IncidentStatus = NonNullable<Incident['status']>;
export type TimelineEntry = Schemas['TimelineEntryResponse'];

/** The statuses of an incident that is still going on. */
export const ACTIVE_STATUSES = 'OPEN,ACKNOWLEDGED';

/** One page of the list: its items and how many incidents match in all. */
export type IncidentPage = {
  readonly items: readonly IncidentSummary[];
  readonly total: number;
};

export type IncidentQuery = {
  /** `OPEN,ACKNOWLEDGED`, `RESOLVED`, or nothing for every status. */
  readonly status?: string;
  readonly projectId?: string;
  readonly monitorId?: string;
  readonly page?: number;
  readonly size: number;
};

/**
 * An active incident for the notice of a page. The list of incidents does not say who acknowledged
 * one, so `acknowledgedBy` comes from the incident itself: the name, `null` when that account no
 * longer exists, and `undefined` when it is not acknowledged or could not be read.
 */
export type ActiveIncident = {
  readonly incident: IncidentSummary;
  readonly acknowledgedBy: string | null | undefined;
};

export type ActiveIncidents = {
  readonly items: readonly ActiveIncident[];
  readonly total: number;
};

/** The endpoints of the incidents of an organization. */
@Injectable({ providedIn: 'root' })
export class IncidentApi {
  private readonly http = inject(HttpClient);

  async list(orgId: string, query: IncidentQuery): Promise<IncidentPage> {
    const params: Record<string, string> = {};
    if (query.status) params['status'] = query.status;
    if (query.projectId) params['projectId'] = query.projectId;
    if (query.monitorId) params['monitorId'] = query.monitorId;
    params['page'] = String(query.page ?? 0);
    params['size'] = String(query.size);
    const page = await firstValueFrom(
      this.http.get<Schemas['PageResponseIncidentSummaryResponse']>(
        `/api/v1/organizations/${encodeURIComponent(orgId)}/incidents`,
        { params },
      ),
    );
    const items = page.items ?? [];
    return { items, total: page.page?.totalElements ?? items.length };
  }

  /**
   * The active incidents of a project or of one monitor, at most `size`, with the name of whoever
   * acknowledged each one. Reading a name is best effort: if it fails the notice still shows.
   */
  async active(
    orgId: string,
    scope: { readonly projectId?: string; readonly monitorId?: string },
    size: number,
  ): Promise<ActiveIncidents> {
    const page = await this.list(orgId, { status: ACTIVE_STATUSES, ...scope, size });
    const items = await Promise.all(
      page.items.map(async (incident): Promise<ActiveIncident> => {
        if (incident.status !== 'ACKNOWLEDGED' || !incident.id) {
          return { incident, acknowledgedBy: undefined };
        }
        try {
          const full = await this.get(incident.id);
          return { incident, acknowledgedBy: full.acknowledgedBy?.displayName ?? null };
        } catch {
          return { incident, acknowledgedBy: undefined };
        }
      }),
    );
    return { items, total: page.total };
  }

  get(incidentId: string): Promise<Incident> {
    return firstValueFrom(this.http.get<Incident>(incidentUrl(incidentId)));
  }

  /** The note is optional; an empty one is not sent. */
  acknowledge(incidentId: string, note: string): Promise<Incident> {
    const text = note.trim();
    return firstValueFrom(
      this.http.post<Incident>(
        `${incidentUrl(incidentId)}/acknowledge`,
        text === '' ? null : { note: text },
      ),
    );
  }
}

function incidentUrl(incidentId: string): string {
  return `/api/v1/incidents/${encodeURIComponent(incidentId)}`;
}

import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { components } from '../../api/schema';
import { Versioned, versioned } from '../http/versioned';

type Schemas = components['schemas'];

export type Monitor = Schemas['MonitorResponse'];
export type MonitorStatus = NonNullable<Schemas['CurrentState']['status']>;
export type MonitorSummary = Schemas['MonitorSummaryResponse'];
export type CheckRecord = Schemas['CheckResponse'];
export type MonitorStats = Schemas['MonitorStatsResponse'];
export type CreateMonitorBody = Schemas['CreateMonitorRequest'];
export type UpdateMonitorBody = Schemas['UpdateMonitorRequest'];
export type StatsWindow = '24h' | '7d' | '30d';

/** The most monitors a list asks for: an organization has 50 at most. */
const LIST_SIZE = '100';

/** The endpoints of the monitors, their checks and their statistics. */
@Injectable({ providedIn: 'root' })
export class MonitoringApi {
  private readonly http = inject(HttpClient);

  summary(projectId: string): Promise<MonitorSummary> {
    return firstValueFrom(
      this.http.get<MonitorSummary>(`${projectUrl(projectId)}/monitors/summary`),
    );
  }

  async list(projectId: string, filters: { status?: string; q?: string }): Promise<Monitor[]> {
    const params: Record<string, string> = { size: LIST_SIZE };
    if (filters.status) params['status'] = filters.status;
    if (filters.q) params['q'] = filters.q;
    const page = await firstValueFrom(
      this.http.get<Schemas['PageResponseMonitorResponse']>(`${projectUrl(projectId)}/monitors`, {
        params,
      }),
    );
    return page.items ?? [];
  }

  get(monitorId: string): Promise<Versioned<Monitor>> {
    return versioned(this.http.get<Monitor>(monitorUrl(monitorId), { observe: 'response' }));
  }

  create(projectId: string, body: Partial<CreateMonitorBody>): Promise<Versioned<Monitor>> {
    return versioned(
      this.http.post<Monitor>(`${projectUrl(projectId)}/monitors`, body, { observe: 'response' }),
    );
  }

  update(
    monitorId: string,
    body: UpdateMonitorBody,
    etag: string | null,
  ): Promise<Versioned<Monitor>> {
    return versioned(
      this.http.patch<Monitor>(monitorUrl(monitorId), body, {
        observe: 'response',
        headers: etag ? { 'If-Match': etag } : {},
      }),
    );
  }

  pause(monitorId: string): Promise<Versioned<Monitor>> {
    return versioned(
      this.http.post<Monitor>(`${monitorUrl(monitorId)}/pause`, null, { observe: 'response' }),
    );
  }

  resume(monitorId: string): Promise<Versioned<Monitor>> {
    return versioned(
      this.http.post<Monitor>(`${monitorUrl(monitorId)}/resume`, null, { observe: 'response' }),
    );
  }

  async remove(monitorId: string): Promise<void> {
    await firstValueFrom(this.http.delete<void>(monitorUrl(monitorId)));
  }

  /** The latest checks, the newest first. */
  async checks(monitorId: string, limit: number): Promise<CheckRecord[]> {
    const page = await firstValueFrom(
      this.http.get<Schemas['CursorPageCheckResponse']>(`${monitorUrl(monitorId)}/checks`, {
        params: { limit: String(limit) },
      }),
    );
    return page.items ?? [];
  }

  stats(monitorId: string, window: StatsWindow): Promise<MonitorStats> {
    return firstValueFrom(
      this.http.get<MonitorStats>(`${monitorUrl(monitorId)}/stats`, { params: { window } }),
    );
  }
}

function monitorUrl(monitorId: string): string {
  return `/api/v1/monitors/${encodeURIComponent(monitorId)}`;
}

function projectUrl(projectId: string): string {
  return `/api/v1/projects/${encodeURIComponent(projectId)}`;
}

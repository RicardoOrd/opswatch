import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { components } from '../../api/schema';

type Schemas = components['schemas'];

export type AuditEntry = Schemas['AuditLogEntryResponse'];

/** What the page asks the API for: the filters already turned into what the API takes. */
export type AuditQuery = {
  readonly action?: string;
  readonly actorId?: string;
  /** An instant, inclusive. */
  readonly from?: string;
  /** An instant, exclusive. */
  readonly to?: string;
  readonly cursor?: string;
};

export const AUDIT_PAGE_SIZE = 50;

export type AuditPage = { readonly items: readonly AuditEntry[]; readonly nextCursor: string | null };

@Injectable({ providedIn: 'root' })
export class AuditApi {
  private readonly http = inject(HttpClient);

  async list(orgId: string, query: AuditQuery): Promise<AuditPage> {
    let params = new HttpParams().set('limit', String(AUDIT_PAGE_SIZE));
    for (const [name, value] of Object.entries(query)) {
      if (value) params = params.set(name, value);
    }
    const page = await firstValueFrom(
      this.http.get<Schemas['CursorPageAuditLogEntryResponse']>(
        `/api/v1/organizations/${encodeURIComponent(orgId)}/audit-log`,
        { params },
      ),
    );
    return { items: page.items ?? [], nextCursor: page.nextCursor ?? null };
  }
}

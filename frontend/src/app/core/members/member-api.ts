import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { components } from '../../api/schema';
import { Versioned, versioned } from '../http/versioned';
import { Role } from '../permissions/permissions';

type Schemas = components['schemas'];

export type Member = Schemas['MemberResponse'];
export type Invitation = Schemas['InvitationResponse'];
export type AcceptedInvitation = Schemas['AcceptedInvitationResponse'];

/** An organization has at most 50 members and invitations together, so one page lists them all. */
const LIST_SIZE = '100';

/** The endpoints of the members of an organization and of its invitations. */
@Injectable({ providedIn: 'root' })
export class MemberApi {
  private readonly http = inject(HttpClient);

  async list(orgId: string): Promise<Member[]> {
    const page = await firstValueFrom(
      this.http.get<Schemas['PageResponseMemberResponse']>(`${orgUrl(orgId)}/members`, {
        params: { size: LIST_SIZE },
      }),
    );
    return page.items ?? [];
  }

  /** `If-Match` carries the `version` of the member as the list gave it, as the `ETag` would. */
  changeRole(
    orgId: string,
    userId: string,
    role: Role,
    version: number | undefined,
  ): Promise<Versioned<Member>> {
    return versioned(
      this.http.patch<Member>(
        `${orgUrl(orgId)}/members/${encodeURIComponent(userId)}`,
        { role },
        {
          observe: 'response',
          headers: version === undefined ? {} : { 'If-Match': `"${version}"` },
        },
      ),
    );
  }

  /** Removes a member, or leaves the organization when `userId` is the signed-in user. */
  async remove(orgId: string, userId: string): Promise<void> {
    await firstValueFrom(
      this.http.delete<void>(`${orgUrl(orgId)}/members/${encodeURIComponent(userId)}`),
    );
  }

  async listInvitations(orgId: string): Promise<Invitation[]> {
    const page = await firstValueFrom(
      this.http.get<Schemas['PageResponseInvitationResponse']>(`${orgUrl(orgId)}/invitations`, {
        params: { size: LIST_SIZE },
      }),
    );
    return page.items ?? [];
  }

  invite(orgId: string, email: string, role: Role): Promise<Invitation> {
    return firstValueFrom(
      this.http.post<Invitation>(`${orgUrl(orgId)}/invitations`, { email, role }),
    );
  }

  async resend(invitationId: string): Promise<void> {
    await firstValueFrom(this.http.post<void>(`${invitationUrl(invitationId)}/resend`, {}));
  }

  async revoke(invitationId: string): Promise<void> {
    await firstValueFrom(this.http.delete<void>(invitationUrl(invitationId)));
  }

  accept(token: string): Promise<AcceptedInvitation> {
    return firstValueFrom(this.http.post<AcceptedInvitation>('/api/v1/invitations/accept', { token }));
  }
}

function orgUrl(orgId: string): string {
  return `/api/v1/organizations/${encodeURIComponent(orgId)}`;
}

function invitationUrl(invitationId: string): string {
  return `/api/v1/invitations/${encodeURIComponent(invitationId)}`;
}

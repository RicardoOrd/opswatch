import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { components } from '../../api/schema';
import { Versioned, versioned } from '../http/versioned';

type Schemas = components['schemas'];

export type Channel = Schemas['ChannelResponse'];
export type Delivery = Schemas['DeliveryResponse'];
export type CreateChannelBody = Schemas['CreateChannelRequest'];
export type UpdateChannelBody = Schemas['UpdateChannelRequest'];

/** An organization has at most 10 channels, so one page lists them all. */
const LIST_SIZE = '100';

/** One page of deliveries and how many there are in all. */
export type DeliveryPage = { readonly items: readonly Delivery[]; readonly total: number };

/** The endpoints of the notification channels of an organization, their deliveries and secrets. */
@Injectable({ providedIn: 'root' })
export class ChannelApi {
  private readonly http = inject(HttpClient);

  async list(orgId: string): Promise<Channel[]> {
    const page = await firstValueFrom(
      this.http.get<Schemas['PageResponseChannelResponse']>(
        `/api/v1/organizations/${encodeURIComponent(orgId)}/notification-channels`,
        { params: { size: LIST_SIZE } },
      ),
    );
    return page.items ?? [];
  }

  get(channelId: string): Promise<Versioned<Channel>> {
    return versioned(this.http.get<Channel>(channelUrl(channelId), { observe: 'response' }));
  }

  /** The answer of a webhook carries its `signingSecret`, once. */
  create(orgId: string, body: CreateChannelBody): Promise<Versioned<Channel>> {
    return versioned(
      this.http.post<Channel>(
        `/api/v1/organizations/${encodeURIComponent(orgId)}/notification-channels`,
        body,
        { observe: 'response' },
      ),
    );
  }

  update(
    channelId: string,
    body: UpdateChannelBody,
    etag: string | null,
  ): Promise<Versioned<Channel>> {
    return versioned(
      this.http.patch<Channel>(channelUrl(channelId), body, {
        observe: 'response',
        headers: etag ? { 'If-Match': etag } : {},
      }),
    );
  }

  async remove(channelId: string): Promise<void> {
    await firstValueFrom(this.http.delete<void>(channelUrl(channelId)));
  }

  async test(channelId: string): Promise<void> {
    await firstValueFrom(this.http.post<Delivery>(`${channelUrl(channelId)}/test`, null));
  }

  async resendConfirmations(channelId: string): Promise<void> {
    await firstValueFrom(this.http.post<void>(`${channelUrl(channelId)}/recipients/resend`, null));
  }

  /** The new `signingSecret` comes in the answer, once. */
  rotateSecret(channelId: string): Promise<Versioned<Channel>> {
    return versioned(
      this.http.post<Channel>(`${channelUrl(channelId)}/rotate-secret`, null, {
        observe: 'response',
      }),
    );
  }

  /** The deliveries, the newest first. */
  async deliveries(channelId: string, page: number, size: number): Promise<DeliveryPage> {
    const result = await firstValueFrom(
      this.http.get<Schemas['PageResponseDeliveryResponse']>(
        `${channelUrl(channelId)}/deliveries`,
        { params: { page: String(page), size: String(size) } },
      ),
    );
    const items = result.items ?? [];
    return { items, total: result.page?.totalElements ?? items.length };
  }
}

function channelUrl(channelId: string): string {
  return `/api/v1/notification-channels/${encodeURIComponent(channelId)}`;
}

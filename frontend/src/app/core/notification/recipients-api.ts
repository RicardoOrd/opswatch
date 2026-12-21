import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/**
 * The public endpoints of the recipients of an email channel. They need no session: the token that
 * came in the email is the credential. They answer `204` without a body.
 */
@Injectable({ providedIn: 'root' })
export class RecipientsApi {
  private readonly http = inject(HttpClient);

  async confirm(token: string): Promise<void> {
    await this.post('confirm', token);
  }

  async unsubscribe(token: string): Promise<void> {
    await this.post('unsubscribe', token);
  }

  async resubscribe(token: string): Promise<void> {
    await this.post('resubscribe', token);
  }

  private async post(action: string, token: string): Promise<void> {
    await firstValueFrom(
      this.http.post<void>(`/api/v1/notification-recipients/${action}`, { token }),
    );
  }
}

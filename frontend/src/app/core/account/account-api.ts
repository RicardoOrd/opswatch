import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { components } from '../../api/schema';
import { Versioned, versioned } from '../http/versioned';

type RegisterUserRequest = components['schemas']['RegisterUserRequest'];
export type Me = components['schemas']['UserResponse'];

/** The account endpoints: the public ones answer `202` or `204` without a body. */
@Injectable({ providedIn: 'root' })
export class AccountApi {
  private readonly http = inject(HttpClient);

  async register(request: RegisterUserRequest): Promise<void> {
    await firstValueFrom(this.http.post<void>('/api/v1/auth/register', request));
  }

  async verifyEmail(token: string): Promise<void> {
    await firstValueFrom(this.http.post<void>('/api/v1/auth/verify-email', { token }));
  }

  async resendVerification(email: string): Promise<void> {
    await firstValueFrom(this.http.post<void>('/api/v1/auth/verify-email/resend', { email }));
  }

  async requestPasswordReset(email: string): Promise<void> {
    await firstValueFrom(this.http.post<void>('/api/v1/auth/password-reset', { email }));
  }

  async confirmPasswordReset(token: string, newPassword: string): Promise<void> {
    await firstValueFrom(
      this.http.post<void>('/api/v1/auth/password-reset/confirm', { token, newPassword }),
    );
  }

  /** The account of the signed-in user, with the `ETag` for the `If-Match` of `updateProfile`. */
  getMe(): Promise<Versioned<Me>> {
    return versioned(this.http.get<Me>('/api/v1/me', { observe: 'response' }));
  }

  updateProfile(displayName: string, etag: string | null): Promise<Versioned<Me>> {
    return versioned(
      this.http.patch<Me>(
        '/api/v1/me',
        { displayName },
        { observe: 'response', headers: etag ? { 'If-Match': etag } : {} },
      ),
    );
  }

  /** `204`: the API revokes every refresh token of the user, this browser's included. */
  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await firstValueFrom(
      this.http.post<void>('/api/v1/me/password', { currentPassword, newPassword }),
    );
  }
}

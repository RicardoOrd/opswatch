import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { components } from '../../api/schema';

type RegisterUserRequest = components['schemas']['RegisterUserRequest'];

/** The public account endpoints. They answer `202` or `204` without a body. */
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
}

import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import type { components } from '../../api/schema';
import { withRefreshLock } from './refresh-lock';

type AccessTokenResponse = components['schemas']['AccessTokenResponse'];
type UserResponse = components['schemas']['UserResponse'];

export type UserProfile = {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
};

/** What the interceptor does after a `401`. */
export type Recovery = 'retry' | 'expired' | 'failed';

/**
 * The signed-in session. The access token lives only in this signal: never in `localStorage`,
 * `sessionStorage` or a cookie written by JavaScript. The refresh token is an HttpOnly cookie the
 * browser sends by itself to `/api/v1/auth`.
 */
@Injectable({ providedIn: 'root' })
export class SessionService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly token = signal<string | null>(null);
  private readonly profile = signal<UserProfile | null>(null);
  private inflight: Promise<boolean> | null = null;

  readonly accessToken = this.token.asReadonly();
  readonly user = this.profile.asReadonly();
  readonly authenticated = computed(() => this.token() !== null);

  /** At start-up: asks for a new access token with the cookie, and loads the account if it works. */
  async restore(): Promise<void> {
    try {
      if (await this.refresh()) {
        await this.loadProfile();
      }
    } catch {
      this.clearLocal();
    }
  }

  async login(email: string, password: string): Promise<void> {
    const body = await firstValueFrom(
      this.http.post<AccessTokenResponse>('/api/v1/auth/login', { email, password }),
    );
    if (!body.accessToken) {
      throw new Error('The login response has no access token.');
    }
    this.token.set(body.accessToken);
    try {
      await this.loadProfile();
    } catch (error) {
      this.clearLocal();
      throw error;
    }
  }

  /** Closes the session on the server (best effort), forgets it here and goes to the login page. */
  async logout(): Promise<void> {
    try {
      await firstValueFrom(this.http.post<void>('/api/v1/auth/logout', {}));
    } catch {
      // The cookie may already be gone or the server unreachable: the local session ends anyway.
    }
    this.clearLocal();
    await this.router.navigateByUrl('/login');
  }

  /**
   * One refresh at a time in this tab (everyone who asks while one runs shares its promise), and
   * one at a time across tabs (the Web Lock). `true` if there is a new access token, `false` if
   * the server said `401`; any other failure rejects.
   */
  refresh(): Promise<boolean> {
    this.inflight ??= this.runRefresh().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  /**
   * A request sent with `usedToken` got a `401`. If another request already replaced the token,
   * retry with that one. Otherwise refresh; when the server refuses, the session is over.
   */
  async recoverFrom401(usedToken: string): Promise<Recovery> {
    const current = this.token();
    if (current === null) {
      return 'failed';
    }
    if (current !== usedToken) {
      return 'retry';
    }
    let refreshed: boolean;
    try {
      refreshed = await this.refresh();
    } catch {
      return 'failed';
    }
    if (refreshed) {
      return 'retry';
    }
    this.expire();
    return 'expired';
  }

  /** The session is over without the user asking: forget it and go to `/login?returnUrl=…`. */
  expire(): void {
    if (this.token() === null) {
      return;
    }
    const here = this.router.url;
    this.clearLocal();
    void this.router.navigate(['/login'], {
      queryParams: here && here !== '/' ? { returnUrl: here } : {},
    });
  }

  clearLocal(): void {
    this.token.set(null);
    this.profile.set(null);
  }

  private runRefresh(): Promise<boolean> {
    return withRefreshLock(async () => {
      try {
        const body = await firstValueFrom(
          this.http.post<AccessTokenResponse>('/api/v1/auth/refresh', {}),
        );
        if (!body.accessToken) {
          return false;
        }
        this.token.set(body.accessToken);
        return true;
      } catch (error) {
        if (error instanceof HttpErrorResponse && error.status === 401) {
          return false;
        }
        throw error;
      }
    });
  }

  private async loadProfile(): Promise<void> {
    const me = await firstValueFrom(this.http.get<UserResponse>('/api/v1/me'));
    this.profile.set({
      id: me.id ?? '',
      email: me.email ?? '',
      displayName: me.displayName ?? '',
    });
  }
}

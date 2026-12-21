import { Injectable } from '@angular/core';

/**
 * The token of the invitation link the user opened, kept in memory only so that it survives the
 * trip to the login page and back (an internal navigation). It is never written to `localStorage`,
 * `sessionStorage`, the address or the state of the router, and a reload loses it.
 */
@Injectable({ providedIn: 'root' })
export class InvitationToken {
  private value: string | null = null;

  get token(): string | null {
    return this.value;
  }

  keep(token: string): void {
    this.value = token;
  }

  forget(): void {
    this.value = null;
  }
}

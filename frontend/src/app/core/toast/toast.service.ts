import { Injectable, signal } from '@angular/core';

export type Toast = { readonly id: number; readonly message: string };

/** How long a toast stays: enough to read one line, and the user can close it sooner. */
export const TOAST_MS = 6000;

/**
 * The short confirmations of an action («Monitor saved»). The shell holds the host that shows them
 * in a live region, so a toast outlives the page that raised it (a form that navigates away).
 */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private nextId = 0;
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();

  readonly toasts = signal<readonly Toast[]>([]);

  show(message: string): void {
    const id = this.nextId++;
    this.toasts.update((list) => [...list, { id, message }]);
    this.timers.set(
      id,
      setTimeout(() => this.dismiss(id), TOAST_MS),
    );
  }

  dismiss(id: number): void {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.toasts.update((list) => list.filter((toast) => toast.id !== id));
  }
}

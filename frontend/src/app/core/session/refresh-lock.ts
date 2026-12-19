/** Name of the Web Lock that serializes refreshes across tabs (ADR-004). */
export const REFRESH_LOCK_NAME = 'ow-refresh';

/**
 * Runs `task` while holding the refresh lock. Two refreshes at once with the same cookie make the
 * server see a reused token and close the session, so every tab takes turns. Without
 * `navigator.locks` (old browsers, some privacy modes) it just runs: the in-tab promise in
 * `SessionService` still keeps one refresh per tab.
 */
export async function withRefreshLock<T>(task: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks || typeof locks.request !== 'function') {
    return task();
  }
  return locks.request(REFRESH_LOCK_NAME, task);
}

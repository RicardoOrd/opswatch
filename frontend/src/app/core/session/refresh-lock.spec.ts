import { afterEach, describe, expect, it, vi } from 'vitest';
import { REFRESH_LOCK_NAME, withRefreshLock } from './refresh-lock';

describe('withRefreshLock', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('runs the task inside navigator.locks.request("ow-refresh")', async () => {
    const request = vi.fn(async (_name: string, task: () => Promise<unknown>) => task());
    vi.stubGlobal('navigator', { locks: { request } });

    const result = await withRefreshLock(async () => 42);

    expect(result).toBe(42);
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0]?.[0]).toBe(REFRESH_LOCK_NAME);
    expect(REFRESH_LOCK_NAME).toBe('ow-refresh');
  });

  it('runs the task without a lock when navigator.locks does not exist', async () => {
    vi.stubGlobal('navigator', {});

    await expect(withRefreshLock(async () => 'ok')).resolves.toBe('ok');
  });

  it('passes the failure of the task through', async () => {
    vi.stubGlobal('navigator', {});

    await expect(
      withRefreshLock(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
  });
});

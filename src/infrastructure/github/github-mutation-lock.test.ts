import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const records = new Map<string, { id: string; owner: string; expiresAt: number }>();
  let transactionTail: Promise<void> = Promise.resolve();
  const mutationLocks = {
    get: vi.fn(async (id: string) => records.get(id)),
    put: vi.fn(async (record: { id: string; owner: string; expiresAt: number }) => {
      records.set(record.id, record);
    }),
    delete: vi.fn(async (id: string) => {
      records.delete(id);
    }),
  };
  const database = {
    assertSessionOpen: vi.fn(),
    mutationLocks,
    transaction: vi.fn(async (_mode: string, _table: unknown, callback: (transaction: object) => Promise<unknown>) => {
      const previous = transactionTail;
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      transactionTail = previous.then(() => gate);
      await previous;
      try {
        return await callback({});
      } finally {
        release();
      }
    }),
  };
  return { records, database };
});

vi.mock('../storage/database', () => ({ database: mocks.database }));

import { withCrossTabLock } from './github-mutation-lock';

describe('withCrossTabLock IndexedDB fallback', () => {
  beforeEach(() => {
    mocks.records.clear();
    mocks.database.assertSessionOpen.mockReset();
    vi.stubGlobal('navigator', {});
  });

  afterEach(() => vi.unstubAllGlobals());

  it('serializes independent tabs through the shared lease record', async () => {
    let active = 0;
    let maximumActive = 0;
    const operation = () => withCrossTabLock('repo:branch', async () => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise(resolve => setTimeout(resolve, 30));
      active -= 1;
    });

    await Promise.all([operation(), operation()]);

    expect(maximumActive).toBe(1);
    expect(mocks.records.has('repo:branch')).toBe(false);
  });

  it('allows independent repository or branch locks to proceed concurrently', async () => {
    let releaseFirst!: () => void;
    let markFirstStarted!: () => void;
    const firstStarted = new Promise<void>(resolve => { markFirstStarted = resolve; });
    const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; });

    const first = withCrossTabLock('repo-a:main', async () => {
      markFirstStarted();
      await firstGate;
    });
    await firstStarted;

    let secondEntered = false;
    await withCrossTabLock('repo-b:main', async () => {
      secondEntered = true;
    });

    expect(secondEntered).toBe(true);
    releaseFirst();
    await first;
  });

  it('recovers an expired lease left by a crashed tab', async () => {
    mocks.records.set('stale-lock', { id: 'stale-lock', owner: 'dead-tab', expiresAt: Date.now() - 1 });
    let acquired = false;

    await withCrossTabLock('stale-lock', async () => {
      acquired = true;
    });

    expect(acquired).toBe(true);
    expect(mocks.records.has('stale-lock')).toBe(false);
  });

  it('rejects new lock operations after the workspace session is closed', async () => {
    vi.mocked(mocks.database.assertSessionOpen).mockImplementation(() => {
      throw new Error('GitNotes session is closing. This operation was rejected.');
    });

    await expect(withCrossTabLock('closed-session', async () => undefined))
      .rejects.toThrow('GitNotes session is closing.');
    expect(mocks.records.has('closed-session')).toBe(false);
  });

  it('rejects when the IndexedDB lease is lost during an operation', async () => {
    vi.useFakeTimers();
    let finishOperation!: () => void;
    let markStarted!: () => void;
    const started = new Promise<void>(resolve => { markStarted = resolve; });
    const operationFinished = new Promise<void>(resolve => { finishOperation = resolve; });

    const pending = withCrossTabLock('lease-loss', async () => {
      markStarted();
      await operationFinished;
    });
    await started;

    mocks.records.set('lease-loss', {
      id: 'lease-loss',
      owner: 'replacement-owner',
      expiresAt: Date.now() + 60_000,
    });
    await vi.advanceTimersByTimeAsync(60_000);
    finishOperation();

    await expect(pending).rejects.toThrow('GitHub mutation lock was lost');
    expect(mocks.records.get('lease-loss')?.owner).toBe('replacement-owner');
    vi.useRealTimers();
  });

  it('releases its own lease when the protected operation fails', async () => {
    await expect(withCrossTabLock('operation-error', async () => {
      throw new Error('simulated mutation failure');
    })).rejects.toThrow('simulated mutation failure');

    expect(mocks.records.has('operation-error')).toBe(false);
  });

  it('uses the native Web Locks API when it is available', async () => {
    const request = vi.fn(async (_name: string, _options: unknown, callback: () => Promise<string>) => callback());
    vi.stubGlobal('navigator', { locks: { request } });

    await expect(withCrossTabLock('native-lock', async () => 'locked')).resolves.toBe('locked');
    expect(request).toHaveBeenCalledWith('native-lock', { mode: 'exclusive' }, expect.any(Function));
  });
});

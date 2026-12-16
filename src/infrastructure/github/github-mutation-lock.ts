import { database } from '../storage/database';

const LEASE_DURATION_MS = 5 * 60_000;
const LEASE_RENEW_INTERVAL_MS = 60_000;
const LOCK_POLL_INTERVAL_MS = 50;

function createLockOwnerId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function waitForLockRetry(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, LOCK_POLL_INTERVAL_MS));
}

async function tryAcquireLock(name: string, owner: string): Promise<boolean> {
  return database.transaction('rw', database.mutationLocks, async () => {
    const existing = await database.mutationLocks.get(name);
    if (existing && existing.expiresAt > Date.now() && existing.owner !== owner) return false;
    await database.mutationLocks.put({ id: name, owner, expiresAt: Date.now() + LEASE_DURATION_MS });
    return true;
  });
}

async function renewLock(name: string, owner: string): Promise<boolean> {
  return database.transaction('rw', database.mutationLocks, async () => {
    const existing = await database.mutationLocks.get(name);
    if (!existing || existing.owner !== owner) return false;
    await database.mutationLocks.put({ ...existing, expiresAt: Date.now() + LEASE_DURATION_MS });
    return true;
  });
}

async function releaseLock(name: string, owner: string): Promise<void> {
  await database.transaction('rw', database.mutationLocks, async () => {
    const existing = await database.mutationLocks.get(name);
    if (existing?.owner === owner) await database.mutationLocks.delete(name);
  });
}

/**
 * Cross-tab exclusive lock. Web Locks is preferred; older/unsupported browsers
 * use an atomic IndexedDB lease. The lease is renewed while a long operation is
 * active and expires after a crashed tab stops renewing it.
 */
export async function withCrossTabLock<T>(name: string, operation: () => Promise<T>): Promise<T> {
  database.assertSessionOpen();
  const guardedOperation = async () => {
    database.assertSessionOpen();
    return operation();
  };
  const lockManager = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (lockManager?.request) {
    return lockManager.request(name, { mode: 'exclusive' }, guardedOperation);
  }

  const owner = createLockOwnerId();
  while (!(await tryAcquireLock(name, owner))) await waitForLockRetry();

  let leaseLost = false;
  const heartbeat = setInterval(() => {
    void renewLock(name, owner).then(owned => {
      if (!owned) leaseLost = true;
    }).catch(() => {
      leaseLost = true;
    });
  }, LEASE_RENEW_INTERVAL_MS);

  try {
    const result = await guardedOperation();
    if (leaseLost) throw new Error('GitHub mutation lock was lost while the operation was running.');
    return result;
  } finally {
    clearInterval(heartbeat);
    await releaseLock(name, owner).catch(() => undefined);
  }
}

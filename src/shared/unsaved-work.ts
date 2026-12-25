/**
 * Bridge between App (which owns dirty state) and main.tsx (which owns the
 * service-worker update reload and the dead-token redirect). Work that exists
 * only in memory — dirty notes not yet autosaved, dirty binary viewers,
 * paused stale-window conflicts — must survive those two events or stop them.
 */
export interface UnsavedWorkHandler {
  hasUnsaved(): boolean;
  /** Persist everything locally; rejects when something could not be saved. */
  flushLocal(): Promise<void>;
}

let handler: UnsavedWorkHandler | null = null;
let allowUnload = false;
const updateDeferredListeners = new Set<() => void>();
const sessionFlushFailedListeners = new Set<() => void>();

export const SESSION_ENDED_NOTICE_KEY = 'gitnotes-session-ended-notice';

export function registerUnsavedWork(next: UnsavedWorkHandler): () => void {
  handler = next;
  return () => { if (handler === next) handler = null; };
}

export function hasUnsavedWork(): boolean {
  return handler?.hasUnsaved() ?? false;
}

export async function flushUnsavedWork(timeoutMs = 8000): Promise<void> {
  if (!handler) return;
  await Promise.race([
    handler.flushLocal(),
    new Promise<never>((_resolve, reject) => {
      window.setTimeout(() => reject(new Error('flush-timeout')), timeoutMs);
    }),
  ]);
}

/** One deliberate navigation (logout, dead-token redirect) skips beforeunload. */
export function allowUnloadOnce(): void {
  allowUnload = true;
}

export function consumeAllowUnload(): boolean {
  const allowed = allowUnload;
  allowUnload = false;
  return allowed;
}

export function onServiceWorkerUpdateDeferred(listener: () => void): () => void {
  updateDeferredListeners.add(listener);
  return () => { updateDeferredListeners.delete(listener); };
}

export function notifyServiceWorkerUpdateDeferred(): void {
  updateDeferredListeners.forEach(listener => listener());
}

export function onSessionFlushFailed(listener: () => void): () => void {
  sessionFlushFailedListeners.add(listener);
  return () => { sessionFlushFailedListeners.delete(listener); };
}

export function notifySessionFlushFailed(): void {
  sessionFlushFailedListeners.forEach(listener => listener());
}

export interface UndoQueueEntry {
  id: string;
  message: string;
  workspaceId: string;
  expiresAt: number;
  undo: () => Promise<void>;
}

export const UNDO_QUEUE_LIMIT = 10;
export const UNDO_WINDOW_MS = 60_000;

/**
 * Bounded undo stack: a newer action never evicts the undo of an older one
 * until the stated limit/window. Entries are newest-first for display.
 */
export function pushUndoEntry(
  entries: UndoQueueEntry[],
  entry: UndoQueueEntry,
  now = Date.now(),
): UndoQueueEntry[] {
  return [entry, ...entries.filter(item => item.expiresAt > now)].slice(0, UNDO_QUEUE_LIMIT);
}

export function pruneUndoEntries(entries: UndoQueueEntry[], now = Date.now()): UndoQueueEntry[] {
  return entries.filter(entry => entry.expiresAt > now);
}

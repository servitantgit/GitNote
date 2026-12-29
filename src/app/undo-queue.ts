export interface UndoQueueEntry {
  id: string;
  message: string;
  workspaceId: string;
  /** Workspace paths the action touched, so a commit can retire exactly its notices. */
  paths?: string[];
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

/**
 * Retire undo notices after a successful GitHub commit: from then on the
 * commit history/revert is the undo, and a hanging notice reads as
 * unfinished work. Without `paths` the whole workspace is cleared (Working
 * Tree commit); with `paths` only notices touching those paths go
 * (single-file commit), so undo of still-uncommitted deletions survives.
 * Other workspaces are never touched.
 */
export function clearUndoEntries(
  entries: UndoQueueEntry[],
  workspaceId: string,
  paths?: string[],
): UndoQueueEntry[] {
  if (!paths) return entries.filter(entry => entry.workspaceId !== workspaceId);
  const committed = new Set(paths);
  return entries.filter(entry => entry.workspaceId !== workspaceId
    || !(entry.paths ?? []).some(path => committed.has(path)));
}

export function pruneUndoEntries(entries: UndoQueueEntry[], now = Date.now()): UndoQueueEntry[] {
  return entries.filter(entry => entry.expiresAt > now);
}

import { describe, expect, it, vi } from 'vitest';
import { pruneUndoEntries, pushUndoEntry, UNDO_QUEUE_LIMIT, type UndoQueueEntry } from './undo-queue';

const entry = (id: string, expiresAt: number): UndoQueueEntry => ({
  id, message: id, workspaceId: 'repo-1', expiresAt, undo: vi.fn().mockResolvedValue(undefined),
});

describe('undo queue', () => {
  it('keeps sequential actions independently undoable, newest first', () => {
    let entries: UndoQueueEntry[] = [];
    entries = pushUndoEntry(entries, entry('first delete', 10_000), 0);
    entries = pushUndoEntry(entries, entry('second delete', 10_000), 0);
    entries = pushUndoEntry(entries, entry('move', 10_000), 0);
    expect(entries.map(item => item.id)).toEqual(['move', 'second delete', 'first delete']);
  });

  it('prunes only expired entries and bounds the stack', () => {
    let entries = [entry('expired', 5), entry('alive', 50)];
    entries = pushUndoEntry(entries, entry('new', 60), 10);
    expect(entries.map(item => item.id)).toEqual(['new', 'alive']);
    expect(pruneUndoEntries(entries, 55).map(item => item.id)).toEqual(['new']);

    let bounded: UndoQueueEntry[] = [];
    for (let index = 0; index < UNDO_QUEUE_LIMIT + 3; index += 1) {
      bounded = pushUndoEntry(bounded, entry(String(index), 1000), 0);
    }
    expect(bounded).toHaveLength(UNDO_QUEUE_LIMIT);
    expect(bounded[0].id).toBe(String(UNDO_QUEUE_LIMIT + 2));
  });
});

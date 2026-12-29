import { describe, expect, it } from 'vitest';
import {
  documentVersionOf,
  StaleDocumentWriteError,
  type BinaryDocumentRecord,
  type DocumentRecord,
} from '../../core/domain/document-source';
import { LocalIndexedDbBinaryDocumentSource, LocalIndexedDbDocumentSource } from './local-document-source';
import type { GitNotesDatabase } from './database';

function fakeTable<T extends { id: string }>(rows: Map<string, T>) {
  return {
    get: async (id: string) => {
      const row = rows.get(id);
      return row ? { ...row } : undefined;
    },
    put: async (row: T) => { rows.set(row.id, { ...row }); return row.id; },
    add: async (row: T) => { rows.set(row.id, { ...row }); return row.id; },
    delete: async (id: string) => { rows.delete(id); },
    orderBy: () => ({ reverse: () => ({ toArray: async () => [...rows.values()] }) }),
    where: () => ({ equals: () => ({ primaryKeys: async () => [] }) }),
    bulkDelete: async () => undefined,
  };
}

function fakeDatabase(notes: DocumentRecord[], binaries: BinaryDocumentRecord[] = []) {
  const noteRows = new Map(notes.map(note => [note.id, { ...note }]));
  const binaryRows = new Map(binaries.map(doc => [doc.id, { ...doc }]));
  const db = {
    notes: fakeTable(noteRows),
    binaryDocuments: fakeTable(binaryRows),
    noteAttachments: fakeTable(new Map()),
    transaction: async (...args: unknown[]) => {
      const callback = args.at(-1) as () => Promise<unknown>;
      return callback();
    },
  };
  return { db: db as unknown as GitNotesDatabase, noteRows, binaryRows };
}

const baseNote: DocumentRecord = {
  id: 'note-1',
  repositoryId: 'repo-1',
  title: 'Note',
  path: 'note.md',
  baseSha: 'sha-old',
  syncState: 'clean',
  createdAt: 1,
  updatedAt: 10,
  content: 'original',
};

describe('LocalIndexedDbDocumentSource compare-and-swap', () => {
  it('writes content, keeps the title equal to the file name, and returns the new version', async () => {
    const { db, noteRows } = fakeDatabase([baseNote]);
    const source = new LocalIndexedDbDocumentSource(db);
    const result = await source.writeNote('note-1', { content: 'mine', title: 'Mine' }, documentVersionOf(baseNote));
    expect(noteRows.get('note-1')).toMatchObject({ content: 'mine', title: 'note', baseSha: 'sha-old', syncState: 'dirty' });
    expect(result.version.updatedAt).toBeGreaterThan(10);
    expect(result.version.baseSha).toBe('sha-old');
  });

  it('returns to clean when the caller verified content equals the baseline', async () => {
    const dirty = { ...baseNote, content: 'originalx', syncState: 'dirty' as const, updatedAt: 11 };
    const { db, noteRows } = fakeDatabase([dirty]);
    const source = new LocalIndexedDbDocumentSource(db);
    const result = await source.writeNote('note-1',
      { content: 'original', cleanBaseline: true }, documentVersionOf(dirty));
    expect(noteRows.get('note-1')).toMatchObject({ content: 'original', baseSha: 'sha-old', syncState: 'clean' });
    expect(result.version.syncState).toBe('clean');
  });

  it('never clears conflict through a clean-baseline write', async () => {
    const conflict = { ...baseNote, content: 'originalx', syncState: 'conflict' as const, updatedAt: 11 };
    const { db, noteRows } = fakeDatabase([conflict]);
    const source = new LocalIndexedDbDocumentSource(db);
    await source.writeNote('note-1',
      { content: 'original', cleanBaseline: true }, documentVersionOf(conflict));
    expect(noteRows.get('note-1')).toMatchObject({ content: 'original', syncState: 'conflict' });
  });

  it('rejects a stale window without touching content or rolling back baseSha', async () => {
    // Another window edited and committed: newer content, new baseline, clean.
    const committed = { ...baseNote, content: 'newer', baseSha: 'sha-new', syncState: 'clean' as const, updatedAt: 20 };
    const { db, noteRows } = fakeDatabase([committed]);
    const source = new LocalIndexedDbDocumentSource(db);
    const error = await source.writeNote('note-1', { content: 'stale overwrite' }, documentVersionOf(baseNote))
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StaleDocumentWriteError);
    expect((error as StaleDocumentWriteError).current).toMatchObject({ content: 'newer', baseSha: 'sha-new' });
    expect(noteRows.get('note-1')).toEqual(committed);
  });

  it('catches a commit in another window even when updatedAt did not move', async () => {
    const committed = { ...baseNote, baseSha: 'sha-new', syncState: 'clean' as const };
    const { db } = fakeDatabase([committed]);
    const source = new LocalIndexedDbDocumentSource(db);
    await expect(source.write('note-1', 'stale', documentVersionOf(baseNote)))
      .rejects.toBeInstanceOf(StaleDocumentWriteError);
  });

  it('force-writing against the current version preserves the new baseline', async () => {
    const committed = { ...baseNote, content: 'newer', baseSha: 'sha-new', syncState: 'clean' as const, updatedAt: 20 };
    const { db, noteRows } = fakeDatabase([committed]);
    const source = new LocalIndexedDbDocumentSource(db);
    await source.writeNote('note-1', { content: 'mine wins' }, documentVersionOf(committed));
    expect(noteRows.get('note-1')).toMatchObject({ content: 'mine wins', baseSha: 'sha-new', syncState: 'dirty' });
  });

  it('reports a document deleted in another window with current = null', async () => {
    const { db } = fakeDatabase([]);
    const source = new LocalIndexedDbDocumentSource(db);
    const error = await source.write('note-1', 'mine', documentVersionOf(baseNote))
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StaleDocumentWriteError);
    expect((error as StaleDocumentWriteError).current).toBeNull();
  });
});

describe('LocalIndexedDbBinaryDocumentSource compare-and-swap', () => {
  const baseBinary: BinaryDocumentRecord = {
    id: 'bin-1',
    repositoryId: 'repo-1',
    title: 'data.txt',
    path: 'data.txt',
    baseSha: 'sha-old',
    syncState: 'clean',
    createdAt: 1,
    updatedAt: 10,
    content: new Blob(['original']),
    mediaType: 'text/plain',
    size: 8,
  };

  it('rejects stale binary content and keeps the newer stored blob', async () => {
    const newer = { ...baseBinary, content: new Blob(['newer']), size: 5, updatedAt: 20, syncState: 'dirty' as const };
    const { db, binaryRows } = fakeDatabase([], [newer]);
    const source = new LocalIndexedDbBinaryDocumentSource(db);
    await expect(source.write('bin-1', new Blob(['stale']), documentVersionOf(baseBinary)))
      .rejects.toBeInstanceOf(StaleDocumentWriteError);
    expect(binaryRows.get('bin-1')!.size).toBe(5);
  });

  it('writes against the current version and bumps updatedAt monotonically', async () => {
    const { db, binaryRows } = fakeDatabase([], [baseBinary]);
    const source = new LocalIndexedDbBinaryDocumentSource(db);
    const result = await source.write('bin-1', new Blob(['mine']), documentVersionOf(baseBinary));
    expect(binaryRows.get('bin-1')!.size).toBe(4);
    expect(result.version.updatedAt).toBeGreaterThan(10);
    expect(binaryRows.get('bin-1')).toMatchObject({ baseSha: 'sha-old', syncState: 'dirty' });
  });
});

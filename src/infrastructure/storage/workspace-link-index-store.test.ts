import { beforeEach, describe, expect, it, vi } from 'vitest';

const { records, databaseMock } = vi.hoisted(() => {
  const names = ['notes', 'remoteManifests', 'workspaceLinkIndex', 'workspaceLinkDependencies', 'workspaceLinkIndexVersions'];
  const records = Object.fromEntries(names.map(name => [name, new Map<string, Record<string, any>>()])) as
    Record<string, Map<string, Record<string, any>>>;
  const matches = (record: Record<string, any>, index: string, value: unknown): boolean => {
    if (index === 'repositoryId') return record.repositoryId === value;
    if (index === '[repositoryId+branch]') return Array.isArray(value)
      && record.repositoryId === value[0] && record.branch === value[1];
    if (index === '[repositoryId+branch+sourcePath]') return Array.isArray(value)
      && record.repositoryId === value[0] && record.branch === value[1] && record.sourcePath === value[2];
    if (index === '[repositoryId+branch+targetPath]') return Array.isArray(value)
      && record.repositoryId === value[0] && record.branch === value[1] && record.targetPath === value[2];
    return false;
  };
  const makeTable = (name: string) => {
    const tableRecords = records[name];
    return {
      where: vi.fn((index: string) => ({
        equals: vi.fn((value: unknown) => ({
          toArray: vi.fn(async () => [...tableRecords.values()].filter(record => matches(record, index, value))),
          delete: vi.fn(async () => {
            [...tableRecords.values()].filter(record => matches(record, index, value))
              .forEach(record => tableRecords.delete(String(record.id)));
          }),
        })),
      })),
      put: vi.fn(async (record: Record<string, any>) => { tableRecords.set(String(record.id), record); }),
      get: vi.fn(async (id: string) => tableRecords.get(id)),
      delete: vi.fn(async (id: string) => { tableRecords.delete(id); }),
      bulkPut: vi.fn(async (items: Record<string, any>[]) => {
        items.forEach(item => tableRecords.set(String(item.id), item));
      }),
    };
  };
  const tables = Object.fromEntries(names.map(name => [name, makeTable(name)]));
  let depth = 0;
  const databaseMock = {
    ...tables,
    transaction: vi.fn(async (_mode: string, ...args: unknown[]) => {
      const callback = args.at(-1) as () => Promise<unknown>;
      if (depth > 0) return callback();
      const snapshot = Object.fromEntries(names.map(name => [
        name, new Map([...records[name]].map(([key, value]) => [key, { ...value }])),
      ]));
      depth += 1;
      try {
        return await callback();
      } catch (error) {
        for (const name of names) {
          records[name].clear();
          for (const [key, value] of snapshot[name]) records[name].set(key, value);
        }
        throw error;
      } finally {
        depth -= 1;
      }
    }),
  };
  return { records, databaseMock };
});
vi.mock('./database', () => ({ database: databaseMock }));

import {
  ensureLocalWorkspaceMarkdownIndex,
  findIndexedWorkspaceMarkdownDependents,
  indexWorkspaceMarkdownNote,
} from './workspace-link-index-store';

const repositoryId = 'local-workspace';
const versionId = JSON.stringify([repositoryId, 'local']);
const indexId = (path: string) => JSON.stringify([repositoryId, 'local', path]);

function seedNote(id: string, path: string, content: string) {
  records.notes.set(id, {
    id, repositoryId, path, content, title: path, updatedAt: 1, syncState: 'local',
  });
}

describe('local workspace link index stale detection', () => {
  beforeEach(() => {
    Object.values(records).forEach(table => table.clear());
    vi.clearAllMocks();
  });

  it('builds a legacy index once and does not rebuild after ordinary saves', async () => {
    seedNote('a', 'a.md', '[photo](photo.png)');
    await ensureLocalWorkspaceMarkdownIndex(repositoryId);
    expect(records.workspaceLinkIndexVersions.get(versionId)).toMatchObject({
      status: 'ready', generation: 1,
    });
    const indexedAt = records.workspaceLinkIndex.get(indexId('a.md'))!.indexedAt;

    // Ordinary save through the centralized path: index + generation move together.
    seedNote('a', 'a.md', '[other](other.png)');
    await indexWorkspaceMarkdownNote({
      repositoryId, path: 'a.md', content: '[other](other.png)', updatedAt: 2,
    });
    expect(records.workspaceLinkIndexVersions.get(versionId)!.generation).toBe(2);

    await ensureLocalWorkspaceMarkdownIndex(repositoryId);
    expect(records.workspaceLinkIndexVersions.get(versionId)!.generation).toBe(2);
    expect(records.workspaceLinkIndex.get(indexId('a.md'))!.targets).toEqual(['other.png']);
    expect(indexedAt).toBeTypeOf('number');
  });

  it('repairs a direct-put note that has no index entry', async () => {
    seedNote('a', 'a.md', '[photo](photo.png)');
    await ensureLocalWorkspaceMarkdownIndex(repositoryId);

    // Bypass: new note written straight to the notes table.
    seedNote('b', 'b.md', '[photo](photo.png)');
    await ensureLocalWorkspaceMarkdownIndex(repositoryId);

    expect(records.workspaceLinkIndex.get(indexId('b.md'))!.targets).toEqual(['photo.png']);
    expect(await findIndexedWorkspaceMarkdownDependents(
      repositoryId, 'local', new Map([['photo.png', 'media/photo.png']]),
    )).toEqual(['a.md', 'b.md']);
  });

  it('repairs a direct-put content change without a record-count change', async () => {
    seedNote('a', 'a.md', '[photo](photo.png)');
    seedNote('b', 'b.md', '[doc](doc.pdf)');
    await ensureLocalWorkspaceMarkdownIndex(repositoryId);
    const untouchedIndexedAt = records.workspaceLinkIndex.get(indexId('b.md'))!.indexedAt;
    const generationBefore = records.workspaceLinkIndexVersions.get(versionId)!.generation;

    // Bypass: same note, same count, same generation — only content changed.
    seedNote('a', 'a.md', '[doc](doc.pdf)');
    await ensureLocalWorkspaceMarkdownIndex(repositoryId);

    expect(records.workspaceLinkIndex.get(indexId('a.md'))!.targets).toEqual(['doc.pdf']);
    expect(await findIndexedWorkspaceMarkdownDependents(
      repositoryId, 'local', new Map([['photo.png', 'media/photo.png']]),
    )).toEqual([]);
    // Targeted repair: the untouched entry was not rebuilt, generation moved once.
    expect(records.workspaceLinkIndex.get(indexId('b.md'))!.indexedAt).toBe(untouchedIndexedAt);
    expect(records.workspaceLinkIndexVersions.get(versionId)!.generation)
      .toBe(generationBefore + 1);
  });

  it('removes index entries for notes deleted by a direct write', async () => {
    seedNote('a', 'a.md', '[photo](photo.png)');
    await ensureLocalWorkspaceMarkdownIndex(repositoryId);
    records.notes.delete('a');
    await ensureLocalWorkspaceMarkdownIndex(repositoryId);
    expect(records.workspaceLinkIndex.size).toBe(0);
    expect(records.workspaceLinkDependencies.size).toBe(0);
  });
});

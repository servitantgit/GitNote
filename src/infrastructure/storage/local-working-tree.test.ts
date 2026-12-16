import { beforeEach, describe, expect, it, vi } from 'vitest';

const { records, databaseMock } = vi.hoisted(() => {
  const records = {
    remoteFiles: new Map<string, Record<string, unknown>>(),
    notes: new Map<string, Record<string, unknown>>(),
    binaryDocuments: new Map<string, Record<string, unknown>>(),
    remotePathOperations: new Map<string, Record<string, unknown>>(),
  };
  const byRepository = (table: Map<string, Record<string, unknown>>) => ({
    where: vi.fn(() => ({
      equals: vi.fn((repositoryId: string) => ({
        toArray: vi.fn(async () => [...table.values()].filter(record => record.repositoryId === repositoryId)),
      })),
    })),
  });
  const databaseMock = {
    remoteFiles: byRepository(records.remoteFiles),
    notes: byRepository(records.notes),
    binaryDocuments: byRepository(records.binaryDocuments),
    remotePathOperations: byRepository(records.remotePathOperations),
  };
  return { records, databaseMock };
});
vi.mock('./database', () => ({ database: databaseMock }));

import { readWorkingTree } from './local-working-tree';

describe('readWorkingTree remote-only changes', () => {
  beforeEach(() => {
    Object.values(records).forEach(table => table.clear());
  });

  it('includes remote-only moves and deletions alongside materialized document changes', async () => {
    const repositoryId = 'github:owner/repo#main';
    records.remotePathOperations.set('move-a', {
      id: 'move-a', repositoryId, sourcePath: 'docs/readme.md', currentPath: 'Archive/readme.md',
      sha: 'readme-blob', mode: '100755', size: 12, kind: 'note', updatedAt: 1,
    });
    records.remotePathOperations.set('delete-b', {
      id: 'delete-b', repositoryId, sourcePath: 'assets/archive.zip', currentPath: null,
      sha: 'archive-blob', mode: '100644', size: 20, kind: 'binary', updatedAt: 2,
    });

    const changes = await readWorkingTree(repositoryId, []);

    expect(changes).toEqual([
      {
        id: 'remote-path:move-a', kind: 'renamed', documentKind: 'note',
        path: 'Archive/readme.md', previousPath: 'docs/readme.md',
        baseSha: 'readme-blob', baseMode: '100755', remoteOnly: true,
      },
      {
        id: 'remote-path:delete-b', kind: 'deleted', documentKind: 'binary',
        path: 'assets/archive.zip', baseSha: 'archive-blob', baseMode: '100644', remoteOnly: true,
      },
    ]);
  });

  it('does not include path operations belonging to another branch workspace', async () => {
    records.remotePathOperations.set('other-branch', {
      id: 'other-branch', repositoryId: 'github:owner/repo#develop',
      sourcePath: 'docs/readme.md', currentPath: 'Archive/readme.md',
      sha: 'readme-blob', mode: '100644', size: 12, kind: 'note', updatedAt: 1,
    });

    expect(await readWorkingTree('github:owner/repo#main', [])).toEqual([]);
  });
});

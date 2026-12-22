import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkingTreeChange } from '../../core/domain/working-tree';

const { records, databaseMock, fileSystemMock, indexMock } = vi.hoisted(() => {
  const records = {
    fileNodes: new Map<string, Record<string, unknown>>(),
    notes: new Map<string, Record<string, unknown>>(),
    binaryDocuments: new Map<string, Record<string, unknown>>(),
    remotePathOperations: new Map<string, Record<string, unknown>>(),
  };
  const table = (map: Map<string, Record<string, unknown>>) => ({
    where: vi.fn(() => ({
      equals: vi.fn((repositoryId: string) => ({
        toArray: vi.fn(async () => [...map.values()].filter(record => record.repositoryId === repositoryId)),
      })),
    })),
    get: vi.fn(async (id: string) => map.get(id)),
    add: vi.fn(async (record: Record<string, unknown>) => { map.set(record.id as string, record); }),
    put: vi.fn(async (record: Record<string, unknown>) => { map.set(record.id as string, record); }),
    delete: vi.fn(async (id: string) => { map.delete(id); }),
  });
  const databaseMock = {
    fileNodes: table(records.fileNodes),
    notes: table(records.notes),
    binaryDocuments: table(records.binaryDocuments),
    remotePathOperations: table(records.remotePathOperations),
    transaction: vi.fn(async (...args: unknown[]) => {
      const callback = args.at(-1) as () => Promise<unknown>;
      return callback();
    }),
  };
  const fileSystemMock = {
    remove: vi.fn(async () => undefined),
    move: vi.fn(async () => ({ updatedNotePaths: [] as string[] })),
    rename: vi.fn(async () => ({ updatedNotePaths: [] as string[] })),
  };
  const indexMock = vi.fn(async () => true);
  return { records, databaseMock, fileSystemMock, indexMock };
});

vi.mock('./database', () => ({ database: databaseMock }));
vi.mock('./local-workspace-file-system', () => ({ workspaceFileSystem: fileSystemMock }));
vi.mock('./workspace-link-index-store', () => ({ indexWorkspaceMarkdownNote: indexMock }));

import { discardWorkingTreeChange } from './discard-working-tree-change';

const repositoryId = 'github:owner/notes#main';
const fetchBase = vi.fn(async () => new TextEncoder().encode('# Published\n'));

function change(partial: Partial<WorkingTreeChange>): WorkingTreeChange {
  return { id: 'x', kind: 'modified', documentKind: 'note', path: 'docs/a.md', ...partial };
}

describe('discardWorkingTreeChange', () => {
  beforeEach(() => {
    Object.values(records).forEach(map => map.clear());
    vi.clearAllMocks();
    fetchBase.mockResolvedValue(new TextEncoder().encode('# Published\n'));
  });

  it('removes an added document through the VFS', async () => {
    const result = await discardWorkingTreeChange(repositoryId,
      change({ kind: 'added', documentId: 'new-1', path: 'new.md' }), fetchBase);
    expect(fileSystemMock.remove).toHaveBeenCalledWith(repositoryId, 'new.md');
    expect(result).toEqual({ removedDocumentId: 'new-1' });
    expect(fetchBase).not.toHaveBeenCalled();
  });

  it('reverts a modified note to the base blob and re-indexes it', async () => {
    records.notes.set('doc-1', {
      id: 'doc-1', repositoryId, title: 'a', path: 'docs/a.md',
      content: '# Edited\n', baseSha: 'base-blob', syncState: 'dirty', createdAt: 1, updatedAt: 2,
    });
    const result = await discardWorkingTreeChange(repositoryId,
      change({ documentId: 'doc-1', baseSha: 'base-blob' }), fetchBase);
    expect(fetchBase).toHaveBeenCalledWith('base-blob');
    expect(records.notes.get('doc-1')).toMatchObject({ content: '# Published\n', syncState: 'clean' });
    expect(indexMock).toHaveBeenCalled();
    expect(result).toEqual({ updatedDocumentId: 'doc-1' });
  });

  it('restores a deleted note from the base blob under its baseline id', async () => {
    const result = await discardWorkingTreeChange(repositoryId,
      change({ kind: 'deleted', documentId: 'doc-1', baseSha: 'base-blob' }), fetchBase);
    expect(records.notes.get('doc-1')).toMatchObject({
      path: 'docs/a.md', content: '# Published\n', syncState: 'clean', baseSha: 'base-blob',
    });
    const node = [...records.fileNodes.values()].find(item => item.path === 'docs/a.md');
    expect(node).toMatchObject({ documentId: 'doc-1', parentPath: 'docs' });
    expect([...records.fileNodes.values()].some(item => item.path === 'docs' && item.kind === 'folder')).toBe(true);
    expect(result).toEqual({ restoredDocumentId: 'doc-1' });
  });

  it('refuses to restore over an occupied path', async () => {
    records.fileNodes.set('n1', { id: 'n1', repositoryId, path: 'docs/a.md', kind: 'file' });
    await expect(discardWorkingTreeChange(repositoryId,
      change({ kind: 'deleted', documentId: 'doc-1', baseSha: 'base-blob' }), fetchBase),
    ).rejects.toThrow('шлях уже зайнято');
  });

  it('relocates a renamed file back and reverts content changed after rename', async () => {
    records.notes.set('doc-1', {
      id: 'doc-1', repositoryId, title: 'a', path: 'docs/a.md',
      content: '# Edited\n', baseSha: 'base-blob', syncState: 'dirty', createdAt: 1, updatedAt: 2,
    });
    await discardWorkingTreeChange(repositoryId, change({
      kind: 'renamed', documentId: 'doc-1', path: 'Archive/renamed.md',
      previousPath: 'docs/a.md', baseSha: 'base-blob', modifiedAfterRename: true,
    }), fetchBase);
    expect(fileSystemMock.move).toHaveBeenCalledWith(repositoryId, 'Archive/renamed.md', 'docs');
    expect(fileSystemMock.rename).toHaveBeenCalledWith(repositoryId, 'docs/renamed.md', 'a.md');
    expect(records.notes.get('doc-1')).toMatchObject({ content: '# Published\n', syncState: 'clean' });
  });

  it('drops a remote-only deletion tombstone and restores the tree node without fetching', async () => {
    records.remotePathOperations.set('remote-path:repo:assets/delete.bin', {
      id: 'remote-path:repo:assets/delete.bin', repositoryId,
      sourcePath: 'assets/delete.bin', currentPath: null,
    });
    await discardWorkingTreeChange(repositoryId, change({
      id: 'remote-path:remote-path:repo:assets/delete.bin',
      kind: 'deleted', documentKind: 'binary', path: 'assets/delete.bin',
      baseSha: 'delete-blob', remoteOnly: true,
    }), fetchBase);
    expect(records.remotePathOperations.size).toBe(0);
    const node = [...records.fileNodes.values()].find(item => item.path === 'assets/delete.bin');
    expect(node).toMatchObject({ kind: 'file', parentPath: 'assets' });
    expect(node?.documentId).toBeUndefined();
    expect(fetchBase).not.toHaveBeenCalled();
  });

  it('moves a remote-only rename back without fetching', async () => {
    await discardWorkingTreeChange(repositoryId, change({
      kind: 'renamed', documentKind: 'binary', path: 'assets/renamed.bin',
      previousPath: 'assets/rename.bin', baseSha: 'rename-blob', remoteOnly: true,
    }), fetchBase);
    expect(fileSystemMock.rename).toHaveBeenCalledWith(repositoryId, 'assets/renamed.bin', 'rename.bin');
    expect(fetchBase).not.toHaveBeenCalled();
  });
});

describe('discardWorkingTreeChange phantom link rewrites', () => {
  it('clears a dependent note rewritten back to its published content', async () => {
    records.notes.set('dep-1', {
      id: 'dep-1', repositoryId, title: 'dep', path: 'dep.md',
      content: '# Published\n', baseSha: 'dep-blob', syncState: 'dirty', createdAt: 1, updatedAt: 2,
    });
    fileSystemMock.rename.mockResolvedValue({ updatedNotePaths: ['dep.md'] });
    await discardWorkingTreeChange(repositoryId, change({
      kind: 'renamed', documentKind: 'binary', path: 'assets/renamed.bin',
      previousPath: 'assets/rename.bin', baseSha: 'rename-blob', remoteOnly: true,
    }), fetchBase);
    expect(fetchBase).toHaveBeenCalledWith('dep-blob');
    expect(records.notes.get('dep-1')).toMatchObject({ syncState: 'clean' });
  });
});

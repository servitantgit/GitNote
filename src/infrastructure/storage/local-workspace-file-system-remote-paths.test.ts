import { beforeEach, describe, expect, it, vi } from 'vitest';

const { records, tables, databaseMock } = vi.hoisted(() => {
  const names = ['fileNodes', 'notes', 'binaryDocuments', 'noteAttachments', 'remoteManifests', 'remotePathOperations', 'remoteFiles', 'workspaceLinkIndex', 'workspaceLinkDependencies', 'workspaceLinkIndexVersions'];
  const records = Object.fromEntries(names.map(name => [name, new Map<string, Record<string, any>>()])) as
    Record<string, Map<string, Record<string, any>>>;
  const matches = (record: Record<string, any>, index: string, value: unknown): boolean => {
    if (index === 'repositoryId') return record.repositoryId === value;
    if (index === '[repositoryId+path]') return Array.isArray(value)
      && record.repositoryId === value[0] && record.path === value[1];
    if (index === '[repositoryId+branch]') return Array.isArray(value)
      && record.repositoryId === value[0] && record.branch === value[1];
    if (index === '[repositoryId+branch+targetPath]') return Array.isArray(value)
      && record.repositoryId === value[0] && record.branch === value[1] && record.targetPath === value[2];
    if (index === '[repositoryId+branch+sourcePath]') return Array.isArray(value)
      && record.repositoryId === value[0] && record.branch === value[1] && record.sourcePath === value[2];
    if (index === 'noteId') return record.noteId === value;
    return false;
  };
  const makeTable = (name: string) => {
    const tableRecords = records[name];
    return {
      where: vi.fn((index: string) => ({
        equals: vi.fn((value: unknown) => ({
          toArray: vi.fn(async () => [...tableRecords.values()].filter(record => matches(record, index, value))),
          first: vi.fn(async () => [...tableRecords.values()].find(record => matches(record, index, value))),
          delete: vi.fn(async () => { [...tableRecords.values()].filter(record => matches(record, index, value)).forEach(record => tableRecords.delete(String(record.id))); }),
          sortBy: vi.fn(async (field: string) => [...tableRecords.values()]
            .filter(record => matches(record, index, value))
            .sort((a, b) => String(a[field]).localeCompare(String(b[field])))),
        })),
        anyOf: vi.fn((values: string[]) => ({
          primaryKeys: vi.fn(async () => [...tableRecords.values()]
            .filter(record => values.includes(String(record.noteId)))
            .map(record => String(record.id))),
        })),
      })),
      add: vi.fn(async (record: Record<string, any>) => { tableRecords.set(String(record.id), record); }),
      put: vi.fn(async (record: Record<string, any>) => { tableRecords.set(String(record.id), record); }),
      get: vi.fn(async (id: string) => tableRecords.get(id)),
      delete: vi.fn(async (id: string) => { tableRecords.delete(id); }),
      bulkDelete: vi.fn(async (ids: string[]) => { ids.forEach(id => tableRecords.delete(id)); }),
      bulkAdd: vi.fn(async (items: Record<string, any>[]) => { items.forEach(item => tableRecords.set(String(item.id), item)); }),
      bulkPut: vi.fn(async (items: Record<string, any>[]) => { items.forEach(item => tableRecords.set(String(item.id), item)); }),
    };
  };
  const tables = Object.fromEntries(names.map(name => [name, makeTable(name)]));
  let transactionDepth = 0;
  const databaseMock = {
    ...tables,
    // Model Dexie semantics: only the outermost transaction commits; a throw
    // anywhere inside rolls every table back to the pre-transaction state.
    transaction: vi.fn(async (_mode: string, ...args: unknown[]) => {
      const callback = args.at(-1) as () => Promise<unknown>;
      if (transactionDepth > 0) return callback();
      const snapshot = Object.fromEntries(names.map(name => [
        name,
        new Map([...records[name]].map(([key, value]) => [key, { ...value }])),
      ]));
      transactionDepth += 1;
      try {
        return await callback();
      } catch (error) {
        for (const name of names) {
          records[name].clear();
          for (const [key, value] of snapshot[name]) records[name].set(key, value);
        }
        throw error;
      } finally {
        transactionDepth -= 1;
      }
    }),
  };
  return { records, tables, databaseMock };
});
vi.mock('./database', () => ({ database: databaseMock }));

import { applyRemoteWorkspaceChanges, LocalWorkspaceFileSystem } from './local-workspace-file-system';

const repositoryId = 'github:owner/repo#main';
const fileA = { path: 'docs/readme.md', sha: 'sha-a', size: 10, mode: '100644' as const, kind: 'note' as const };
const fileB = { path: 'docs/sub/guide.md', sha: 'sha-b', size: 20, mode: '100755' as const, kind: 'note' as const };
const manifest = {
  id: 'manifest-main', repositoryId, branch: 'main', headSha: 'head-main', capturedAt: 1,
  files: [fileA, fileB],
};

function folder(id: string, path: string) {
  const parentPath = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  return { id, repositoryId, path, parentPath, name: path.split('/').at(-1), kind: 'folder', createdAt: 1, updatedAt: 1 };
}
function remoteNode(id: string, path: string) {
  const parentPath = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  return { id, repositoryId, path, parentPath, name: path.split('/').at(-1), kind: 'file', createdAt: 1, updatedAt: 1 };
}

describe('remote-only workspace path operations', () => {
  const fileSystem = new LocalWorkspaceFileSystem();

  beforeEach(() => {
    Object.values(records).forEach(table => table.clear());
    vi.clearAllMocks();
    records.remoteManifests.set(manifest.id, manifest);
  });

  it('moves a remote-only file and stores its immutable source metadata in the same transaction', async () => {
    records.fileNodes.set('docs-folder', folder('docs-folder', 'docs'));
    records.fileNodes.set('archive-folder', folder('archive-folder', 'Archive'));
    records.fileNodes.set('remote-file', remoteNode('remote-file', fileA.path));

    await fileSystem.move(repositoryId, fileA.path, 'Archive');

    expect(records.fileNodes.get('remote-file')).toMatchObject({ path: 'Archive/readme.md', parentPath: 'Archive' });
    expect([...records.remotePathOperations.values()]).toEqual([expect.objectContaining({
      repositoryId, sourcePath: fileA.path, currentPath: 'Archive/readme.md',
      sha: fileA.sha, mode: fileA.mode, size: fileA.size, kind: fileA.kind,
    })]);
    expect(records.notes.size).toBe(0);
    expect(records.binaryDocuments.size).toBe(0);
    expect(databaseMock.transaction).toHaveBeenCalledWith(
      'rw', [
        tables.fileNodes, tables.notes, tables.binaryDocuments,
        tables.remoteFiles, tables.remoteManifests, tables.remotePathOperations,
        tables.workspaceLinkIndex, tables.workspaceLinkDependencies, tables.workspaceLinkIndexVersions,
      ],
      expect.any(Function),
    );
  });

  it('does not read even a moved Markdown document when its indexed link list is empty', async () => {
    records.fileNodes.set('docs-folder', folder('docs-folder', 'docs'));
    records.fileNodes.set('archive-folder', folder('archive-folder', 'Archive'));
    records.fileNodes.set('remote-file', remoteNode('remote-file', fileA.path));
    records.notes.set('unrelated-note', {
      id: 'unrelated-note', repositoryId, path: 'Notes/unrelated.md',
      content: '# No links to docs/readme.md', updatedAt: 1,
    });
    const oldIndexId = JSON.stringify([repositoryId, 'main', fileA.path]);
    records.workspaceLinkIndex.set(oldIndexId, {
      id: oldIndexId, repositoryId, branch: 'main', path: fileA.path,
      sourceVersion: fileA.sha, targets: [], indexedAt: 1,
    });
    records.workspaceLinkIndexVersions.set(JSON.stringify([repositoryId, 'main']), {
      id: JSON.stringify([repositoryId, 'main']), repositoryId, branch: 'main',
      manifestVersion: 'head-main', status: 'ready', updatedAt: 1,
    });

    await fileSystem.move(repositoryId, fileA.path, 'Archive');

    expect(tables.notes.where).not.toHaveBeenCalled();
    expect(records.notes.has('unrelated-note')).toBe(true);
    expect(records.fileNodes.get('remote-file')).toMatchObject({ path: 'Archive/readme.md' });
    expect(records.workspaceLinkIndex.has(oldIndexId)).toBe(false);
    expect(records.workspaceLinkIndex.get(JSON.stringify([repositoryId, 'main', 'Archive/readme.md'])))
      .toMatchObject({ path: 'Archive/readme.md', targets: [] });
  });


  it('rolls back the VFS move when index maintenance is interrupted', async () => {
    records.fileNodes.set('docs-folder', folder('docs-folder', 'docs'));
    records.fileNodes.set('archive-folder', folder('archive-folder', 'Archive'));
    records.fileNodes.set('remote-file', remoteNode('remote-file', fileA.path));
    const oldIndexId = JSON.stringify([repositoryId, 'main', fileA.path]);
    records.workspaceLinkIndex.set(oldIndexId, {
      id: oldIndexId, repositoryId, branch: 'main', path: fileA.path,
      sourceVersion: fileA.sha, targets: [], indexedAt: 1,
    });
    records.workspaceLinkIndexVersions.set(JSON.stringify([repositoryId, 'main']), {
      id: JSON.stringify([repositoryId, 'main']), repositoryId, branch: 'main',
      manifestVersion: 'head-main', status: 'ready', updatedAt: 1,
    });
    tables.workspaceLinkIndex.put.mockRejectedValueOnce(new Error('simulated interruption'));

    await expect(fileSystem.move(repositoryId, fileA.path, 'Archive'))
      .rejects.toThrow('simulated interruption');

    // No moved VFS with a stale index: every table is back to its pre-move state.
    expect(records.fileNodes.get('remote-file')).toMatchObject({ path: fileA.path });
    expect(records.remotePathOperations.size).toBe(0);
    expect(records.workspaceLinkIndex.has(oldIndexId)).toBe(true);
    expect(records.workspaceLinkIndex.has(
      JSON.stringify([repositoryId, 'main', 'Archive/readme.md']),
    )).toBe(false);
  });

  it('does not create a path operation when a file is moved or renamed to its current path', async () => {
    records.fileNodes.set('docs-folder', folder('docs-folder', 'docs'));
    records.fileNodes.set('remote-file', remoteNode('remote-file', fileA.path));

    await fileSystem.move(repositoryId, fileA.path, 'docs');
    await fileSystem.rename(repositoryId, fileA.path, 'readme.md');

    expect(records.fileNodes.get('remote-file')).toMatchObject({ path: fileA.path });
    expect(records.remotePathOperations.size).toBe(0);
  });

  it('composes folder moves for every remote-only descendant without materializing documents', async () => {
    records.fileNodes.set('docs-folder', folder('docs-folder', 'docs'));
    records.fileNodes.set('sub-folder', folder('sub-folder', 'docs/sub'));
    records.fileNodes.set('archive-folder', folder('archive-folder', 'Archive'));
    records.fileNodes.set('remote-a', remoteNode('remote-a', fileA.path));
    records.fileNodes.set('remote-b', remoteNode('remote-b', fileB.path));

    await fileSystem.move(repositoryId, 'docs', 'Archive');

    expect(records.fileNodes.get('docs-folder')).toMatchObject({ path: 'Archive/docs' });
    expect(records.fileNodes.get('remote-a')).toMatchObject({ path: 'Archive/docs/readme.md' });
    expect(records.fileNodes.get('remote-b')).toMatchObject({ path: 'Archive/docs/sub/guide.md' });
    expect([...records.remotePathOperations.values()].map(operation => ({
      sourcePath: operation.sourcePath, currentPath: operation.currentPath, sha: operation.sha,
    })).sort((a, b) => a.sourcePath.localeCompare(b.sourcePath))).toEqual([
      { sourcePath: fileA.path, currentPath: 'Archive/docs/readme.md', sha: fileA.sha },
      { sourcePath: fileB.path, currentPath: 'Archive/docs/sub/guide.md', sha: fileB.sha },
    ]);
    expect(records.notes.size).toBe(0);
    expect(records.binaryDocuments.size).toBe(0);
  });

  it('cancels the overlay when a moved file is returned to its original path', async () => {
    records.fileNodes.set('docs-folder', folder('docs-folder', 'docs'));
    records.fileNodes.set('archive-folder', folder('archive-folder', 'Archive'));
    records.fileNodes.set('remote-file', remoteNode('remote-file', fileA.path));

    await fileSystem.move(repositoryId, fileA.path, 'Archive');
    await fileSystem.move(repositoryId, 'Archive/readme.md', 'docs');

    expect(records.fileNodes.get('remote-file')).toMatchObject({ path: fileA.path });
    expect(records.remotePathOperations.size).toBe(0);
  });

  it('records a tombstone when a remote-only folder is deleted', async () => {
    records.fileNodes.set('docs-folder', folder('docs-folder', 'docs'));
    records.fileNodes.set('sub-folder', folder('sub-folder', 'docs/sub'));
    records.fileNodes.set('remote-a', remoteNode('remote-a', fileA.path));
    records.fileNodes.set('remote-b', remoteNode('remote-b', fileB.path));

    await fileSystem.remove(repositoryId, 'docs');

    expect(records.fileNodes.size).toBe(0);
    expect([...records.remotePathOperations.values()].map(operation => ({
      sourcePath: operation.sourcePath, currentPath: operation.currentPath, sha: operation.sha,
    })).sort((a, b) => a.sourcePath.localeCompare(b.sourcePath))).toEqual([
      { sourcePath: fileA.path, currentPath: null, sha: fileA.sha },
      { sourcePath: fileB.path, currentPath: null, sha: fileB.sha },
    ]);
    expect(records.notes.size).toBe(0);
    expect(records.binaryDocuments.size).toBe(0);
    expect(databaseMock.transaction).toHaveBeenCalledWith(
      'rw', expect.arrayContaining([tables.fileNodes, tables.remoteManifests, tables.remotePathOperations]),
      expect.any(Function),
    );
  });

  it('turns an already-moved file into a tombstone using its original source path', async () => {
    records.fileNodes.set('docs-folder', folder('docs-folder', 'docs'));
    records.fileNodes.set('archive-folder', folder('archive-folder', 'Archive'));
    records.fileNodes.set('remote-file', remoteNode('remote-file', fileA.path));

    await fileSystem.move(repositoryId, fileA.path, 'Archive');
    await fileSystem.remove(repositoryId, 'Archive');

    expect(records.remotePathOperations.get('remote-path:' + repositoryId + ':' + fileA.path)).toMatchObject({
      sourcePath: fileA.path, currentPath: null, sha: fileA.sha,
    });
    expect(records.fileNodes.size).toBe(1);
    expect(records.fileNodes.has('docs-folder')).toBe(true);
  });

  it('rejects creating a folder at a path reserved by a remote tombstone', async () => {
    records.remotePathOperations.set('tombstone', {
      id: 'tombstone', repositoryId, sourcePath: 'Archive', currentPath: null,
      sha: fileA.sha, mode: fileA.mode, size: fileA.size, kind: 'binary', updatedAt: 2,
    });

    await expect(fileSystem.createFolder(repositoryId, '', 'Archive'))
      .rejects.toThrow('reserved by a pending remote deletion');

    expect(records.fileNodes.size).toBe(0);
  });

  it('rejects creating a local note at a path reserved by a remote tombstone', async () => {
    records.fileNodes.set('docs-folder', folder('docs-folder', 'docs'));
    records.remotePathOperations.set('tombstone', {
      id: 'tombstone', repositoryId, sourcePath: fileA.path, currentPath: null,
      sha: fileA.sha, mode: fileA.mode, size: fileA.size, kind: fileA.kind, updatedAt: 2,
    });

    await expect(fileSystem.createDocument({
      id: 'local-note', repositoryId, title: 'readme', content: '# Local', syncState: 'local',
      createdAt: 1, updatedAt: 1,
    }, fileA.path)).rejects.toThrow('reserved by a pending remote deletion');

    expect(records.notes.size).toBe(0);
    expect(records.fileNodes.size).toBe(1);
  });

  it('rejects creating a binary document at a path reserved by a remote tombstone', async () => {
    records.fileNodes.set('docs-folder', folder('docs-folder', 'docs'));
    records.remotePathOperations.set('tombstone', {
      id: 'tombstone', repositoryId, sourcePath: fileA.path, currentPath: null,
      sha: fileA.sha, mode: fileA.mode, size: fileA.size, kind: fileA.kind, updatedAt: 2,
    });

    await expect(fileSystem.createBinaryDocument({
      id: 'local-binary', repositoryId, title: 'readme.md', path: fileA.path,
      content: new Blob(['local']), mediaType: 'text/plain', size: 5,
      syncState: 'local', createdAt: 1, updatedAt: 1,
    }, fileA.path)).rejects.toThrow('reserved by a pending remote deletion');

    expect(records.binaryDocuments.size).toBe(0);
    expect(records.fileNodes.size).toBe(1);
  });

  it('rejects registering an existing document at a path reserved by a remote tombstone', async () => {
    records.fileNodes.set('docs-folder', folder('docs-folder', 'docs'));
    records.fileNodes.set('local-node', {
      ...remoteNode('local-node', 'old.md'), documentId: 'local-note',
    });
    records.notes.set('local-note', {
      id: 'local-note', repositoryId, title: 'readme', path: 'old.md',
      content: '# Local', syncState: 'local', createdAt: 1, updatedAt: 1,
    });
    records.remotePathOperations.set('tombstone', {
      id: 'tombstone', repositoryId, sourcePath: fileA.path, currentPath: null,
      sha: fileA.sha, mode: fileA.mode, size: fileA.size, kind: fileA.kind, updatedAt: 2,
    });

    await expect(fileSystem.registerDocument(repositoryId, 'local-note', fileA.path))
      .rejects.toThrow('reserved by a pending remote deletion');

    expect(records.fileNodes.get('local-node')?.path).toBe('old.md');
    expect(records.notes.get('local-note')?.path).toBe('old.md');
  });

  it('rejects moving a local file into a path reserved by a remote tombstone', async () => {
    records.fileNodes.set('docs-folder', folder('docs-folder', 'docs'));
    records.fileNodes.set('local-node', {
      ...remoteNode('local-node', 'readme.md'), documentId: 'local-note',
    });
    records.notes.set('local-note', {
      id: 'local-note', repositoryId, title: 'readme', path: 'readme.md',
      content: '# Local', syncState: 'local', createdAt: 1, updatedAt: 1,
    });
    records.remotePathOperations.set('tombstone', {
      id: 'tombstone', repositoryId, sourcePath: fileA.path, currentPath: null,
      sha: fileA.sha, mode: fileA.mode, size: fileA.size, kind: fileA.kind, updatedAt: 2,
    });

    await expect(fileSystem.move(repositoryId, 'readme.md', 'docs'))
      .rejects.toThrow('reserved by a pending remote deletion');

    expect(records.fileNodes.get('local-node')?.path).toBe('readme.md');
    expect(records.notes.get('local-note')?.path).toBe('readme.md');
  });

  it('does not materialize a remote file whose path is staged for deletion', async () => {
    records.remotePathOperations.set('tombstone', {
      id: 'tombstone', repositoryId, sourcePath: fileA.path, currentPath: null,
      sha: fileA.sha, mode: fileA.mode, size: fileA.size, kind: fileA.kind, updatedAt: 2,
    });
    const { cacheRemoteWorkspaceFile } = await import('./local-workspace-file-system');

    await expect(cacheRemoteWorkspaceFile(repositoryId, {
      kind: 'note', path: fileA.path, sha: fileA.sha, mode: fileA.mode, content: '# Remote',
    }, fileA)).rejects.toThrow('staged for deletion');

    expect(records.notes.size).toBe(0);
    expect(records.fileNodes.size).toBe(0);
  });

  it('keeps tombstone path reservations isolated between repository branches', async () => {
    const featureRepositoryId = 'github:owner/repo#feature';
    records.fileNodes.set('docs-folder', folder('docs-folder', 'docs'));
    records.remotePathOperations.set('feature-tombstone', {
      id: 'feature-tombstone', repositoryId: featureRepositoryId,
      sourcePath: fileA.path, currentPath: null, sha: 'feature-sha',
      mode: fileA.mode, size: fileA.size, kind: fileA.kind, updatedAt: 2,
    });

    const node = await fileSystem.createDocument({
      id: 'main-note', repositoryId, title: 'readme', content: '# Main', syncState: 'local',
      createdAt: 1, updatedAt: 1,
    }, fileA.path);

    expect(node.path).toBe(fileA.path);
    expect(records.notes.has('main-note')).toBe(true);
  });

  it('materializes a moved remote-only file at its current path while transferring its baseline to the original path', async () => {
    records.fileNodes.set('archive-folder', folder('archive-folder', 'Archive'));
    records.fileNodes.set('moved-remote-file', remoteNode('moved-remote-file', 'Archive/readme.md'));
    const operation = {
      id: 'remote-path:' + repositoryId + ':' + fileA.path,
      repositoryId, sourcePath: fileA.path, currentPath: 'Archive/readme.md',
      sha: fileA.sha, mode: fileA.mode, size: fileA.size, kind: fileA.kind, updatedAt: 2,
    };
    records.remotePathOperations.set(operation.id, operation);
    const downloaded = {
      kind: 'note' as const, path: 'Archive/readme.md', sha: fileA.sha,
      mode: fileA.mode, content: '# Cached after move',
    };

    const { cacheRemoteWorkspaceFile } = await import('./local-workspace-file-system');
    const cachedNode = await cacheRemoteWorkspaceFile(repositoryId, downloaded, { ...fileA });

    expect(cachedNode).toMatchObject({ path: 'Archive/readme.md', documentId: expect.any(String) });
    expect([...records.notes.values()]).toContainEqual(expect.objectContaining({
      path: 'Archive/readme.md', content: '# Cached after move', baseSha: fileA.sha,
    }));
    expect([...records.remoteFiles.values()]).toContainEqual(expect.objectContaining({
      path: fileA.path, sha: fileA.sha, documentId: cachedNode.documentId,
    }));
    expect(records.remotePathOperations.size).toBe(0);
  });

  it('atomically materializes rewritten remote Markdown at the projected path with its original baseline', async () => {
    records.fileNodes.set('docs-folder', folder('docs-folder', 'docs'));
    records.fileNodes.set('archive-folder', folder('archive-folder', 'Archive'));
    records.fileNodes.set('moved-remote-file', remoteNode('moved-remote-file', 'Archive/readme.md'));
    const operation = {
      id: 'remote-path:' + repositoryId + ':' + fileA.path,
      repositoryId, sourcePath: fileA.path, currentPath: 'Archive/readme.md',
      sha: fileA.sha, mode: fileA.mode, size: fileA.size, kind: fileA.kind, updatedAt: 2,
    };
    records.remotePathOperations.set(operation.id, operation);

    const { cacheRemoteMarkdownLinkRewrites } = await import('./local-workspace-file-system');
    await cacheRemoteMarkdownLinkRewrites(repositoryId, [{
      sourcePath: fileA.path, currentPath: 'Archive/readme.md', sha: fileA.sha,
      size: fileA.size, mode: fileA.mode, content: '# Rewritten link',
    }], [fileA, fileB]);

    const cachedNode = records.fileNodes.get('moved-remote-file');
    expect(cachedNode).toMatchObject({ path: 'Archive/readme.md', documentId: expect.any(String) });
    expect([...records.notes.values()]).toContainEqual(expect.objectContaining({
      repositoryId, path: 'Archive/readme.md', content: '# Rewritten link',
      baseSha: fileA.sha, syncState: 'dirty',
    }));
    expect([...records.remoteFiles.values()]).toContainEqual(expect.objectContaining({
      repositoryId, path: fileA.path, sha: fileA.sha, documentId: cachedNode?.documentId, kind: 'note',
    }));
    expect(records.remotePathOperations.size).toBe(0);
    expect(databaseMock.transaction).toHaveBeenCalledWith(
      'rw', tables.fileNodes, tables.notes, tables.binaryDocuments,
      tables.remoteFiles, tables.remotePathOperations, expect.any(Function),
    );
  });

  it('composes repeated folder moves from the original manifest paths', async () => {
    records.fileNodes.set('docs-folder', folder('docs-folder', 'docs'));
    records.fileNodes.set('sub-folder', folder('sub-folder', 'docs/sub'));
    records.fileNodes.set('archive-folder', folder('archive-folder', 'Archive'));
    records.fileNodes.set('done-folder', folder('done-folder', 'Done'));
    records.fileNodes.set('remote-a', remoteNode('remote-a', fileA.path));
    records.fileNodes.set('remote-b', remoteNode('remote-b', fileB.path));

    await fileSystem.move(repositoryId, 'docs', 'Archive');
    await fileSystem.move(repositoryId, 'Archive/docs', 'Done');

    expect(records.fileNodes.get('docs-folder')).toMatchObject({ path: 'Done/docs' });
    expect(records.fileNodes.get('remote-a')).toMatchObject({ path: 'Done/docs/readme.md' });
    expect(records.fileNodes.get('remote-b')).toMatchObject({ path: 'Done/docs/sub/guide.md' });
    expect([...records.remotePathOperations.values()].map(operation => ({
      sourcePath: operation.sourcePath, currentPath: operation.currentPath, sha: operation.sha,
    })).sort((a, b) => a.sourcePath.localeCompare(b.sourcePath))).toEqual([
      { sourcePath: fileA.path, currentPath: 'Done/docs/readme.md', sha: fileA.sha },
      { sourcePath: fileB.path, currentPath: 'Done/docs/sub/guide.md', sha: fileB.sha },
    ]);
  });

  it('keeps original source paths when deleting a folder after moving it', async () => {
    records.fileNodes.set('docs-folder', folder('docs-folder', 'docs'));
    records.fileNodes.set('sub-folder', folder('sub-folder', 'docs/sub'));
    records.fileNodes.set('archive-folder', folder('archive-folder', 'Archive'));
    records.fileNodes.set('remote-a', remoteNode('remote-a', fileA.path));
    records.fileNodes.set('remote-b', remoteNode('remote-b', fileB.path));

    await fileSystem.move(repositoryId, 'docs', 'Archive');
    await fileSystem.remove(repositoryId, 'Archive/docs');

    expect([...records.remotePathOperations.values()].map(operation => ({
      sourcePath: operation.sourcePath, currentPath: operation.currentPath, sha: operation.sha,
    })).sort((a, b) => a.sourcePath.localeCompare(b.sourcePath))).toEqual([
      { sourcePath: fileA.path, currentPath: null, sha: fileA.sha },
      { sourcePath: fileB.path, currentPath: null, sha: fileB.sha },
    ]);
    expect([...records.fileNodes.values()].map(node => node.path)).toEqual(['Archive']);
  });

  it('isolates path operations to the selected repository branch', async () => {
    const featureRepositoryId = 'github:owner/repo#feature';
    const featureFile = { ...fileA, sha: 'feature-sha' };
    records.remoteManifests.set('manifest-feature', {
      id: 'manifest-feature', repositoryId: featureRepositoryId, branch: 'feature',
      headSha: 'feature-head', capturedAt: 1, files: [featureFile],
    });
    records.fileNodes.set('docs-folder', folder('docs-folder', 'docs'));
    records.fileNodes.set('archive-folder', folder('archive-folder', 'Archive'));
    records.fileNodes.set('main-file', remoteNode('main-file', fileA.path));
    records.fileNodes.set('feature-file', {
      ...remoteNode('feature-file', fileA.path), repositoryId: featureRepositoryId,
    });

    await fileSystem.move(repositoryId, fileA.path, 'Archive');

    expect(records.fileNodes.get('main-file')).toMatchObject({ repositoryId, path: 'Archive/readme.md' });
    expect(records.fileNodes.get('feature-file')).toMatchObject({
      repositoryId: featureRepositoryId, path: fileA.path,
    });
    expect([...records.remotePathOperations.values()]).toEqual([expect.objectContaining({
      repositoryId, sourcePath: fileA.path, currentPath: 'Archive/readme.md', sha: fileA.sha,
    })]);
  });

});


describe('applyRemoteWorkspaceChanges from another device', () => {
  beforeEach(() => {
    Object.values(records).forEach(table => table.clear());
    vi.clearAllMocks();
  });

  it('updates Office, moves plain text, deletes remote-only and projects additions without materializing them', async () => {
    const officeNode = { ...remoteNode('office-node', 'Reports/budget.xlsx'), documentId: 'office-1' };
    const textNode = { ...remoteNode('text-node', 'Reports/notes.txt'), parentPath: 'Reports', documentId: 'text-1' };
    records.fileNodes.set('reports-folder', folder('reports-folder', 'Reports'));
    records.fileNodes.set(officeNode.id, officeNode);
    records.fileNodes.set(textNode.id, textNode);
    records.fileNodes.set('remote-only-node', remoteNode('remote-only-node', 'old-only.md'));
    records.binaryDocuments.set('office-1', {
      id: 'office-1', repositoryId, path: 'Reports/budget.xlsx', title: 'budget.xlsx',
      content: new Blob(['office-v1']), mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size: 9, baseSha: 'office-1', baseMode: '100644', syncState: 'clean', createdAt: 1, updatedAt: 1,
    });
    records.binaryDocuments.set('text-1', {
      id: 'text-1', repositoryId, path: 'Reports/notes.txt', title: 'notes.txt',
      content: new Blob(['text-v1'], { type: 'text/plain' }), mediaType: 'text/plain',
      size: 7, baseSha: 'text-1', baseMode: '100644', syncState: 'clean', createdAt: 1, updatedAt: 1,
    });
    records.remoteFiles.set('office-baseline', {
      id: 'office-baseline', repositoryId, path: 'Reports/budget.xlsx', sha: 'office-1',
      mode: '100644', documentId: 'office-1', kind: 'binary',
    });
    records.remoteFiles.set('text-baseline', {
      id: 'text-baseline', repositoryId, path: 'Reports/notes.txt', sha: 'text-1',
      mode: '100644', documentId: 'text-1', kind: 'binary',
    });

    const officeV2 = new Blob(['office-v2']);
    const textV2 = new Blob(['text-v2'], { type: 'text/plain' });
    const result = await applyRemoteWorkspaceChanges(repositoryId, {
      added: [{ path: 'Inbox/from-phone.md', sha: 'added-1', size: 12, mode: '100644', kind: 'note' }],
      updated: [{
        path: 'Reports/budget.xlsx', sha: 'office-2', mode: '100644', kind: 'binary',
        content: officeV2, mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }],
      deletedPaths: ['old-only.md'],
      moves: [{
        previousPath: 'Reports/notes.txt',
        file: { path: 'Archive/notes.txt', sha: 'text-2', size: 7, mode: '100644', kind: 'binary' },
        downloaded: {
          path: 'Archive/notes.txt', sha: 'text-2', mode: '100644', kind: 'binary',
          content: textV2, mediaType: 'text/plain',
        },
      }],
      conflictingPaths: new Set(),
    });

    expect(result).toMatchObject({ added: 1, updated: 2, deleted: 1, conflicts: 0 });
    expect(records.binaryDocuments.get('office-1')!.content).toBe(officeV2);
    expect(records.binaryDocuments.get('office-1')).toMatchObject({ baseSha: 'office-2', syncState: 'clean' });
    expect(records.binaryDocuments.get('text-1')!.content).toBe(textV2);
    expect(records.binaryDocuments.get('text-1')).toMatchObject({
      path: 'Archive/notes.txt', title: 'notes.txt', baseSha: 'text-2', syncState: 'clean',
    });
    expect(records.fileNodes.get('text-node')).toMatchObject({ path: 'Archive/notes.txt', parentPath: 'Archive' });
    expect([...records.fileNodes.values()].map(node => node.path)).toEqual(expect.arrayContaining([
      'Archive', 'Archive/notes.txt', 'Inbox', 'Inbox/from-phone.md', 'Reports/budget.xlsx',
    ]));
    expect([...records.fileNodes.values()].some(node => node.path === 'old-only.md')).toBe(false);
    expect([...records.fileNodes.values()].find(node => node.path === 'Inbox/from-phone.md'))
      .not.toHaveProperty('documentId');
    expect(records.notes.size).toBe(0);
    expect([...records.remoteFiles.values()].map(file => [file.path, file.sha]).sort()).toEqual([
      ['Archive/notes.txt', 'text-2'],
      ['Reports/budget.xlsx', 'office-2'],
    ]);
  });

  it('marks a local-added collision as conflict without replacing its content or node', async () => {
    const localNode = { ...remoteNode('local-node', 'collision.md'), documentId: 'local-note' };
    records.fileNodes.set(localNode.id, localNode);
    records.notes.set('local-note', {
      id: 'local-note', repositoryId, path: 'collision.md', title: 'collision',
      content: 'local version', syncState: 'dirty', createdAt: 1, updatedAt: 1,
    });

    const result = await applyRemoteWorkspaceChanges(repositoryId, {
      // The controller excludes a conflicting remote addition from `added`;
      // it reaches storage only through conflictingPaths.
      added: [],
      updated: [],
      deletedPaths: [],
      conflictingPaths: new Set(['collision.md']),
    });

    expect(result).toMatchObject({ added: 0, updated: 0, deleted: 0, conflicts: 1 });
    expect(records.notes.get('local-note')).toMatchObject({
      content: 'local version', syncState: 'conflict',
    });
    expect(records.fileNodes.get('local-node')).toMatchObject({ documentId: 'local-note', path: 'collision.md' });
    expect(records.remoteFiles.size).toBe(0);
  });
  it('rejects case and Unicode-normalization sibling collisions on create, rename and move', async () => {
    const fileSystem = new LocalWorkspaceFileSystem();
    records.fileNodes.set('report-node', { ...remoteNode('report-node', 'Report.md'), documentId: 'report-note' });
    records.fileNodes.set('cafe-node', { ...remoteNode('cafe-node', 'Café.md'), documentId: 'cafe-note' });
    records.fileNodes.set('archive', folder('archive', 'Archive'));
    records.fileNodes.set('archived-report', { ...remoteNode('archived-report', 'Archive/report.md'), documentId: 'archived-note' });

    await expect(fileSystem.createFolder(repositoryId, '', 'report.md'))
      .rejects.toThrow('вже є «Report.md»');
    await expect(fileSystem.createDocument({
      id: 'new-note', repositoryId, title: 'Cafe', content: '', path: 'Cafe\u0301.md',
      syncState: 'local', createdAt: 1, updatedAt: 1,
    } as never, 'Cafe\u0301.md')).rejects.toThrow('«Café.md» вже існує');
    await expect(fileSystem.rename(repositoryId, 'Café.md', 'report.md'))
      .rejects.toThrow('вже є «Report.md»');
    await expect(fileSystem.move(repositoryId, 'Report.md', 'Archive'))
      .rejects.toThrow('вже є «report.md»');
    // A case-only rename of the same file is a real rename, not a collision.
    await fileSystem.rename(repositoryId, 'Report.md', 'REPORT.md');
    expect([...records.fileNodes.values()].map(node => node.path)).toContain('REPORT.md');
  });

  it('keeps one name on rename: stored title follows the file and a clean note becomes dirty', async () => {
    const fileSystem = new LocalWorkspaceFileSystem();
    records.fileNodes.set('note-node', { ...remoteNode('note-node', 'docs/Old name.md'), documentId: 'note-1' });
    records.fileNodes.set('docs', folder('docs', 'docs'));
    records.notes.set('note-1', {
      id: 'note-1', repositoryId, path: 'docs/Old name.md', title: 'Divergent legacy title',
      content: '# Hello', baseSha: 'sha-old', syncState: 'clean', createdAt: 1, updatedAt: 1,
    });
    records.remoteFiles.set('baseline', {
      id: 'baseline', repositoryId, path: 'docs/Old name.md', sha: 'sha-old',
      mode: '100644', documentId: 'note-1', kind: 'note',
    });

    await fileSystem.rename(repositoryId, 'docs/Old name.md', 'New name.md');

    expect(records.notes.get('note-1')).toMatchObject({
      path: 'docs/New name.md', title: 'New name', syncState: 'dirty', content: '# Hello',
    });
  });

  it('still projects and materializes legacy remote names Windows would reject', async () => {
    const result = await applyRemoteWorkspaceChanges(repositoryId, {
      added: [
        { path: 'CON.txt', sha: 'sha-con', size: 3, mode: '100644', kind: 'binary' },
        { path: '2026: грудень*.md', sha: 'sha-star', size: 3, mode: '100644', kind: 'note' },
      ],
      updated: [],
      deletedPaths: [],
      conflictingPaths: new Set(),
    });
    expect(result.added).toBe(2);
    expect([...records.fileNodes.values()].map(node => node.path)).toEqual(expect.arrayContaining([
      'CON.txt', '2026: грудень*.md',
    ]));
  });

});

describe('import replace', () => {
  const fileSystem = new LocalWorkspaceFileSystem();
  beforeEach(() => {
    Object.values(records).forEach(table => table.clear());
    vi.clearAllMocks();
  });

  it('replaces a binary in place preserving id and GitHub baseline', async () => {
    records.fileNodes.set('node-1', { ...remoteNode('node-1', 'docs/report.docx'), documentId: 'binary-1' });
    records.binaryDocuments.set('binary-1', {
      id: 'binary-1', repositoryId, title: 'report.docx', path: 'docs/report.docx',
      content: new Blob(['old']), mediaType: 'application/octet-stream', size: 3,
      baseSha: 'sha-old', baseMode: '100644', syncState: 'clean', createdAt: 1, updatedAt: 5,
    });
    const replaced = await fileSystem.replaceWorkspaceFile(
      repositoryId, 'docs/report.docx', new Blob(['new-content']), 'application/octet-stream', 5,
    );
    expect(replaced).toMatchObject({ id: 'binary-1', baseSha: 'sha-old', syncState: 'dirty', size: 11 });
    await expect(fileSystem.replaceWorkspaceFile(
      repositoryId, 'docs/report.docx', new Blob(['stale']), 'application/octet-stream', 5,
    )).rejects.toThrow('змінився в іншому вікні');
  });

  it('materializes a remote-only file onto its node with the baseline', async () => {
    records.fileNodes.set('remote-1', remoteNode('remote-1', 'docs/report.docx'));
    records.remoteFiles.set('baseline-1', {
      id: 'baseline-1', repositoryId, path: 'docs/report.docx',
      sha: 'sha-remote', mode: '100644', size: 3,
    });
    const replaced = await fileSystem.replaceWorkspaceFile(
      repositoryId, 'docs/report.docx', new Blob(['new']), 'application/octet-stream',
    );
    expect(replaced).toMatchObject({ baseSha: 'sha-remote', syncState: 'dirty' });
    expect(records.fileNodes.get('remote-1')?.documentId).toBe(replaced.id);
  });

  it('replaces an existing note preserving id, attachments and baseline, with stale CAS writing nothing', async () => {
    records.fileNodes.set('node-1', { ...remoteNode('node-1', 'docs/note.md'), documentId: 'note-1' });
    records.notes.set('note-1', {
      id: 'note-1', repositoryId, title: 'note', path: 'docs/note.md', content: 'old',
      baseSha: 'sha-old', baseMode: '100644', syncState: 'clean', createdAt: 1, updatedAt: 5,
    });
    records.noteAttachments.set('att-1', {
      id: 'att-1', noteId: 'note-1', name: 'a.png', mediaType: 'image/png', size: 1,
      content: new Blob(['x']), createdAt: 1, updatedAt: 1,
    });
    records.remoteFiles.set('baseline', {
      id: 'baseline', repositoryId, path: 'docs/note.md', sha: 'sha-old',
      mode: '100644', documentId: 'note-1', kind: 'note',
    });
    const expected = { updatedAt: 5, baseSha: 'sha-old', syncState: 'clean' as const, path: 'docs/note.md' };

    const { note } = await fileSystem.replaceWorkspaceNote(
      repositoryId, 'docs/note.md', 'new [link](other.md)', expected,
    );

    expect(note).toMatchObject({
      id: 'note-1', content: 'new [link](other.md)', baseSha: 'sha-old',
      baseMode: '100644', syncState: 'dirty', createdAt: 1,
    });
    expect(records.noteAttachments.get('att-1')).toMatchObject({ noteId: 'note-1', name: 'a.png' });
    expect(records.fileNodes.get('node-1')?.documentId).toBe('note-1');
    expect([...records.workspaceLinkIndex.values()]).toEqual([
      expect.objectContaining({ path: 'docs/note.md', targets: ['docs/other.md'] }),
    ]);

    await expect(fileSystem.replaceWorkspaceNote(
      repositoryId, 'docs/note.md', 'stale overwrite', expected,
    )).rejects.toThrow('Документ змінено в іншому вікні');
    expect(records.notes.get('note-1')?.content).toBe('new [link](other.md)');
  });

  it('explicit Markdown replace converts a legacy binary and preserves its baseline', async () => {
    records.fileNodes.set('node-1', { ...remoteNode('node-1', 'docs/legacy.md'), documentId: 'binary-1' });
    records.binaryDocuments.set('binary-1', {
      id: 'binary-1', repositoryId, title: 'legacy.md', path: 'docs/legacy.md',
      content: new Blob(['old']), mediaType: 'text/markdown', size: 3,
      baseSha: 'sha-old', baseMode: '100755', syncState: 'clean', createdAt: 1, updatedAt: 5,
    });
    records.remoteFiles.set('baseline', {
      id: 'baseline', repositoryId, path: 'docs/legacy.md', sha: 'sha-old',
      mode: '100755', documentId: 'binary-1', kind: 'binary',
    });

    const result = await fileSystem.replaceWorkspaceNote(
      repositoryId, 'docs/legacy.md', '# New',
      { updatedAt: 5, baseSha: 'sha-old', syncState: 'clean', path: 'docs/legacy.md' },
    );

    expect(result.replacedBinaryId).toBe('binary-1');
    expect(result.note).toMatchObject({
      title: 'legacy', content: '# New', baseSha: 'sha-old', baseMode: '100755', syncState: 'dirty',
    });
    expect(result.note.id).not.toBe('binary-1');
    expect(records.binaryDocuments.has('binary-1')).toBe(false);
    expect(records.fileNodes.get('node-1')?.documentId).toBe(result.note.id);
    expect(records.remoteFiles.get('baseline')).toMatchObject({
      documentId: result.note.id, kind: 'note', sha: 'sha-old',
    });
  });

  it('materializes remote-only Markdown from the manifest baseline', async () => {
    records.fileNodes.set('remote-1', remoteNode('remote-1', 'docs/readme.md'));
    records.remoteManifests.set(manifest.id, manifest);

    const { note } = await fileSystem.replaceWorkspaceNote(
      repositoryId, 'docs/readme.md', '# Imported',
    );

    expect(note).toMatchObject({ baseSha: 'sha-a', baseMode: '100644', syncState: 'dirty' });
    expect(records.fileNodes.get('remote-1')?.documentId).toBe(note.id);
    expect([...records.remoteFiles.values()]).toEqual([expect.objectContaining({
      path: 'docs/readme.md', sha: 'sha-a', documentId: note.id, kind: 'note',
    })]);
  });

  it('materializes renamed remote-only Markdown onto its original baseline path', async () => {
    records.fileNodes.set('remote-1', remoteNode('remote-1', 'Archive/readme.md'));
    records.remoteManifests.set(manifest.id, manifest);
    records.remotePathOperations.set('op-1', {
      id: 'op-1', repositoryId, sourcePath: 'docs/readme.md', currentPath: 'Archive/readme.md',
      sha: 'sha-a', mode: '100644', size: 10, kind: 'note', createdAt: 1, updatedAt: 1,
    });

    const { note } = await fileSystem.replaceWorkspaceNote(
      repositoryId, 'Archive/readme.md', '# Imported',
    );

    expect(note).toMatchObject({ path: 'Archive/readme.md', baseSha: 'sha-a', syncState: 'dirty' });
    expect(records.remotePathOperations.size).toBe(0);
    expect([...records.remoteFiles.values()]).toEqual([expect.objectContaining({
      path: 'docs/readme.md', sha: 'sha-a', documentId: note.id, kind: 'note',
    })]);
  });

  it('remote-only binary replace also materializes the manifest baseline', async () => {
    records.fileNodes.set('remote-1', remoteNode('remote-1', 'docs/report.docx'));
    records.remoteManifests.set('manifest-binary', {
      id: 'manifest-binary', repositoryId, branch: 'main', headSha: 'head', capturedAt: 1,
      files: [{ path: 'docs/report.docx', sha: 'sha-docx', size: 3, mode: '100644', kind: 'binary' }],
    });

    const replaced = await fileSystem.replaceWorkspaceFile(
      repositoryId, 'docs/report.docx', new Blob(['new']), 'application/octet-stream',
    );

    expect(replaced).toMatchObject({ baseSha: 'sha-docx', syncState: 'dirty' });
    expect([...records.remoteFiles.values()]).toEqual([expect.objectContaining({
      path: 'docs/report.docx', sha: 'sha-docx', documentId: replaced.id, kind: 'binary',
    })]);
  });

  it('refuses to convert a note', async () => {
    records.fileNodes.set('node-1', { ...remoteNode('node-1', 'docs/note.md'), documentId: 'note-1' });
    records.notes.set('note-1', { id: 'note-1', repositoryId, path: 'docs/note.md' });
    await expect(fileSystem.replaceWorkspaceFile(
      repositoryId, 'docs/note.md', new Blob(['x']), 'text/markdown',
    )).rejects.toThrow('це нотатка');
  });
});

describe('empty folder preservation', () => {
  const fileSystem = new LocalWorkspaceFileSystem();
  beforeEach(() => {
    Object.values(records).forEach(table => table.clear());
    vi.clearAllMocks();
  });

  it('creates a .gitkeep marker only when preserveEmpty is requested', async () => {
    await fileSystem.createFolder(repositoryId, '', 'Kept', { preserveEmpty: true });
    await fileSystem.createFolder(repositoryId, '', 'Plain');
    const paths = [...records.fileNodes.values()].map(node => node.path).sort();
    expect(paths).toEqual(['Kept', 'Kept/.gitkeep', 'Plain']);
    const marker = [...records.binaryDocuments.values()][0];
    expect(marker).toMatchObject({ path: 'Kept/.gitkeep', size: 0, syncState: 'local' });
  });
});

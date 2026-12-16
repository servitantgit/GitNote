import { beforeEach, describe, expect, it, vi } from 'vitest';

const { records, databaseMock } = vi.hoisted(() => {
  const names = ['remoteFiles', 'notes', 'binaryDocuments', 'remotePathOperations', 'remoteManifests'];
  const records = Object.fromEntries(names.map(name => [name, new Map<string, Record<string, any>>()])) as
    Record<string, Map<string, Record<string, any>>>;
  const byRepository = (table: Map<string, Record<string, any>>) => ({
    where: vi.fn(() => ({
      equals: vi.fn((repositoryId: string) => ({
        toArray: vi.fn(async () => [...table.values()].filter(record => record.repositoryId === repositoryId)),
      })),
    })),
  });
  const makeTable = (name: string) => ({
    ...byRepository(records[name]),
    get: vi.fn(async (id: string) => records[name].get(id)),
    put: vi.fn(async (record: Record<string, any>) => { records[name].set(String(record.id), record); }),
    bulkPut: vi.fn(async (items: Record<string, any>[]) => { items.forEach(item => records[name].set(String(item.id), item)); }),
    bulkDelete: vi.fn(async (ids: string[]) => { ids.forEach(id => records[name].delete(id)); }),
    delete: vi.fn(async (id: string) => { records[name].delete(id); }),
  });
  const tables = Object.fromEntries(names.map(name => [name, makeTable(name)]));
  const databaseMock = {
    ...tables,
    transaction: vi.fn(async (_mode: string, ...args: unknown[]) => {
      const callback = args.at(-1) as () => Promise<unknown>;
      return callback();
    }),
  };
  return { records, databaseMock };
});
vi.mock('../storage/database', () => ({ database: databaseMock }));

import type { GitHubClient } from './github-client';
import { commitWorkingTree, commitWorkspaceDocument } from './commit-working-tree';

const repositoryId = 'github:owner/repo#main';
const manifestId = 'remote-manifest:' + repositoryId + '#main';
const originalFile = {
  path: 'docs/readme.md', sha: 'readme-blob', size: 12, mode: '100755' as const, kind: 'note' as const,
};
const manifest = {
  id: manifestId, repositoryId, branch: 'main', headSha: 'head-one', capturedAt: 1, files: [originalFile],
};
const movedOperation = {
  id: 'remote-path:' + repositoryId + ':' + originalFile.path,
  repositoryId, sourcePath: originalFile.path, currentPath: 'Archive/readme.md',
  sha: originalFile.sha, size: originalFile.size, mode: originalFile.mode, kind: originalFile.kind, updatedAt: 2,
};

describe('commitWorkingTree remote-only operations', () => {
  beforeEach(() => {
    Object.values(records).forEach(table => table.clear());
    records.remoteManifests.set(manifestId, { ...manifest, files: [originalFile] });
    records.remotePathOperations.set(movedOperation.id, movedOperation);
  });

  it('commits a remote-only move by reusing its blob and atomically reconciles the branch manifest', async () => {
    const client = {
      commitChanges: vi.fn(async () => ({
        sha: 'head-two', url: 'https://github.com/owner/repo/commit/head-two',
        files: [
          { path: 'Archive/readme.md', sha: originalFile.sha },
          { path: 'docs/readme.md', sha: null },
        ],
      })),
    } as unknown as GitHubClient;

    const result = await commitWorkingTree(client, repositoryId, 'main', 'head-one', 'Move remote file');

    expect(client.commitChanges).toHaveBeenCalledWith('main', 'Move remote file', [
      { path: 'Archive/readme.md', action: 'reuse', blobSha: originalFile.sha, mode: originalFile.mode },
      { path: 'docs/readme.md', action: 'delete' },
    ], 'head-one');
    expect(result.changeCount).toBe(1);
    expect(result.documents).toEqual([]);
    expect(records.remoteManifests.get(manifestId)).toMatchObject({
      headSha: 'head-two',
      files: [{ ...originalFile, path: 'Archive/readme.md' }],
    });
    expect(records.remotePathOperations.size).toBe(0);
  });

  it('commits a remote-only deletion and removes the manifest entry', async () => {
    const operation = { ...movedOperation, currentPath: null };
    records.remotePathOperations.clear();
    records.remotePathOperations.set(operation.id, operation);
    const client = {
      commitChanges: vi.fn(async () => ({
        sha: 'head-two', url: 'https://github.com/owner/repo/commit/head-two',
        files: [{ path: 'docs/readme.md', sha: null }],
      })),
    } as unknown as GitHubClient;

    await commitWorkingTree(client, repositoryId, 'main', 'head-one', 'Delete remote file');

    expect(client.commitChanges).toHaveBeenCalledWith('main', 'Delete remote file', [
      { path: 'docs/readme.md', action: 'delete' },
    ], 'head-one');
    expect(records.remoteManifests.get(manifestId)).toMatchObject({ headSha: 'head-two', files: [] });
    expect(records.remotePathOperations.size).toBe(0);
  });

  it('reconciles the branch manifest when a moved materialized document is saved individually', async () => {
    records.remotePathOperations.clear();
    const movedNote = {
      id: 'moved-note', repositoryId, title: 'README', path: 'Archive/README.md',
      content: '# Rewritten links', syncState: 'dirty', baseSha: originalFile.sha,
      baseMode: originalFile.mode, createdAt: 1, updatedAt: 5,
    };
    records.notes.set(movedNote.id, movedNote);
    records.remoteFiles.set(repositoryId + ':' + originalFile.path, {
      id: repositoryId + ':' + originalFile.path, repositoryId, path: originalFile.path,
      sha: originalFile.sha, mode: originalFile.mode, documentId: movedNote.id, kind: 'note',
    });
    const client = {
      commitChanges: vi.fn(async () => ({
        sha: 'head-two', url: 'https://github.com/owner/repo/commit/head-two',
        files: [
          { path: 'Archive/README.md', sha: 'rewritten-blob' },
          { path: 'docs/readme.md', sha: null },
        ],
      })),
    } as unknown as GitHubClient;

    const result = await commitWorkspaceDocument(client, repositoryId, 'main', 'head-one', movedNote.id, 'Save rewritten links');

    expect(client.commitChanges).toHaveBeenCalledWith('main', 'Save rewritten links', [
      { path: 'Archive/README.md', action: 'write', contentBase64: 'IyBSZXdyaXR0ZW4gbGlua3M=', mode: originalFile.mode },
      { path: 'docs/readme.md', action: 'delete' },
    ], 'head-one');
    expect(result?.document).toMatchObject({ path: 'Archive/README.md', baseSha: 'rewritten-blob' });
    expect(records.remoteManifests.get(manifestId)).toMatchObject({
      headSha: 'head-two',
      files: [{
        path: 'Archive/README.md', sha: 'rewritten-blob',
        size: new TextEncoder().encode('# Rewritten links').byteLength, mode: originalFile.mode, kind: 'note',
      }],
    });
    expect(records.remoteFiles.get(repositoryId + ':Archive/README.md')).toMatchObject({
      path: 'Archive/README.md', sha: 'rewritten-blob', documentId: movedNote.id,
    });
    expect(records.remoteFiles.has(repositoryId + ':' + originalFile.path)).toBe(false);
    expect(records.notes.get(movedNote.id)).toMatchObject({ baseSha: 'rewritten-blob', syncState: 'clean' });
  });

  it('rejects an individual Save when its branch manifest is stale', async () => {
    records.remotePathOperations.clear();
    const note = {
      id: 'note-stale', repositoryId, title: 'README', path: originalFile.path,
      content: '# Updated', syncState: 'dirty', baseSha: originalFile.sha,
      baseMode: originalFile.mode, createdAt: 1, updatedAt: 5,
    };
    records.notes.set(note.id, note);
    records.remoteFiles.set(repositoryId + ':' + originalFile.path, {
      id: repositoryId + ':' + originalFile.path, repositoryId, path: originalFile.path,
      sha: originalFile.sha, mode: originalFile.mode, documentId: note.id, kind: 'note',
    });
    records.remoteManifests.set(manifestId, { ...manifest, headSha: 'head-stale' });
    const client = { commitChanges: vi.fn() } as unknown as GitHubClient;

    await expect(commitWorkspaceDocument(client, repositoryId, 'main', 'head-one', note.id, 'Save'))
      .rejects.toThrow('manifest is stale');
    expect(client.commitChanges).not.toHaveBeenCalled();
  });

  it('refuses to commit when the branch manifest is stale', async () => {
    records.remoteManifests.set(manifestId, { ...manifest, headSha: 'older-head' });
    const client = { commitChanges: vi.fn() } as unknown as GitHubClient;

    await expect(commitWorkingTree(client, repositoryId, 'main', 'head-one', 'Move remote file'))
      .rejects.toThrow('manifest is stale');
    expect(client.commitChanges).not.toHaveBeenCalled();
    expect(records.remotePathOperations.size).toBe(1);
  });

  it('refuses to commit when the source blob no longer matches the manifest', async () => {
    records.remotePathOperations.set(movedOperation.id, { ...movedOperation, sha: 'stale-blob' });
    const client = { commitChanges: vi.fn() } as unknown as GitHubClient;

    await expect(commitWorkingTree(client, repositoryId, 'main', 'head-one', 'Move remote file'))
      .rejects.toThrow('no longer matches');
    expect(client.commitChanges).not.toHaveBeenCalled();
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { manifests, nodes, baselines, operations, fileNodeTable, databaseMock } = vi.hoisted(() => {
  const manifests = new Map<string, Record<string, unknown>>();
  const nodes = new Map<string, Record<string, unknown>>();
  const baselines = new Map<string, Record<string, unknown>>();
  const operations = new Map<string, Record<string, unknown>>();
  const byRepository = (records: Map<string, Record<string, unknown>>) => ({
    where: vi.fn(() => ({ equals: vi.fn((repositoryId: string) => ({
      toArray: vi.fn(async () => [...records.values()].filter(record => record.repositoryId === repositoryId)),
    })) })),
  });
  const manifestTable = {
    put: vi.fn(async (record: Record<string, unknown>) => { manifests.set(String(record.id), record); }),
  };
  const fileNodeTable = {
    ...byRepository(nodes),
    add: vi.fn(async (record: Record<string, unknown>) => { nodes.set(String(record.id), record); }),
    bulkDelete: vi.fn(async (ids: string[]) => { ids.forEach(id => nodes.delete(id)); }),
  };
  const operationTable = {
    ...byRepository(operations),
    put: vi.fn(async (record: Record<string, unknown>) => { operations.set(String(record.id), record); }),
    delete: vi.fn(async (id: string) => { operations.delete(id); }),
  };
  const databaseMock = {
    remoteManifests: manifestTable,
    fileNodes: fileNodeTable,
    remoteFiles: byRepository(baselines),
    remotePathOperations: operationTable,
    transaction: vi.fn(async (_mode: string, ...args: unknown[]) => {
      const callback = args.at(-1) as () => Promise<void>;
      await callback();
    }),
  };
  return { manifests, nodes, baselines, operations, fileNodeTable, databaseMock };
});
vi.mock('./database', () => ({ database: databaseMock }));
import { persistRemoteManifestWorkspace, remoteManifestId } from './remote-manifest-store';

const baseManifest = {
  repositoryId: 'github:owner/repo#main',
  branch: 'main',
  headSha: 'head-one',
  capturedAt: 123,
  files: [
    { path: 'docs/README.md', sha: 'readme-sha', size: 12, mode: '100644' as const, kind: 'note' as const },
    { path: 'assets/logo.png', sha: 'logo-sha', size: 20, mode: '100644' as const, kind: 'binary' as const },
  ],
};

describe('persistRemoteManifestWorkspace', () => {
  beforeEach(() => {
    manifests.clear();
    nodes.clear();
    baselines.clear();
    operations.clear();
    vi.clearAllMocks();
  });

  it('projects the branch manifest into folders and remote-only file nodes without creating documents', async () => {
    await persistRemoteManifestWorkspace(baseManifest);

    expect(manifests.get(remoteManifestId(baseManifest.repositoryId, 'main'))).toMatchObject({
      headSha: 'head-one',
      files: baseManifest.files,
    });
    const repositoryNodes = [...nodes.values()];
    expect(repositoryNodes.map(node => node.path).sort()).toEqual(['assets', 'assets/logo.png', 'docs', 'docs/README.md']);
    expect(repositoryNodes.filter(node => node.kind === 'file').every(node => !('documentId' in node))).toBe(true);
    expect(fileNodeTable.add).toHaveBeenCalledTimes(4);
  });

  it('removes stale remote-only nodes but preserves materialized files with local baselines', async () => {
    const materialized = {
      id: 'materialized-node', repositoryId: baseManifest.repositoryId, path: 'docs/README.md',
      parentPath: 'docs', name: 'README.md', kind: 'file', documentId: 'note-1', createdAt: 1, updatedAt: 1,
    };
    nodes.set(materialized.id, materialized);
    baselines.set('baseline-1', {
      id: 'baseline-1', repositoryId: baseManifest.repositoryId, path: 'docs/README.md',
      sha: 'readme-sha', mode: '100644', kind: 'note', documentId: 'note-1',
    });
    const stale = {
      id: 'stale-node', repositoryId: baseManifest.repositoryId, path: 'old.md',
      parentPath: '', name: 'old.md', kind: 'file', createdAt: 1, updatedAt: 1,
    };
    nodes.set(stale.id, stale);

    await persistRemoteManifestWorkspace({ ...baseManifest, files: [baseManifest.files[0]] });

    expect(nodes.get(materialized.id)).toEqual(materialized);
    expect(nodes.has(stale.id)).toBe(false);
    expect([...nodes.values()].some(node => node.path === 'docs/README.md')).toBe(true);
  });

  it('rejects a local file collision instead of replacing its node', async () => {
    const local = {
      id: 'local-node', repositoryId: baseManifest.repositoryId, path: 'docs/README.md',
      parentPath: 'docs', name: 'README.md', kind: 'file', documentId: 'local-note', createdAt: 1, updatedAt: 1,
    };
    nodes.set(local.id, local);

    await expect(persistRemoteManifestWorkspace(baseManifest)).rejects.toThrow('A local file already occupies remote path');
    expect(nodes.get(local.id)).toEqual(local);
    expect(manifests.size).toBe(0);
  });

  it('projects a remote-only move at its destination and does not recreate the source path', async () => {
    const sourceNode = {
      id: 'source-node', repositoryId: baseManifest.repositoryId, path: 'docs/README.md',
      parentPath: 'docs', name: 'README.md', kind: 'file', createdAt: 1, updatedAt: 1,
    };
    const movedNode = { ...sourceNode, id: 'moved-node', path: 'Archive/README.md', parentPath: 'Archive' };
    nodes.set(sourceNode.id, sourceNode);
    nodes.set(movedNode.id, movedNode);
    const operation = {
      id: 'remote-path:' + baseManifest.repositoryId + ':docs/README.md',
      repositoryId: baseManifest.repositoryId, sourcePath: 'docs/README.md',
      currentPath: 'Archive/README.md', sha: 'readme-sha', mode: '100644',
      size: 12, kind: 'note', updatedAt: 2,
    };
    operations.set(operation.id, operation);

    await persistRemoteManifestWorkspace(baseManifest);

    expect(nodes.has(sourceNode.id)).toBe(false);
    expect(nodes.get(movedNode.id)).toMatchObject({ path: 'Archive/README.md' });
    expect([...nodes.values()].filter(node => node.kind === 'file').map(node => node.path).sort())
      .toEqual(['Archive/README.md', 'assets/logo.png']);
  });

  it('does not project a remote-only tombstone back into the file tree', async () => {
    const sourceNode = {
      id: 'source-node', repositoryId: baseManifest.repositoryId, path: 'docs/README.md',
      parentPath: 'docs', name: 'README.md', kind: 'file', createdAt: 1, updatedAt: 1,
    };
    nodes.set(sourceNode.id, sourceNode);
    const operation = {
      id: 'remote-path:' + baseManifest.repositoryId + ':docs/README.md',
      repositoryId: baseManifest.repositoryId, sourcePath: 'docs/README.md',
      currentPath: null, sha: 'readme-sha', mode: '100644',
      size: 12, kind: 'note', updatedAt: 2,
    };
    operations.set(operation.id, operation);

    await persistRemoteManifestWorkspace(baseManifest);

    expect(nodes.has(sourceNode.id)).toBe(false);
    expect([...nodes.values()].some(node => node.kind === 'file' && node.path === 'docs/README.md')).toBe(false);
    expect(operations.get(operation.id)).toEqual(operation);
  });

  it('rejects a stale source SHA before changing the projected workspace', async () => {
    const operation = {
      id: 'remote-path:' + baseManifest.repositoryId + ':docs/README.md',
      repositoryId: baseManifest.repositoryId, sourcePath: 'docs/README.md',
      currentPath: 'Archive/README.md', sha: 'stale-sha', mode: '100644',
      size: 12, kind: 'note', updatedAt: 2,
    };
    operations.set(operation.id, operation);

    await expect(persistRemoteManifestWorkspace(baseManifest)).rejects.toThrow('changed on GitHub');
    expect(nodes.size).toBe(0);
    expect(manifests.size).toBe(0);
  });

  it('rejects destination collisions between a pending move and another manifest file', async () => {
    const operation = {
      id: 'remote-path:' + baseManifest.repositoryId + ':docs/README.md',
      repositoryId: baseManifest.repositoryId, sourcePath: 'docs/README.md',
      currentPath: 'assets/logo.png', sha: 'readme-sha', mode: '100644',
      size: 12, kind: 'note', updatedAt: 2,
    };
    operations.set(operation.id, operation);

    await expect(persistRemoteManifestWorkspace(baseManifest)).rejects.toThrow('Duplicate path');
    expect(nodes.size).toBe(0);
    expect(manifests.size).toBe(0);
  });

  it('does not resurrect a materialized document at its old manifest path after relocation', async () => {
    const movedNode = {
      id: 'materialized-node', repositoryId: baseManifest.repositoryId, path: 'Archive/README.md',
      parentPath: 'Archive', name: 'README.md', kind: 'file', documentId: 'note-1', createdAt: 1, updatedAt: 2,
    };
    nodes.set(movedNode.id, movedNode);
    baselines.set('baseline-1', {
      id: 'baseline-1', repositoryId: baseManifest.repositoryId, path: 'docs/README.md',
      sha: 'readme-sha', mode: '100644', kind: 'note', documentId: 'note-1',
    });

    await persistRemoteManifestWorkspace(baseManifest);

    expect([...nodes.values()].filter(node => node.kind === 'file').map(node => node.path)).toEqual(['Archive/README.md', 'assets/logo.png']);
  });

  it('does not apply a different branch workspace path operation to this manifest', async () => {
    const featureRepositoryId = 'github:owner/repo#feature';
    const featureOperation = {
      id: 'remote-path:' + featureRepositoryId + ':docs/README.md',
      repositoryId: featureRepositoryId, sourcePath: 'docs/README.md',
      currentPath: 'Feature/README.md', sha: 'readme-sha', mode: '100644',
      size: 12, kind: 'note', updatedAt: 2,
    };
    operations.set(featureOperation.id, featureOperation);

    await persistRemoteManifestWorkspace(baseManifest);

    expect([...nodes.values()].filter(node => node.kind === 'file').map(node => node.path).sort())
      .toEqual(['assets/logo.png', 'docs/README.md']);
    expect(operations.get(featureOperation.id)).toEqual(featureOperation);
  });

  it('projects a 10,000-file manifest with one path operation using metadata only', async () => {
    const files = Array.from({ length: 10_000 }, (_, index) => ({
      path: `notes/${String(index).padStart(5, '0')}.md`,
      sha: `blob-${index}`, size: 100 + index, mode: '100644' as const, kind: 'note' as const,
    }));
    const movedSource = files[4_321];
    const operation = {
      id: 'remote-path:' + baseManifest.repositoryId + ':' + movedSource.path,
      repositoryId: baseManifest.repositoryId, sourcePath: movedSource.path,
      currentPath: 'Archive/moved.md', sha: movedSource.sha, mode: movedSource.mode,
      size: movedSource.size, kind: movedSource.kind, updatedAt: 2,
    };
    operations.set(operation.id, operation);

    await persistRemoteManifestWorkspace({
      ...baseManifest, files, capturedAt: 456,
    });

    const fileNodes = [...nodes.values()].filter(node => node.kind === 'file');
    expect(fileNodes).toHaveLength(10_000);
    expect(fileNodes.some(node => node.path === movedSource.path)).toBe(false);
    expect(fileNodes.some(node => node.path === 'Archive/moved.md')).toBe(true);
    expect(manifests.get(remoteManifestId(baseManifest.repositoryId, 'main'))).toMatchObject({
      headSha: 'head-one', files,
    });
  });

});

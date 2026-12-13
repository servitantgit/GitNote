import { beforeEach, describe, expect, it, vi } from 'vitest';

const { manifests, nodes, baselines, fileNodeTable, databaseMock } = vi.hoisted(() => {
  const manifests = new Map<string, Record<string, unknown>>();
  const nodes = new Map<string, Record<string, unknown>>();
  const baselines = new Map<string, Record<string, unknown>>();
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
  const databaseMock = {
    remoteManifests: manifestTable,
    fileNodes: fileNodeTable,
    remoteFiles: byRepository(baselines),
    transaction: vi.fn(async (_mode: string, ...args: unknown[]) => {
      const callback = args.at(-1) as () => Promise<void>;
      await callback();
    }),
  };
  return { manifests, nodes, baselines, fileNodeTable, databaseMock };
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
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { records, table } = vi.hoisted(() => {
  const records = new Map<string, Record<string, unknown>>();
  const table = {
    get: vi.fn(async (id: string) => records.get(id)),
    put: vi.fn(async (record: Record<string, unknown>) => { records.set(String(record.id), record); }),
    delete: vi.fn(async (id: string) => { records.delete(id); }),
    where: vi.fn(() => ({ equals: vi.fn((repositoryId: string) => ({
      toArray: vi.fn(async () => [...records.values()].filter(record => record.repositoryId === repositoryId)),
    })) })),
  };
  return { records, table };
});
vi.mock('./database', () => ({ database: { remoteManifests: table } }));
import { remoteManifestId, remoteManifestStore } from './remote-manifest-store';

const manifest = {
  repositoryId: 'github:owner/repo', branch: 'feature/docs', headSha: 'head-sha', capturedAt: 123,
  files: [{ path: 'Notes/readme.md', sha: 'blob-sha', size: 12, mode: '100644' as const, kind: 'note' as const }],
};

describe('remoteManifestStore', () => {
  beforeEach(() => { records.clear(); vi.clearAllMocks(); });
  it('stores and reads an isolated manifest for one repository branch', async () => {
    await remoteManifestStore.save(manifest);
    expect(table.put).toHaveBeenCalledWith({ ...manifest, id: remoteManifestId(manifest.repositoryId, manifest.branch) });
    await expect(remoteManifestStore.get(manifest.repositoryId, manifest.branch)).resolves.toMatchObject(manifest);
    await expect(remoteManifestStore.get(manifest.repositoryId, 'main')).resolves.toBeUndefined();
  });
  it('lists only manifests for a repository and removes one branch only', async () => {
    await remoteManifestStore.save(manifest);
    await remoteManifestStore.save({ ...manifest, branch: 'main', headSha: 'main-head' });
    await remoteManifestStore.save({ ...manifest, repositoryId: 'github:other/repo', branch: 'main' });
    await expect(remoteManifestStore.listForRepository(manifest.repositoryId)).resolves.toHaveLength(2);
    await remoteManifestStore.remove(manifest.repositoryId, manifest.branch);
    await expect(remoteManifestStore.get(manifest.repositoryId, manifest.branch)).resolves.toBeUndefined();
    await expect(remoteManifestStore.get(manifest.repositoryId, 'main')).resolves.toMatchObject({ headSha: 'main-head' });
    await expect(remoteManifestStore.listForRepository('github:other/repo')).resolves.toHaveLength(1);
  });
  it('validates the manifest before persisting it', async () => {
    await expect(remoteManifestStore.save({ ...manifest, files: [{ ...manifest.files[0], path: '../escape.md' }] }))
      .rejects.toThrow('relative segments');
    expect(table.put).not.toHaveBeenCalled();
  });
});

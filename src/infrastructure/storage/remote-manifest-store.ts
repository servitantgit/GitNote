import { createRemoteRepositoryManifest, type RemoteRepositoryManifest } from '../../core/domain/remote-manifest';
import { database, type StoredRemoteRepositoryManifest } from './database';

/** Stable key for one repository branch workspace. */
export function remoteManifestId(repositoryId: string, branch: string): string {
  return `remote-manifest:${repositoryId}#${encodeURIComponent(branch)}`;
}

/** Persists only remote tree metadata; file bodies remain lazily materialized elsewhere. */
export const remoteManifestStore = {
  async get(repositoryId: string, branch: string): Promise<StoredRemoteRepositoryManifest | undefined> {
    return database.remoteManifests.get(remoteManifestId(repositoryId, branch));
  },
  async listForRepository(repositoryId: string): Promise<StoredRemoteRepositoryManifest[]> {
    return database.remoteManifests.where('repositoryId').equals(repositoryId).toArray();
  },
  async save(manifest: RemoteRepositoryManifest): Promise<void> {
    const validated = createRemoteRepositoryManifest(manifest.repositoryId, manifest.branch, manifest.headSha, manifest.files, manifest.capturedAt);
    await database.remoteManifests.put({ ...validated, id: remoteManifestId(validated.repositoryId, validated.branch) });
  },
  async remove(repositoryId: string, branch: string): Promise<void> {
    await database.remoteManifests.delete(remoteManifestId(repositoryId, branch));
  },
};

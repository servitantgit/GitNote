import { createRemoteRepositoryManifest, type RemoteRepositoryManifest } from '../../core/domain/remote-manifest';
import { parentWorkspacePath, workspacePathName, type WorkspaceFileNode } from '../../core/domain/workspace-file-system';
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


/**
 * Persists a validated branch manifest and projects its paths into the VFS.
 * Remote-only file nodes intentionally have no documentId or local document body.
 * Existing materialized files are retained only when they have a remote baseline;
 * local path collisions are rejected rather than overwritten.
 */
export async function persistRemoteManifestWorkspace(manifest: RemoteRepositoryManifest): Promise<void> {
  const validated = createRemoteRepositoryManifest(
    manifest.repositoryId, manifest.branch, manifest.headSha, manifest.files, manifest.capturedAt,
  );
  const now = Date.now();
  await database.transaction(
    'rw', database.remoteManifests, database.fileNodes, database.remoteFiles,
    async () => {
      const [existingNodes, baselines] = await Promise.all([
        database.fileNodes.where('repositoryId').equals(validated.repositoryId).toArray(),
        database.remoteFiles.where('repositoryId').equals(validated.repositoryId).toArray(),
      ]);
      const baselineByPath = new Map(baselines.map(file => [file.path, file] as const));
      const manifestPaths = new Set(validated.files.map(file => file.path));
      const staleRemoteOnly = existingNodes.filter(node =>
        node.kind === 'file' && !node.documentId && !manifestPaths.has(node.path),
      );
      if (staleRemoteOnly.length) {
        await database.fileNodes.bulkDelete(staleRemoteOnly.map(node => node.id));
      }

      const nodeByPath = new Map(
        existingNodes.filter(node => !staleRemoteOnly.some(stale => stale.id === node.id)).map(node => [node.path, node] as const),
      );
      for (const file of validated.files) {
        const segments = file.path.split('/');
        let parentPath = '';
        for (const segment of segments.slice(0, -1)) {
          const folderPath = parentPath ? parentPath + '/' + segment : segment;
          const parent = nodeByPath.get(folderPath);
          if (parent?.kind === 'file') {
            throw new Error(`A file already occupies remote parent path "${folderPath}".`);
          }
          if (!parent) {
            const folder: WorkspaceFileNode = {
              id: crypto.randomUUID(), repositoryId: validated.repositoryId, path: folderPath,
              parentPath, name: segment, kind: 'folder', createdAt: now, updatedAt: now,
            };
            await database.fileNodes.add(folder);
            nodeByPath.set(folderPath, folder);
          }
          parentPath = folderPath;
        }

        const existing = nodeByPath.get(file.path);
        if (existing) {
          if (existing.kind !== 'file') {
            throw new Error(`A folder already occupies remote file path "${file.path}".`);
          }
          if (existing.documentId && baselineByPath.get(file.path)?.documentId !== existing.documentId) {
            throw new Error(`A local file already occupies remote path "${file.path}".`);
          }
          continue;
        }
        const node: WorkspaceFileNode = {
          id: crypto.randomUUID(), repositoryId: validated.repositoryId, path: file.path,
          parentPath: parentWorkspacePath(file.path), name: workspacePathName(file.path),
          kind: 'file', createdAt: now, updatedAt: now,
        };
        await database.fileNodes.add(node);
        nodeByPath.set(file.path, node);
      }

      await database.remoteManifests.put({
        ...validated,
        id: remoteManifestId(validated.repositoryId, validated.branch),
      });
    },
  );
}

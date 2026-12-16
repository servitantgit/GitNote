import { createRemoteRepositoryManifest, type RemoteRepositoryManifest } from '../../core/domain/remote-manifest';
import type { RemotePathOperation } from '../../core/domain/remote-path-operations';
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
  async getPathOperation(repositoryId: string, currentPath: string): Promise<RemotePathOperation | undefined> {
    const operations = await database.remotePathOperations.where('repositoryId').equals(repositoryId).toArray();
    return operations.find(operation => operation.currentPath === currentPath);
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
    'rw', database.remoteManifests, database.fileNodes, database.remoteFiles, database.remotePathOperations,
    async () => {
      const [existingNodes, baselines, pathOperations] = await Promise.all([
        database.fileNodes.where('repositoryId').equals(validated.repositoryId).toArray(),
        database.remoteFiles.where('repositoryId').equals(validated.repositoryId).toArray(),
        database.remotePathOperations.where('repositoryId').equals(validated.repositoryId).toArray(),
      ]);
      const baselineByPath = new Map(baselines.map(file => [file.path, file] as const));
      const nodeByDocumentId = new Map(existingNodes.filter(node => node.documentId).map(node => [node.documentId!, node] as const));
      const manifestFileByPath = new Map(validated.files.map(file => [file.path, file] as const));
      const operationBySourcePath = new Map(pathOperations.map(operation => [operation.sourcePath, operation] as const));

      for (const operation of pathOperations) {
        const source = manifestFileByPath.get(operation.sourcePath);
        if (!source) throw new Error(`Remote path operation source "${operation.sourcePath}" is missing from the branch manifest.`);
        if (source.sha !== operation.sha || source.mode !== operation.mode || source.size !== operation.size || source.kind !== operation.kind) {
          throw new Error(`Remote path operation source "${operation.sourcePath}" changed on GitHub. Resolve the conflict before projecting the manifest.`);
        }
      }

      const projectedEntries = validated.files.flatMap(file => {
        const operation = operationBySourcePath.get(file.path);
        if (!operation) return [{ ...file, sourcePath: file.path }];
        if (operation.currentPath === null) return [];
        return [{ ...file, path: operation.currentPath, sourcePath: file.path }];
      });
      createRemoteRepositoryManifest(
        validated.repositoryId, validated.branch, validated.headSha,
        projectedEntries.map(({ sourcePath: _sourcePath, ...file }) => file),
        validated.capturedAt,
      );
      const projectedPaths = new Set(projectedEntries.map(file => file.path));
      const staleRemoteOnly = existingNodes.filter(node =>
        node.kind === 'file' && !node.documentId && !projectedPaths.has(node.path),
      );
      if (staleRemoteOnly.length) {
        await database.fileNodes.bulkDelete(staleRemoteOnly.map(node => node.id));
      }

      const nodeByPath = new Map(
        existingNodes.filter(node => !staleRemoteOnly.some(stale => stale.id === node.id)).map(node => [node.path, node] as const),
      );
      for (const file of projectedEntries) {
        const originalBaseline = baselineByPath.get(file.sourcePath);
        if (originalBaseline) {
          const materializedNode = nodeByDocumentId.get(originalBaseline.documentId);
          if (!materializedNode || materializedNode.path !== file.path) continue;
        }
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
          if (originalBaseline) {
            if (existing.documentId !== originalBaseline.documentId) {
              throw new Error(`A local file already occupies remote path "${file.path}".`);
            }
          } else if (existing.documentId) {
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

import type { RemoteManifestFile } from './remote-manifest';
import type { WorkingTreeChange } from './working-tree';
import { normalizeWorkspacePath } from './workspace-file-system';

/**
 * A pending path operation for one file that exists in the remote branch
 * manifest but has not been materialized as a local document.
 *
 * repositoryId is already branch-scoped by the workspace identity. sourcePath
 * and the Git metadata always refer to the captured remote baseline.
 */
export interface RemotePathOperation {
  id: string;
  repositoryId: string;
  sourcePath: string;
  /** Destination path, or null when the remote file is staged for deletion. */
  currentPath: string | null;
  sha: string;
  mode: RemoteManifestFile['mode'];
  size: number;
  kind: RemoteManifestFile['kind'];
  updatedAt: number;
}

export function remotePathOperationId(repositoryId: string, sourcePath: string): string {
  if (!repositoryId.trim()) throw new Error('A repository ID is required for a remote path operation.');
  const normalized = normalizeWorkspacePath(sourcePath);
  if (!normalized || normalized !== sourcePath) throw new Error('A valid source path is required for a remote path operation.');
  return 'remote-path:' + repositoryId + ':' + sourcePath;
}

export function createRemotePathOperation(
  repositoryId: string,
  file: RemoteManifestFile,
  currentPath: string,
  updatedAt = Date.now(),
): RemotePathOperation {
  const id = remotePathOperationId(repositoryId, file.path);
  const destination = normalizeWorkspacePath(currentPath);
  if (!destination || destination !== currentPath) throw new Error('A valid destination path is required.');
  if (!file.sha.trim()) throw new Error('Missing remote blob SHA for "' + file.path + '".');
  if (!Number.isSafeInteger(file.size) || file.size < 0) throw new Error('Invalid remote file size for "' + file.path + '".');
  if (!Number.isSafeInteger(updatedAt) || updatedAt < 0) throw new Error('A valid remote path operation timestamp is required.');
  return {
    id, repositoryId, sourcePath: file.path, currentPath: destination,
    sha: file.sha, mode: file.mode, size: file.size, kind: file.kind, updatedAt,
  };
}

/** Compose a subsequent move over the immutable source baseline. */
export function moveRemotePathOperation(
  operation: RemotePathOperation,
  destinationPath: string,
  updatedAt = Date.now(),
): RemotePathOperation | null {
  const destination = normalizeWorkspacePath(destinationPath);
  if (!destination || destination !== destinationPath) throw new Error('A valid destination path is required.');
  if (!Number.isSafeInteger(updatedAt) || updatedAt < 0) throw new Error('A valid remote path operation timestamp is required.');
  if (destination === operation.sourcePath) return null;
  return { ...operation, currentPath: destination, updatedAt };
}

/** A tombstone retains the original Git blob identity until the commit succeeds. */
export function deleteRemotePathOperation(
  operation: RemotePathOperation,
  updatedAt = Date.now(),
): RemotePathOperation {
  if (!Number.isSafeInteger(updatedAt) || updatedAt < 0) throw new Error('A valid remote path operation timestamp is required.');
  return { ...operation, currentPath: null, updatedAt };
}

/** Projects pending remote-only path operations into ordinary Working Tree rows. */
export function remotePathOperationsToWorkingTreeChanges(
  operations: RemotePathOperation[],
): WorkingTreeChange[] {
  return operations.map(operation => operation.currentPath === null
    ? {
      id: 'remote-path:' + operation.id,
      kind: 'deleted',
      documentKind: operation.kind,
      path: operation.sourcePath,
      baseSha: operation.sha,
      baseMode: operation.mode,
      remoteOnly: true,
    }
    : {
      id: 'remote-path:' + operation.id,
      kind: 'renamed',
      documentKind: operation.kind,
      path: operation.currentPath,
      previousPath: operation.sourcePath,
      baseSha: operation.sha,
      baseMode: operation.mode,
      remoteOnly: true,
    });
}

import { normalizeWorkspacePath, validateWorkspaceName } from './workspace-file-system';

export interface RemoteManifestFile {
  path: string;
  sha: string;
  size: number;
  mode: '100644' | '100755';
  kind: 'note' | 'binary';
}

/**
 * Metadata-only view of one GitHub branch snapshot.
 * It deliberately contains no blob bodies or local document identifiers.
 */
export interface RemoteRepositoryManifest {
  repositoryId: string;
  branch: string;
  headSha: string;
  files: RemoteManifestFile[];
  capturedAt: number;
}

export function createRemoteRepositoryManifest(
  repositoryId: string,
  branch: string,
  headSha: string,
  files: RemoteManifestFile[],
  capturedAt = Date.now(),
): RemoteRepositoryManifest {
  if (!repositoryId.trim()) throw new Error('A repository ID is required for a remote manifest.');
  if (!branch.trim()) throw new Error('A branch is required for a remote manifest.');
  if (!headSha.trim()) throw new Error('A branch HEAD is required for a remote manifest.');
  if (!Number.isSafeInteger(capturedAt) || capturedAt < 0) throw new Error('A valid manifest capture time is required.');

  const paths = new Set<string>();
  for (const file of files) {
    const path = normalizeWorkspacePath(file.path);
    if (!path || path !== file.path || path.split('/').some(segment => validateWorkspaceName(segment) !== segment)) {
      throw new Error(`Unsafe repository path in remote manifest: ${file.path}`);
    }
    if (!file.sha.trim()) throw new Error(`Missing blob SHA for "${path}".`);
    if (file.mode !== '100644' && file.mode !== '100755') {
      throw new Error(`Unsupported Git file mode for "${path}".`);
    }
    if (!Number.isSafeInteger(file.size) || file.size < 0) {
      throw new Error(`Invalid file size in remote manifest for "${path}".`);
    }
    if (file.kind !== 'note' && file.kind !== 'binary') {
      throw new Error(`Unsupported document kind in remote manifest for "${path}".`);
    }
    if (paths.has(path)) throw new Error(`Duplicate path in remote manifest: ${path}`);
    paths.add(path);
  }

  for (const path of paths) {
    const segments = path.split('/');
    for (let index = 1; index < segments.length; index += 1) {
      const parent = segments.slice(0, index).join('/');
      if (paths.has(parent)) throw new Error(`A file cannot also be a parent folder in remote manifest: ${parent}`);
    }
  }

  return { repositoryId, branch, headSha, files: files.map(file => ({ ...file })), capturedAt };
}

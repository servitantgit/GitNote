import type { RemoteFileBaseline, WorkingTreeChange } from './working-tree';

export interface RemoteRepositoryFile {
  path: string;
  sha: string;
  mode: string;
}

export type RemoteRepositoryChangeKind = 'added' | 'modified' | 'deleted';

export type RemoteConflictResolution = 'keep-local' | 'take-remote';

export interface RemoteRepositoryChange {
  id: string;
  kind: RemoteRepositoryChangeKind;
  path: string;
  /** Original baseline path when the same remote document was moved to path. */
  previousPath?: string;
  baseSha?: string;
  remoteSha?: string;
  conflictsWithLocal: boolean;
}

export interface RemoteRepositoryInspection {
  headSha: string;
  hasNewCommits: boolean;
  changes: RemoteRepositoryChange[];
}

/**
 * Compares GitHub's current file snapshot with the last imported/committed baseline.
 * This is deliberately read-only: it never changes local documents or the baseline.
 */
export function compareRemoteRepository(
  baseline: Array<Pick<RemoteFileBaseline, 'path' | 'sha' | 'mode'>>,
  remoteFiles: RemoteRepositoryFile[],
  localChanges: WorkingTreeChange[],
): RemoteRepositoryChange[] {
  const baselineByPath = new Map(baseline.map(file => [file.path, file]));
  const remoteByPath = new Map(remoteFiles.map(file => [file.path, file]));
  const locallyTouchedPaths = new Set<string>();

  for (const change of localChanges) {
    locallyTouchedPaths.add(change.path);
    if (change.previousPath) locallyTouchedPaths.add(change.previousPath);
  }

  const changes: RemoteRepositoryChange[] = [];
  for (const original of baseline) {
    const remote = remoteByPath.get(original.path);
    if (!remote) {
      changes.push({
        id: `deleted:${original.path}`,
        kind: 'deleted',
        path: original.path,
        baseSha: original.sha,
        conflictsWithLocal: locallyTouchedPaths.has(original.path),
      });
    } else if (remote.sha !== original.sha || remote.mode !== original.mode) {
      changes.push({
        id: `modified:${original.path}`,
        kind: 'modified',
        path: original.path,
        baseSha: original.sha,
        remoteSha: remote.sha,
        conflictsWithLocal: locallyTouchedPaths.has(original.path),
      });
    }
  }

  for (const remote of remoteFiles) {
    if (baselineByPath.has(remote.path)) continue;
    changes.push({
      id: `added:${remote.path}`,
      kind: 'added',
      path: remote.path,
      remoteSha: remote.sha,
      conflictsWithLocal: locallyTouchedPaths.has(remote.path),
    });
  }

  return changes.sort((a, b) => a.path.localeCompare(b.path) || a.kind.localeCompare(b.kind));
}

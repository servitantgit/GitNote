import type { RemoteFileBaseline, WorkingTreeChange } from '../../core/domain/working-tree';
import { compareRemoteRepository, type RemoteRepositoryInspection } from '../../core/domain/remote-repository';
import type { GitHubClient } from './github-client';
import { database } from '../storage/database';
import { remoteManifestStore } from '../storage/remote-manifest-store';

/** Compares one already-read GitHub tree snapshot with the local baseline. */
export async function inspectRemoteRepositorySnapshot(
  snapshot: Awaited<ReturnType<GitHubClient['getRepositorySnapshot']>>,
  repositoryId: string,
  branch: string,
  expectedHead: string,
  localChanges: WorkingTreeChange[],
): Promise<RemoteRepositoryInspection> {
  if (!branch.trim()) throw new Error('A Git branch must be selected before checking remote changes.');
  const [manifest, cachedBaseline, nodes] = await Promise.all([
    remoteManifestStore.get(repositoryId, branch),
    database.remoteFiles.where('repositoryId').equals(repositoryId).toArray(),
    database.fileNodes.where('repositoryId').equals(repositoryId).toArray(),
  ]);
  const remoteOnlyPaths = new Set(nodes
    .filter(node => node.kind === 'file' && !node.documentId)
    .map(node => node.path));
  const baselineByPath = new Map<string, Pick<RemoteFileBaseline, 'path' | 'sha' | 'mode'>>(
    (manifest?.files ?? []).filter(file => remoteOnlyPaths.has(file.path)).map(file => [file.path, file] as const),
  );
  // Materialized document baselines are authoritative. Paths removed by a completed
  // refresh are absent from both stores and must not reappear from a stale manifest.
  for (const file of cachedBaseline) baselineByPath.set(file.path, file);
  if (!manifest) {
    for (const file of cachedBaseline) baselineByPath.set(file.path, file);
  }
  return {
    headSha: snapshot.headSha,
    hasNewCommits: snapshot.headSha !== expectedHead,
    changes: compareRemoteRepository([...baselineByPath.values()], snapshot.files, localChanges),
  };
}

/** Reads GitHub's current tree metadata without downloading blobs or changing local state. */
export async function inspectRemoteRepository(
  client: Pick<GitHubClient, 'getRepositorySnapshot'>,
  repositoryId: string,
  branch: string,
  expectedHead: string,
  localChanges: WorkingTreeChange[],
): Promise<RemoteRepositoryInspection> {
  if (!branch.trim()) throw new Error('A Git branch must be selected before checking remote changes.');
  if (!expectedHead) throw new Error('The imported Git branch head is unknown. Re-import the repository before checking remote changes.');
  const snapshot = await client.getRepositorySnapshot(branch);
  return inspectRemoteRepositorySnapshot(snapshot, repositoryId, branch, expectedHead, localChanges);
}

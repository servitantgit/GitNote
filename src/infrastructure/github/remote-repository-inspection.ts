import type { WorkingTreeChange } from '../../core/domain/working-tree';
import { compareRemoteRepository, type RemoteRepositoryInspection } from '../../core/domain/remote-repository';
import type { GitHubClient } from './github-client';
import { database } from '../storage/database';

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
  const [snapshot, baseline] = await Promise.all([
    client.getRepositorySnapshot(branch),
    database.remoteFiles.where('repositoryId').equals(repositoryId).toArray(),
  ]);
  return {
    headSha: snapshot.headSha,
    hasNewCommits: snapshot.headSha !== expectedHead,
    changes: compareRemoteRepository(baseline, snapshot.files, localChanges),
  };
}

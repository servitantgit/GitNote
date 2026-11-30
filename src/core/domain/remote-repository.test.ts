import { describe, expect, it } from 'vitest';
import type { RemoteFileBaseline, WorkingTreeChange } from './working-tree';
import { compareRemoteRepository } from './remote-repository';

const baseline: RemoteFileBaseline[] = [
  { id: 'repo:readme', repositoryId: 'repo', path: 'README.md', sha: 'readme-v1', mode: '100644', documentId: 'note', kind: 'note' },
  { id: 'repo:gone', repositoryId: 'repo', path: 'gone.pdf', sha: 'gone-v1', mode: '100644', documentId: 'gone', kind: 'binary' },
];

describe('compareRemoteRepository', () => {
  it('reports remote additions, modifications and deletions against the imported baseline', () => {
    expect(compareRemoteRepository(baseline, [
      { path: 'README.md', sha: 'readme-v2', mode: '100644' },
      { path: 'new.md', sha: 'new-v1', mode: '100644' },
    ], [])).toEqual([
      { id: 'deleted:gone.pdf', kind: 'deleted', path: 'gone.pdf', baseSha: 'gone-v1', conflictsWithLocal: false },
      { id: 'added:new.md', kind: 'added', path: 'new.md', remoteSha: 'new-v1', conflictsWithLocal: false },
      { id: 'modified:README.md', kind: 'modified', path: 'README.md', baseSha: 'readme-v1', remoteSha: 'readme-v2', conflictsWithLocal: false },
    ]);
  });

  it('marks overlapping local changes as conflicts, including the old side of a rename', () => {
    const localChanges: WorkingTreeChange[] = [
      { id: 'renamed:note', kind: 'renamed', documentId: 'note', documentKind: 'note', path: 'Archive/README.md', previousPath: 'README.md', baseSha: 'readme-v1' },
      { id: 'added:new', kind: 'added', documentId: 'new', documentKind: 'note', path: 'new.md' },
    ];
    const changes = compareRemoteRepository(baseline, [
      { path: 'README.md', sha: 'readme-v2', mode: '100644' },
      { path: 'gone.pdf', sha: 'gone-v1', mode: '100644' },
      { path: 'new.md', sha: 'new-v1', mode: '100644' },
    ], localChanges);
    expect(changes).toEqual([
      { id: 'added:new.md', kind: 'added', path: 'new.md', remoteSha: 'new-v1', conflictsWithLocal: true },
      { id: 'modified:README.md', kind: 'modified', path: 'README.md', baseSha: 'readme-v1', remoteSha: 'readme-v2', conflictsWithLocal: true },
    ]);
  });

  it('treats a Git mode change as a remote modification', () => {
    expect(compareRemoteRepository([baseline[0]], [
      { path: 'README.md', sha: 'readme-v1', mode: '100755' },
    ], [])).toEqual([{
      id: 'modified:README.md', kind: 'modified', path: 'README.md',
      baseSha: 'readme-v1', remoteSha: 'readme-v1', conflictsWithLocal: false,
    }]);
  });

  it('marks a remote deletion that overlaps a local deletion as a conflict', () => {
    const localChanges: WorkingTreeChange[] = [
      { id: 'deleted:gone', kind: 'deleted', documentId: 'gone', documentKind: 'binary', path: 'gone.pdf', baseSha: 'gone-v1' },
    ];
    expect(compareRemoteRepository(baseline, [
      { path: 'README.md', sha: 'readme-v1', mode: '100644' },
    ], localChanges)).toEqual([{
      id: 'deleted:gone.pdf', kind: 'deleted', path: 'gone.pdf',
      baseSha: 'gone-v1', conflictsWithLocal: true,
    }]);
  });

  it('does not mutate the supplied baseline or remote snapshot', () => {
    const originalBaseline = structuredClone(baseline);
    const remote = [{ path: 'README.md', sha: 'readme-v2', mode: '100644' }];
    const originalRemote = structuredClone(remote);
    compareRemoteRepository(baseline, remote, []);
    expect(baseline).toEqual(originalBaseline);
    expect(remote).toEqual(originalRemote);
  });
});

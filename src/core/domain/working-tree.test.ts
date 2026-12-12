import { describe, expect, it } from 'vitest';
import { buildWorkingTree, type RemoteFileBaseline, type WorkingTreeDocument } from './working-tree';

const baseline: RemoteFileBaseline[] = [
  { id: 'repo:readme.md', repositoryId: 'repo', path: 'README.md', sha: 'sha-readme', mode: '100644', documentId: 'note-1', kind: 'note' },
  { id: 'repo:old.pdf', repositoryId: 'repo', path: 'Docs/old.pdf', sha: 'sha-pdf', mode: '100644', documentId: 'file-1', kind: 'binary' },
  { id: 'repo:remove.md', repositoryId: 'repo', path: 'remove.md', sha: 'sha-remove', mode: '100644', documentId: 'note-2', kind: 'note' },
];

describe('buildWorkingTree', () => {
  it('reports local additions, edits and remote deletions without mutating inputs', () => {
    const documents: WorkingTreeDocument[] = [
      { id: 'note-1', path: 'README.md', kind: 'note', syncState: 'dirty', baseSha: 'sha-readme' },
      { id: 'new-note', path: 'Notes/new.md', kind: 'note', syncState: 'local' },
      { id: 'file-1', path: 'Docs/old.pdf', kind: 'binary', syncState: 'clean', baseSha: 'sha-pdf' },
    ];
    expect(buildWorkingTree(baseline, documents)).toEqual([
      { id: 'added:new-note', kind: 'added', documentKind: 'note', path: 'Notes/new.md', documentId: 'new-note' },
      { id: 'modified:note-1', kind: 'modified', documentKind: 'note', path: 'README.md', baseSha: 'sha-readme', documentId: 'note-1' },
      { id: 'deleted:note-2', kind: 'deleted', documentKind: 'note', path: 'remove.md', baseSha: 'sha-remove', documentId: 'note-2' },
    ]);
  });

  it('represents a move as a new path plus the original path and retains modification state', () => {
    const documents: WorkingTreeDocument[] = [
      { id: 'file-1', path: 'Archive/renamed.pdf', kind: 'binary', syncState: 'dirty', baseSha: 'sha-pdf' },
    ];
    const changes = buildWorkingTree([baseline[1]], documents);
    expect(changes).toEqual([{
      id: 'renamed:file-1', kind: 'renamed', documentKind: 'binary',
      path: 'Archive/renamed.pdf', previousPath: 'Docs/old.pdf',
      baseSha: 'sha-pdf', documentId: 'file-1', modifiedAfterRename: true,
    }]);
  });

  it('keeps unchanged imported documents out of the working tree', () => {
    expect(buildWorkingTree([baseline[0]], [
      { id: 'note-1', path: 'README.md', kind: 'note', syncState: 'clean', baseSha: 'sha-readme' },
    ])).toEqual([]);
  });

  it('keeps an unresolved remote conflict visible even when its base SHA has not advanced', () => {
    expect(buildWorkingTree([baseline[0]], [
      { id: 'note-1', path: 'README.md', kind: 'note', syncState: 'conflict', baseSha: 'sha-readme' },
    ])).toEqual([{
      id: 'modified:note-1', kind: 'modified', documentKind: 'note',
      path: 'README.md', baseSha: 'sha-readme', documentId: 'note-1',
    }]);
  });
});

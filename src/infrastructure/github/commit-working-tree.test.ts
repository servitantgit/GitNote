import { describe, expect, it } from 'vitest';
import type { RemoteFileBaseline, WorkingTreeChange } from '../../core/domain/working-tree';
import { buildDocumentCommitPlan, buildWorkingTreeCommitPlan } from './commit-working-tree';
import {
  GITHUB_FILE_SIZE_MAX_BYTES,
} from '../../core/domain/github-file-size';
const baseline: RemoteFileBaseline[] = [
  { id: 'repo:old.md', repositoryId: 'repo', path: 'old.md', sha: 'old-blob', mode: '100755', documentId: 'moved', kind: 'note' },
  { id: 'repo:edit.pdf', repositoryId: 'repo', path: 'edit.pdf', sha: 'pdf-old', mode: '100644', documentId: 'edited', kind: 'binary' },
  { id: 'repo:gone.md', repositoryId: 'repo', path: 'gone.md', sha: 'gone-blob', mode: '100644', documentId: 'gone', kind: 'note' },
];
describe('Working Tree commit plan', () => {
  it('reuses unchanged moved blobs, writes modified and added content, and deletes old paths', async () => {
    const changes: WorkingTreeChange[] = [
      { id: 'renamed:moved', kind: 'renamed', documentId: 'moved', documentKind: 'note', path: 'new.md', previousPath: 'old.md', baseSha: 'old-blob' },
      { id: 'modified:edited', kind: 'modified', documentId: 'edited', documentKind: 'binary', path: 'edit.pdf', baseSha: 'pdf-old' },
      { id: 'added:new', kind: 'added', documentId: 'new', documentKind: 'note', path: 'new-note.md' },
      { id: 'deleted:gone', kind: 'deleted', documentId: 'gone', documentKind: 'note', path: 'gone.md', baseSha: 'gone-blob' },
    ];
    const plan = await buildWorkingTreeCommitPlan(changes, baseline, [
      { id: 'moved', repositoryId: 'repo', title: 'New', path: 'new.md', content: 'unchanged', syncState: 'clean', baseSha: 'old-blob', baseMode: '100755', createdAt: 1, updatedAt: 2, kind: 'note' },
      { id: 'edited', repositoryId: 'repo', title: 'edit.pdf', path: 'edit.pdf', content: { arrayBuffer: async () => new Uint8Array([0, 1, 255]).buffer } as Blob, mediaType: 'application/pdf', size: 3, syncState: 'dirty', baseSha: 'pdf-old', baseMode: '100644', createdAt: 1, updatedAt: 3, kind: 'binary' },
      { id: 'new', repositoryId: 'repo', title: 'New', path: 'new-note.md', content: 'Український текст', syncState: 'local', createdAt: 1, updatedAt: 4, kind: 'note' },
    ]);
    expect(plan.changes).toEqual([
      { path: 'new.md', action: 'reuse', blobSha: 'old-blob', mode: '100755' },
      { path: 'old.md', action: 'delete' },
      { path: 'edit.pdf', action: 'write', contentBase64: 'AAH/', mode: '100644' },
      { path: 'new-note.md', action: 'write', contentBase64: '0KPQutGA0LDRl9C90YHRjNC60LjQuSDRgtC10LrRgdGC', mode: '100644' },
      { path: 'gone.md', action: 'delete' },
    ]);
    expect(plan.documents.map(document => document.id)).toEqual(['moved', 'edited', 'new']);
  });
  it('writes moved files when their content changed after relocation', async () => {
    const plan = await buildWorkingTreeCommitPlan([
      { id: 'renamed:edited', kind: 'renamed', documentId: 'moved', documentKind: 'note', path: 'new.md', previousPath: 'old.md', baseSha: 'old-blob', modifiedAfterRename: true },
    ], baseline, [
      { id: 'moved', repositoryId: 'repo', title: 'New', path: 'new.md', content: 'changed', syncState: 'dirty', baseSha: 'old-blob', baseMode: '100755', createdAt: 1, updatedAt: 5, kind: 'note' },
    ]);
    expect(plan.changes).toEqual([
      { path: 'new.md', action: 'write', contentBase64: 'Y2hhbmdlZA==', mode: '100755' },
      { path: 'old.md', action: 'delete' },
    ]);
  });
  it('does not delete a path replaced by another staged document', async () => {
    const plan = await buildWorkingTreeCommitPlan([
      { id: 'deleted:gone', kind: 'deleted', documentId: 'gone', documentKind: 'note', path: 'gone.md', baseSha: 'gone-blob' },
      { id: 'added:replacement', kind: 'added', documentId: 'replacement', documentKind: 'note', path: 'gone.md' },
    ], baseline, [
      { id: 'replacement', repositoryId: 'repo', title: 'Replacement', path: 'gone.md', content: 'new', syncState: 'local', createdAt: 1, updatedAt: 5, kind: 'note' },
    ]);
    expect(plan.changes).toEqual([{ path: 'gone.md', action: 'write', contentBase64: 'bmV3', mode: '100644' }]);
  });
  it('does not allow committing unresolved document conflicts', async () => {
    await expect(buildWorkingTreeCommitPlan([
      { id: 'modified:edited', kind: 'modified', documentId: 'edited', documentKind: 'binary', path: 'edit.pdf', baseSha: 'pdf-old' },
    ], baseline, [
      { id: 'edited', repositoryId: 'repo', title: 'edit.pdf', path: 'edit.pdf', content: new Blob(), mediaType: 'application/pdf', size: 0, syncState: 'conflict', baseSha: 'pdf-old', baseMode: '100644', createdAt: 1, updatedAt: 3, kind: 'binary' },
    ])).rejects.toThrow('Resolve the conflict');
  });

  it('builds a Save plan for only the selected document', async () => {
    const documents = [
      { id: 'moved', repositoryId: 'repo', title: 'New', path: 'new.md', content: 'changed', syncState: 'dirty' as const, baseSha: 'old-blob', baseMode: '100755' as const, createdAt: 1, updatedAt: 5, kind: 'note' as const },
      { id: 'edited', repositoryId: 'repo', title: 'edit.pdf', path: 'edit.pdf', content: new Blob([new Uint8Array([0, 1])]), mediaType: 'application/pdf', size: 2, syncState: 'dirty' as const, baseSha: 'pdf-old', baseMode: '100644' as const, createdAt: 1, updatedAt: 6, kind: 'binary' as const },
    ];
    const plan = await buildDocumentCommitPlan('moved', baseline, documents);
    expect(plan.changes).toEqual([
      { path: 'new.md', action: 'write', contentBase64: 'Y2hhbmdlZA==', mode: '100755' },
      { path: 'old.md', action: 'delete' },
    ]);
    expect(plan.documents.map(document => document.id)).toEqual(['moved']);
  });

  it('reuses a remote-only moved blob and deletes its source without a local document', async () => {
    const plan = await buildWorkingTreeCommitPlan([{
      id: 'remote-path:move-a', kind: 'renamed', documentKind: 'note',
      path: 'Archive/readme.md', previousPath: 'docs/readme.md',
      baseSha: 'remote-blob', baseMode: '100755', remoteOnly: true,
    }], [], []);
    expect(plan.changes).toEqual([
      { path: 'Archive/readme.md', action: 'reuse', blobSha: 'remote-blob', mode: '100755' },
      { path: 'docs/readme.md', action: 'delete' },
    ]);
    expect(plan.documents).toEqual([]);
  });

  it('commits a remote-only tombstone as a delete without requiring a local document', async () => {
    const plan = await buildWorkingTreeCommitPlan([{
      id: 'remote-path:delete-a', kind: 'deleted', documentKind: 'binary',
      path: 'assets/archive.zip', baseSha: 'archive-blob', baseMode: '100644', remoteOnly: true,
    }], [], []);
    expect(plan.changes).toEqual([{ path: 'assets/archive.zip', action: 'delete' }]);
    expect(plan.documents).toEqual([]);
  });

  it('does not delete a remote source path replaced by a staged local document', async () => {
    const plan = await buildWorkingTreeCommitPlan([
      {
        id: 'remote-path:move-a', kind: 'renamed', documentKind: 'note',
        path: 'Archive/readme.md', previousPath: 'docs/readme.md',
        baseSha: 'remote-blob', baseMode: '100644', remoteOnly: true,
      },
      { id: 'added:replacement', kind: 'added', documentId: 'replacement', documentKind: 'note', path: 'docs/readme.md' },
    ], [], [
      { id: 'replacement', repositoryId: 'repo', title: 'Replacement', path: 'docs/readme.md',
        content: 'new local content', syncState: 'local', createdAt: 1, updatedAt: 2, kind: 'note' },
    ]);
    expect(plan.changes).toEqual([
      { path: 'Archive/readme.md', action: 'reuse', blobSha: 'remote-blob', mode: '100644' },
      { path: 'docs/readme.md', action: 'write', contentBase64: 'bmV3IGxvY2FsIGNvbnRlbnQ=', mode: '100644' },
    ]);
  });
  it('refuses .git destinations but allows deleting them', async () => {
    await expect(buildWorkingTreeCommitPlan([
      { id: 'added:git', kind: 'added', documentId: 'gitdoc', documentKind: 'binary', path: '.git/config' },
    ], baseline, [])).rejects.toThrow('.git/config');
    const plan = await buildWorkingTreeCommitPlan([
      { id: 'deleted:git', kind: 'deleted', documentId: 'gitdoc', documentKind: 'binary', path: '.git/config', baseSha: 'git-blob' },
    ], baseline, []);
    expect(plan.changes).toEqual([{ path: '.git/config', action: 'delete' }]);
  });

  it('blocks a write above 100 MiB by name before encoding, but allows rename-only reuse', async () => {
    let encoded = false;
    const hugeContent = {
      size: GITHUB_FILE_SIZE_MAX_BYTES + 1,
      arrayBuffer: async () => { encoded = true; return new Uint8Array([1]).buffer; },
    } as Blob;
    const document = {
      id: 'huge', repositoryId: 'repo', title: 'huge.pdf', path: 'huge.pdf',
      content: hugeContent, mediaType: 'application/pdf', size: hugeContent.size,
      syncState: 'local' as const, createdAt: 1, updatedAt: 2, kind: 'binary' as const,
    };
    await expect(buildWorkingTreeCommitPlan([
      { id: 'added:huge', kind: 'added', documentId: 'huge', documentKind: 'binary', path: 'huge.pdf' },
    ], [], [document])).rejects.toThrow('huge.pdf');
    await expect(buildWorkingTreeCommitPlan([
      { id: 'added:huge', kind: 'added', documentId: 'huge', documentKind: 'binary', path: 'huge.pdf' },
    ], [], [document])).rejects.toThrow('100 MiB');
    expect(encoded).toBe(false);

    const renamed = await buildWorkingTreeCommitPlan([
      {
        id: 'renamed:huge', kind: 'renamed', documentId: 'huge', documentKind: 'binary',
        path: 'Archive/huge.pdf', previousPath: 'huge.pdf', baseSha: 'huge-blob',
        modifiedAfterRename: false,
      },
    ], [{ id: 'repo:huge.pdf', repositoryId: 'repo', path: 'huge.pdf', sha: 'huge-blob', mode: '100644', documentId: 'huge', kind: 'binary' }], [
      { ...document, path: 'Archive/huge.pdf', syncState: 'clean' as const, baseSha: 'huge-blob' },
    ]);
    expect(renamed.changes).toEqual([
      { path: 'Archive/huge.pdf', action: 'reuse', blobSha: 'huge-blob', mode: '100644' },
      { path: 'huge.pdf', action: 'delete' },
    ]);
    expect(encoded).toBe(false);
  });

});

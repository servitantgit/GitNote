import { describe, expect, it } from 'vitest';
import {
  buildWorkspaceLinkIndex,
  findWorkspaceLinkDependents,
  relocateWorkspaceLinkIndexDocument,
  replaceWorkspaceLinkIndexDocument,
  workspaceLinkIndexSourceVersion,
  createWorkspaceLinkIndexDocument,
  type WorkspaceLinkIndexDocument,
} from './workspace-link-index';

const docs: WorkspaceLinkIndexDocument[] = [
  { repositoryId: 'repo-a', branch: 'main', path: 'Notes/a.md', sourceVersion: 'a1', targets: ['Images/photo.png'] },
  { repositoryId: 'repo-a', branch: 'main', path: 'Notes/b.md', sourceVersion: 'b1', targets: [] },
  { repositoryId: 'repo-a', branch: 'dev', path: 'Notes/c.md', sourceVersion: 'c1', targets: ['Images/photo.png'] },
  { repositoryId: 'repo-b', branch: 'main', path: 'Notes/d.md', sourceVersion: 'd1', targets: ['Images/photo.png'] },
];

describe('workspace-link-index', () => {
  it('finds only inbound dependencies in the same repository and branch', () => {
    const index = buildWorkspaceLinkIndex(docs);
    expect(findWorkspaceLinkDependents(
      index, 'repo-a', 'main', new Map([['Images/photo.png', 'Media/photo.png']]),
    )).toEqual(['Notes/a.md']);
  });

  it('includes moved Markdown documents even when they have no inbound links', () => {
    const index = buildWorkspaceLinkIndex(docs);
    expect(findWorkspaceLinkDependents(
      index, 'repo-a', 'main',
      new Map([['Images/photo.png', 'Media/photo.png']]),
      new Set(['Notes/b.md']),
    )).toEqual(['Notes/a.md', 'Notes/b.md']);
  });

  it('does not return unrelated documents when a moved file has no links', () => {
    const index = buildWorkspaceLinkIndex(docs);
    expect(findWorkspaceLinkDependents(
      index, 'repo-a', 'main', new Map([['Documents/unlinked.pdf', 'Archive/unlinked.pdf']]),
    )).toEqual([]);
  });

  it('replaces one document without disturbing other branches or repositories', () => {
    const index = buildWorkspaceLinkIndex(docs);
    const next = replaceWorkspaceLinkIndexDocument(index, {
      repositoryId: 'repo-a', branch: 'main', path: 'Notes/a.md', sourceVersion: 'a2', targets: [],
    });
    expect(findWorkspaceLinkDependents(
      next, 'repo-a', 'main', new Map([['Images/photo.png', 'Media/photo.png']]),
    )).toEqual([]);
    expect(findWorkspaceLinkDependents(
      next, 'repo-a', 'dev', new Map([['Images/photo.png', 'Media/photo.png']]),
    )).toEqual(['Notes/c.md']);
  });

  it('rekeys a moved remote Markdown document and maps targets moved with it', () => {
    const document: WorkspaceLinkIndexDocument = {
      repositoryId: 'repo-a', branch: 'main', path: 'Notes/guide.md',
      sourceVersion: 'sha-1', targets: ['Images/photo.png', 'Notes/other.md'],
    };
    expect(relocateWorkspaceLinkIndexDocument(
      document,
      'Archive/guide.md',
      new Map([
        ['Notes/guide.md', 'Archive/guide.md'],
        ['Images/photo.png', 'Archive/photo.png'],
      ]),
    )).toEqual({
      ...document,
      path: 'Archive/guide.md',
      targets: ['Archive/photo.png', 'Notes/other.md'],
    });
  });

  it('rejects duplicate document identities', () => {
    expect(() => buildWorkspaceLinkIndex([...docs, docs[0]])).toThrow('Duplicate indexed Markdown document');
  });

  it('keeps dependents discoverable across repeated relocations', () => {
    const guide: WorkspaceLinkIndexDocument = {
      repositoryId: 'repo-a', branch: 'main', path: 'Notes/guide.md',
      sourceVersion: 'sha-1', targets: ['Notes/assets/photo.png'],
    };
    const firstMove = new Map([
      ['Notes/guide.md', 'Archive/guide.md'],
      ['Notes/assets/photo.png', 'Archive/assets/photo.png'],
    ]);
    const afterFirst = relocateWorkspaceLinkIndexDocument(guide, 'Archive/guide.md', firstMove);
    const secondMove = new Map([
      ['Archive/guide.md', 'Guides/start.md'],
      ['Archive/assets/photo.png', 'Guides/assets/photo.png'],
    ]);
    const afterSecond = relocateWorkspaceLinkIndexDocument(afterFirst, 'Guides/start.md', secondMove);

    expect(afterSecond).toEqual({
      ...guide,
      path: 'Guides/start.md',
      targets: ['Guides/assets/photo.png'],
    });
    const index = buildWorkspaceLinkIndex([afterSecond]);
    expect(findWorkspaceLinkDependents(
      index, 'repo-a', 'main',
      new Map([['Guides/assets/photo.png', 'Media/photo.png']]),
    )).toEqual(['Guides/start.md']);
    // The pre-move target paths must no longer resolve to this document.
    expect(findWorkspaceLinkDependents(
      index, 'repo-a', 'main',
      new Map([['Notes/assets/photo.png', 'Media/photo.png']]),
    )).toEqual([]);
  });

  it('finds every dependent when a folder with attachments moves', () => {
    const index = buildWorkspaceLinkIndex([
      { repositoryId: 'local-workspace', branch: 'local', path: 'a.md', sourceVersion: '1', targets: ['Assets/logo.png', 'Assets/spec.pdf'] },
      { repositoryId: 'local-workspace', branch: 'local', path: 'b.md', sourceVersion: '1', targets: ['Assets/spec.pdf'] },
      { repositoryId: 'local-workspace', branch: 'local', path: 'c.md', sourceVersion: '1', targets: ['Other/logo.png'] },
    ]);
    expect(findWorkspaceLinkDependents(
      index, 'local-workspace', 'local',
      new Map([
        ['Assets/logo.png', 'Media/logo.png'],
        ['Assets/spec.pdf', 'Media/spec.pdf'],
      ]),
    )).toEqual(['a.md', 'b.md']);
  });

  it('deduplicates repeated targets into a single dependency edge', () => {
    const index = buildWorkspaceLinkIndex([
      { repositoryId: 'repo-a', branch: 'main', path: 'a.md', sourceVersion: 'sha-1', targets: ['x.png', 'x.png', 'y.png'] },
    ]);
    expect(index.dependencies.map(edge => edge.targetPath)).toEqual(['x.png', 'y.png']);
  });

  it('replaces stale edges when a document is re-indexed at a newer source version', () => {
    const index = buildWorkspaceLinkIndex([
      { repositoryId: 'repo-a', branch: 'main', path: 'a.md', sourceVersion: 'sha-old', targets: ['old.png'] },
    ]);
    const next = replaceWorkspaceLinkIndexDocument(index, {
      repositoryId: 'repo-a', branch: 'main', path: 'a.md', sourceVersion: 'sha-new', targets: ['new.png'],
    });
    expect(next.documents).toEqual([
      { repositoryId: 'repo-a', branch: 'main', path: 'a.md', sourceVersion: 'sha-new', targets: ['new.png'] },
    ]);
    expect(findWorkspaceLinkDependents(
      next, 'repo-a', 'main', new Map([['old.png', 'moved.png']]),
    )).toEqual([]);
    expect(findWorkspaceLinkDependents(
      next, 'repo-a', 'main', new Map([['new.png', 'moved.png']]),
    )).toEqual(['a.md']);
  });

  it('hashes only the canonical indexed representation', () => {
    const base = workspaceLinkIndexSourceVersion('repo-a', 'main', 'a.md', '[x](x.png)');
    expect(workspaceLinkIndexSourceVersion('repo-a', 'main', 'a.md', '[x](x.png)')).toBe(base);
    expect(workspaceLinkIndexSourceVersion('repo-a', 'main', 'a.md', '[y](y.png)')).not.toBe(base);
    expect(workspaceLinkIndexSourceVersion('repo-a', 'main', 'b.md', '[x](x.png)')).not.toBe(base);
    expect(workspaceLinkIndexSourceVersion('repo-a', 'dev', 'a.md', '[x](x.png)')).not.toBe(base);
    // Caller-supplied sync metadata never leaks into the derived version.
    const doc = createWorkspaceLinkIndexDocument('repo-a', 'main', 'a.md', '[x](x.png)', '999:sha-xyz');
    expect(doc.sourceVersion).toBe(base);
  });
});

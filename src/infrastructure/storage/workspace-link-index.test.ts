import { describe, expect, it } from 'vitest';
import {
  buildWorkspaceLinkIndex,
  findWorkspaceLinkDependents,
  relocateWorkspaceLinkIndexDocument,
  replaceWorkspaceLinkIndexDocument,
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
});

import { describe, expect, it } from 'vitest';
import { createRemoteRepositoryManifest } from './remote-manifest';

const file = {
  path: 'Notes/readme.md',
  sha: 'blob-sha',
  size: 12,
  mode: '100644' as const,
  kind: 'note' as const,
};

describe('createRemoteRepositoryManifest', () => {
  it('creates a metadata-only branch snapshot without changing file metadata', () => {
    const manifest = createRemoteRepositoryManifest('github:owner/repo#main', 'main', 'head-sha', [file], 123);

    expect(manifest).toEqual({
      repositoryId: 'github:owner/repo#main',
      branch: 'main',
      headSha: 'head-sha',
      files: [file],
      capturedAt: 123,
    });
    expect(manifest.files[0]).not.toHaveProperty('content');
    expect(manifest.files[0]).not.toHaveProperty('documentId');
  });

  it('rejects unsafe, duplicate and file-parent paths', () => {
    expect(() => createRemoteRepositoryManifest('repo', 'main', 'head', [{ ...file, path: '../escape.md' }]))
      .toThrow('Unsafe repository path');
    expect(() => createRemoteRepositoryManifest('repo', 'main', 'head', [file, file]))
      .toThrow('Duplicate path');
    expect(() => createRemoteRepositoryManifest('repo', 'main', 'head', [
      { ...file, path: 'docs' },
      { ...file, path: 'docs/readme.md' },
    ])).toThrow('file cannot also be a parent folder');
  });

  it('rejects incomplete or unsupported Git metadata', () => {
    expect(() => createRemoteRepositoryManifest('repo', 'main', 'head', [{ ...file, sha: ' ' }]))
      .toThrow('Missing blob SHA');
    expect(() => createRemoteRepositoryManifest('repo', 'main', 'head', [{ ...file, size: -1 }]))
      .toThrow('Invalid file size');
    expect(() => createRemoteRepositoryManifest('repo', 'main', 'head', [{ ...file, mode: '120000' as '100644' }]))
      .toThrow('Unsupported Git file mode');
  });
});

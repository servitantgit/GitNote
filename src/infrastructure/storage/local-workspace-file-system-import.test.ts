import { describe, expect, it } from 'vitest';
import { importRemoteWorkspaceFiles } from './local-workspace-file-system';
import { database } from './database';

describe('importRemoteWorkspaceFiles validation', () => {
  const note = (path: string) => ({ path, sha: 'blob-sha', mode: '100644' as const, kind: 'note' as const, content: '# test' });

  it('rejects path traversal before opening a storage transaction', async () => {
    await expect(importRemoteWorkspaceFiles('owner/repo', [note('../outside.md')]))
      .rejects.toThrow('relative segments');
  });

  it('rejects duplicate paths before importing any records', async () => {
    await expect(importRemoteWorkspaceFiles('owner/repo', [note('a.md'), note('a.md')]))
      .rejects.toThrow('Duplicate repository path');
  });

  it('rejects a path that is both a file and a parent folder', async () => {
    await expect(importRemoteWorkspaceFiles('owner/repo', [note('docs'), note('docs/readme.md')]))
      .rejects.toThrow('file cannot also be a parent folder');
  });
});

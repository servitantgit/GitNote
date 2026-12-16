import { describe, expect, it } from 'vitest';
import {
  createRemotePathOperation,
  deleteRemotePathOperation,
  moveRemotePathOperation,
  remotePathOperationId,
} from './remote-path-operations';

const file = {
  path: 'Notes/original.md', sha: 'blob-sha', size: 42, mode: '100755' as const, kind: 'note' as const,
};

describe('remote path operation domain contract', () => {
  it('creates a branch-scoped overlay without a document identity', () => {
    const operation = createRemotePathOperation('github:owner/repo#main', file, 'Archive/original.md', 123);
    expect(operation).toEqual({
      id: remotePathOperationId('github:owner/repo#main', file.path),
      repositoryId: 'github:owner/repo#main',
      sourcePath: file.path,
      currentPath: 'Archive/original.md',
      sha: file.sha, mode: file.mode, size: file.size, kind: file.kind, updatedAt: 123,
    });
    expect(operation).not.toHaveProperty('documentId');
  });

  it('composes repeated moves against the immutable source path', () => {
    const initial = createRemotePathOperation('repo#main', file, 'Archive/original.md', 1);
    const movedAgain = moveRemotePathOperation(initial, 'Done/original.md', 2);
    expect(movedAgain).toMatchObject({
      sourcePath: 'Notes/original.md', currentPath: 'Done/original.md', sha: 'blob-sha', updatedAt: 2,
    });
  });

  it('cancels a move when returned to the original source path', () => {
    const initial = createRemotePathOperation('repo#main', file, 'Archive/original.md', 1);
    expect(moveRemotePathOperation(initial, file.path, 2)).toBeNull();
  });

  it('turns a moved path into a tombstone without losing source metadata', () => {
    const initial = createRemotePathOperation('repo#main', file, 'Archive/original.md', 1);
    expect(deleteRemotePathOperation(initial, 2)).toEqual({ ...initial, currentPath: null, updatedAt: 2 });
  });

  it('rejects unsafe paths and invalid timestamps', () => {
    expect(() => remotePathOperationId('repo', '../escape.md')).toThrow('relative segments');
    expect(() => createRemotePathOperation('repo', file, '../escape.md')).toThrow('relative segments');
    expect(() => moveRemotePathOperation(
      createRemotePathOperation('repo', file, 'Archive/original.md', 1), 'Done.md', -1,
    )).toThrow('timestamp');
  });
});

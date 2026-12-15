import { describe, expect, it } from 'vitest';
import type { GitNotesDatabase } from './database';
import { createLocalWorkspaceImageResolver } from './local-workspace-image-resolver';

function createDatabaseHandle(repositoryId: string, content: Blob): GitNotesDatabase {
  const node = {
    id: 'same-node-id',
    repositoryId,
    path: 'images/photo.png',
    name: 'photo.png',
    kind: 'file',
    documentId: 'same-document-id',
    createdAt: 1,
    updatedAt: 1,
  };
  return {
    fileNodes: {
      where: () => ({
        equals: ([requestedRepositoryId, requestedPath]: [string, string]) => ({
          first: async () => requestedRepositoryId === repositoryId && requestedPath === node.path ? node : undefined,
        }),
      }),
    },
    binaryDocuments: {
      get: async (id: string) => id === 'same-document-id'
        ? { id, repositoryId, content, mediaType: content.type, size: content.size, title: 'photo.png', createdAt: 1, updatedAt: 1, syncState: 'clean' }
        : undefined,
    },
  } as unknown as GitNotesDatabase;
}

describe('account-bound local workspace image resolver', () => {
  it('reads the image only from the injected database handle', async () => {
    const firstBlob = new Blob(['account A'], { type: 'image/png' });
    const secondBlob = new Blob(['account B'], { type: 'image/png' });
    const first = createLocalWorkspaceImageResolver(createDatabaseHandle('owner/repo:main', firstBlob));
    const second = createLocalWorkspaceImageResolver(createDatabaseHandle('owner/repo:main', secondBlob));

    await expect(first('owner/repo:main', 'notes/readme.md', '../images/photo.png')).resolves.toBe(firstBlob);
    await expect(second('owner/repo:main', 'notes/readme.md', '../images/photo.png')).resolves.toBe(secondBlob);
    await expect(first('another/repo:main', 'notes/readme.md', '../images/photo.png')).resolves.toBeNull();
  });
});

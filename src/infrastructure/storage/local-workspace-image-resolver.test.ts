import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findNode: vi.fn(),
  getBinary: vi.fn(),
  equals: vi.fn(),
}));

vi.mock('./database', () => ({
  database: {
    fileNodes: { where: () => ({ equals: mocks.equals }) },
    binaryDocuments: { get: mocks.getBinary },
  },
}));

import { resolveLocalWorkspaceImage } from './local-workspace-image-resolver';

describe('local workspace image resolver', () => {
  beforeEach(() => vi.clearAllMocks());

  it('resolves a relative image from the active repository cache', async () => {
    const blob = new Blob(['image'], { type: 'image/png' });
    const node = {
      id: 'node-1',
      repositoryId: 'owner/repo:main',
      path: 'images/photo.png',
      name: 'photo.png',
      kind: 'file',
      documentId: 'document-1',
      createdAt: 1,
      updatedAt: 1,
    };
    mocks.equals.mockReturnValue({ first: async () => node });
    mocks.getBinary.mockResolvedValue({
      id: 'document-1',
      repositoryId: 'owner/repo:main',
      content: blob,
      mediaType: 'image/png',
      size: blob.size,
      title: 'photo.png',
      createdAt: 1,
      updatedAt: 1,
      syncState: 'clean',
    });

    await expect(resolveLocalWorkspaceImage('owner/repo:main', 'notes/readme.md', '../images/photo.png')).resolves.toBe(blob);
    expect(mocks.equals).toHaveBeenCalledWith(['owner/repo:main', 'images/photo.png']);
    expect(mocks.getBinary).toHaveBeenCalledWith('document-1');
  });

  it('returns null when the referenced file is not an image', async () => {
    mocks.equals.mockReturnValue({
      first: async () => ({
        id: 'node-1',
        repositoryId: 'owner/repo:main',
        path: 'docs/readme.txt',
        name: 'readme.txt',
        kind: 'file',
        documentId: 'document-1',
        createdAt: 1,
        updatedAt: 1,
      }),
    });
    mocks.getBinary.mockResolvedValue({
      id: 'document-1',
      repositoryId: 'owner/repo:main',
      content: new Blob(['text'], { type: 'text/plain' }),
      mediaType: 'text/plain',
      size: 4,
      title: 'readme.txt',
      createdAt: 1,
      updatedAt: 1,
      syncState: 'clean',
    });

    await expect(resolveLocalWorkspaceImage('owner/repo:main', 'notes/readme.md', '../docs/readme.txt')).resolves.toBeNull();
  });

  it('returns null for unresolved paths without querying IndexedDB', async () => {
    await expect(resolveLocalWorkspaceImage('owner/repo:main', 'notes/readme.md', '../../../secret.png')).resolves.toBeNull();
    expect(mocks.equals).not.toHaveBeenCalled();
    expect(mocks.getBinary).not.toHaveBeenCalled();
  });
});

import { describe, expect, it, vi } from 'vitest';
import type { DocumentMeta, DocumentRecord } from '../../core/domain/document-source';
import type { RemoteRepositoryManifest } from '../../core/domain/remote-manifest';
import type { WorkspaceFileNode } from '../../core/domain/workspace-file-system';
import type { WorkspaceRepository } from '../../core/domain/workspace';
import type { RemoteWorkspaceImportFile } from '../../infrastructure/storage/local-workspace-file-system';
import { openRemoteWorkspaceFile, type RemoteFileOpenRuntime } from './open-remote-workspace-file';

const node = {
  id: 'node-1', repositoryId: 'repo-1', path: 'Notes/readme.md', parentPath: 'Notes',
  name: 'readme.md', kind: 'file', createdAt: 1, updatedAt: 1,
} as WorkspaceFileNode;
const repository = {
  id: 'repo-1', owner: 'owner', name: 'repo', defaultBranch: 'main', selectedBranch: 'main',
} as WorkspaceRepository;
const manifest: RemoteRepositoryManifest = {
  repositoryId: 'repo-1', branch: 'main', headSha: 'head-1', capturedAt: 1,
  files: [{ path: node.path, sha: 'blob-1', size: 12, mode: '100644', kind: 'note' }],
};
const noteMeta: DocumentMeta = {
  id: 'doc-1', repositoryId: 'repo-1', title: 'readme', path: node.path,
  baseSha: 'blob-1', baseMode: '100644', syncState: 'clean', createdAt: 1, updatedAt: 1,
};

function makeRuntime(downloaded: RemoteWorkspaceImportFile | null = {
  kind: 'note', path: node.path, sha: 'blob-1', mode: '100644', content: '# Hello',
}) {
  return {
    readAccessToken: vi.fn(() => 'token'),
    getManifest: vi.fn(async () => manifest),
    getPathOperation: vi.fn(async () => undefined),
    createClient: vi.fn(() => ({} as never)),
    downloadFile: vi.fn(async () => downloaded),
    cacheFile: vi.fn(async () => ({ documentId: 'doc-1' })),
    listNoteMetadata: vi.fn(async () => [noteMeta]),
    readNote: vi.fn(async () => ({ content: '# Hello', baseSha: 'blob-1' })),
  } as unknown as RemoteFileOpenRuntime & {
    getManifest: ReturnType<typeof vi.fn>;
    getPathOperation: ReturnType<typeof vi.fn>;
    downloadFile: ReturnType<typeof vi.fn>;
    cacheFile: ReturnType<typeof vi.fn>;
    listNoteMetadata: ReturnType<typeof vi.fn>;
    readNote: ReturnType<typeof vi.fn>;
  };
}

function makeRequest(overrides: Partial<Parameters<typeof openRemoteWorkspaceFile>[0]> = {}) {
  return {
    node, repository,
    confirmLargeFile: vi.fn(async () => true),
    getActiveRepositoryId: () => 'repo-1',
    refreshFileNodes: vi.fn(async () => undefined),
    onNoteMaterialized: vi.fn(),
    openNote: vi.fn(),
    openBinaryDocument: vi.fn(async () => undefined),
    onProgress: vi.fn(),
    ...overrides,
  };
}

const current = { isLatest: () => true, setLoading: vi.fn() };

describe('openRemoteWorkspaceFile', () => {
  it('propagates a blob download failure without caching or opening a document', async () => {
    const runtime = makeRuntime();
    runtime.downloadFile.mockRejectedValue(new Error('GitHub blob request failed'));
    const request = makeRequest();

    await expect(openRemoteWorkspaceFile(request, current, runtime)).rejects.toThrow('GitHub blob request failed');
    expect(runtime.cacheFile).not.toHaveBeenCalled();
    expect(request.openNote).not.toHaveBeenCalled();
    expect(request.openBinaryDocument).not.toHaveBeenCalled();
  });

  it('does not download a large file when confirmation is cancelled', async () => {
    const largeManifest = { ...manifest, files: [{ ...manifest.files[0], size: 60 * 1024 * 1024 }] };
    const runtime = makeRuntime();
    runtime.getManifest.mockResolvedValue(largeManifest);
    const request = makeRequest({ confirmLargeFile: vi.fn(async () => false) });
    const context = { isLatest: () => true, setLoading: vi.fn() };

    await openRemoteWorkspaceFile(request, context, runtime);
    expect(request.confirmLargeFile).toHaveBeenCalledOnce();
    expect(runtime.downloadFile).not.toHaveBeenCalled();
    expect(context.setLoading).not.toHaveBeenCalled();
  });

  it('caches a downloaded response that becomes stale, without opening it', async () => {
    const runtime = makeRuntime();
    let latest = true;
    runtime.downloadFile.mockImplementation(async () => {
      latest = false;
      return { kind: 'note', path: node.path, sha: 'blob-1', mode: '100644', content: '# Hello' };
    });
    const request = makeRequest();
    const context = { isLatest: () => latest, setLoading: vi.fn() };

    await openRemoteWorkspaceFile(request, context, runtime);
    expect(runtime.downloadFile).toHaveBeenCalledOnce();
    expect(runtime.cacheFile).toHaveBeenCalledOnce();
    expect(runtime.listNoteMetadata).toHaveBeenCalledOnce();
    expect(runtime.readNote).toHaveBeenCalledOnce();
    expect(request.onNoteMaterialized).toHaveBeenCalledOnce();
    expect(request.refreshFileNodes).toHaveBeenCalledOnce();
    expect(request.openNote).not.toHaveBeenCalled();
  });

  it('does not continue a stale request after awaiting confirmation', async () => {
    const largeManifest = { ...manifest, files: [{ ...manifest.files[0], size: 60 * 1024 * 1024 }] };
    const runtime = makeRuntime();
    runtime.getManifest.mockResolvedValue(largeManifest);
    const request = makeRequest();
    const context = { isLatest: () => false, setLoading: vi.fn() };

    await openRemoteWorkspaceFile(request, context, runtime);
    expect(runtime.downloadFile).not.toHaveBeenCalled();
    expect(runtime.cacheFile).not.toHaveBeenCalled();
    expect(request.openNote).not.toHaveBeenCalled();
  });

  it('materializes and opens a downloaded Markdown note', async () => {
    const runtime = makeRuntime();
    const request = makeRequest();

    await openRemoteWorkspaceFile(request, current, runtime);
    expect(runtime.downloadFile).toHaveBeenCalledOnce();
    expect(runtime.cacheFile).toHaveBeenCalledOnce();
    expect(request.onNoteMaterialized).toHaveBeenCalledWith({
      ...noteMeta, content: '# Hello', baseSha: 'blob-1',
    } satisfies DocumentRecord);
    expect(request.openNote).toHaveBeenCalledOnce();
    expect(request.openBinaryDocument).not.toHaveBeenCalled();
    expect(request.onProgress).toHaveBeenNthCalledWith(1, 'blobDownload', 'requesting');
    expect(request.onProgress).toHaveBeenNthCalledWith(2, 'blobDownload', 'downloaded; kind=note');
    expect(request.onProgress).toHaveBeenNthCalledWith(3, 'localCache', 'caching');
    expect(request.onProgress).toHaveBeenNthCalledWith(4, 'localCache', 'cached; documentId=doc-1');
    expect(request.onProgress).toHaveBeenNthCalledWith(5, 'documentOpen', 'opening');
    expect(request.onProgress).toHaveBeenNthCalledWith(6, 'documentOpen', 'opened');
  });

  it('materializes and opens a downloaded binary document', async () => {
    const binary: RemoteWorkspaceImportFile = {
      kind: 'binary', path: 'Notes/manual.pdf', sha: 'blob-2', mode: '100644',
      content: new Blob(['pdf']), mediaType: 'application/pdf',
    };
    const binaryManifest = {
      ...manifest,
      files: [{ path: binary.path, sha: binary.sha, size: 3, mode: '100644' as const, kind: 'binary' as const }],
    };
    const runtime = makeRuntime(binary);
    runtime.getManifest.mockResolvedValue(binaryManifest);
    const request = makeRequest({
      node: { ...node, path: binary.path, name: 'manual.pdf' },
    });

    await openRemoteWorkspaceFile(request, current, runtime);
    expect(runtime.cacheFile).toHaveBeenCalledOnce();
    expect(request.openBinaryDocument).toHaveBeenCalledWith('doc-1');
    expect(request.openNote).not.toHaveBeenCalled();
    expect(runtime.listNoteMetadata).not.toHaveBeenCalled();
  });

  it('opens a remote-only file after it has been moved by resolving its original manifest path', async () => {
    const movedNode = { ...node, path: 'Archive/readme.md', parentPath: 'Archive', name: 'readme.md' };
    const sourceFile = manifest.files[0];
    const movedOperation = {
      id: 'remote-path:repo-1:Notes/readme.md', repositoryId: 'repo-1',
      sourcePath: 'Notes/readme.md', currentPath: 'Archive/readme.md',
      sha: sourceFile.sha, mode: sourceFile.mode, size: sourceFile.size, kind: sourceFile.kind, updatedAt: 2,
    };
    const downloaded: RemoteWorkspaceImportFile = {
      kind: 'note', path: sourceFile.path, sha: sourceFile.sha, mode: sourceFile.mode, content: '# Hello',
    };
    const runtime = makeRuntime(downloaded);
    runtime.getPathOperation.mockResolvedValue(movedOperation);
    const request = makeRequest({ node: movedNode });

    await openRemoteWorkspaceFile(request, current, runtime);

    expect(runtime.downloadFile).toHaveBeenCalledWith(
      expect.anything(),
      { headSha: manifest.headSha, files: [{ path: sourceFile.path, sha: sourceFile.sha, size: sourceFile.size, mode: sourceFile.mode }] },
      sourceFile.path,
    );
    expect(runtime.cacheFile).toHaveBeenCalledWith('repo-1', { ...downloaded, path: movedNode.path }, sourceFile);
    expect(request.openNote).toHaveBeenCalledOnce();
  });
});

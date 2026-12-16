import { describe, expect, it, vi } from 'vitest';
import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import type { RemoteRepositoryManifest } from '../../core/domain/remote-manifest';
import type { WorkspaceSnapshot } from '../../core/domain/workspace';
import type { WorkspaceFileNode } from '../../core/domain/workspace-file-system';
import type { GitHubClient } from '../../infrastructure/github/github-client';
import { createDocumentOpenWorkflowController, type DocumentOpenWorkflowDependencies } from './document-open-workflow-controller';

const repository = { id: 'repo-1', owner: 'owner', name: 'repo', defaultBranch: 'main', selectedBranch: 'feature' };
const note: DocumentRecord = {
  id: 'note-1', repositoryId: 'repo-1', title: 'Guide', path: 'Notes/guide.md',
  content: 'body', syncState: 'clean', baseSha: 'note-sha', createdAt: 1, updatedAt: 1,
};
const binary: BinaryDocumentRecord = {
  id: 'binary-1', repositoryId: 'repo-1', title: 'report.pdf', path: 'Docs/report.pdf',
  content: new Blob(['pdf']), mediaType: 'application/pdf', size: 3,
  syncState: 'clean', baseSha: 'binary-sha', createdAt: 1, updatedAt: 1,
};
const workspace: WorkspaceSnapshot = {
  repositories: [repository],
  tabs: [{ id: 'note:note-1', repositoryId: 'repo-1', branch: 'feature', documentType: 'note', documentId: note.id, title: note.title, openedAt: 1 }],
  activeRepositoryId: 'repo-1',
  activeTabId: 'note:note-1',
};
const remoteNode: WorkspaceFileNode = {
  id: 'remote:repo-1:Docs/report.pdf', repositoryId: 'repo-1', path: 'Docs/report.pdf',
  parentPath: 'Docs', name: 'report.pdf', kind: 'file', createdAt: 1, updatedAt: 1,
};

function createHarness(overrides: Partial<DocumentOpenWorkflowDependencies> = {}) {
  const dependencies: DocumentOpenWorkflowDependencies = {
    localRepositoryId: 'local-workspace',
    getWorkspace: vi.fn(() => workspace),
    getNotes: vi.fn(() => [note]),
    getFileNodes: vi.fn(() => []),
    getActiveNote: vi.fn(() => note),
    getActiveTab: vi.fn(() => workspace.tabs[0]),
    getBinaryDocuments: vi.fn(() => ({})),
    readBinaryDocument: vi.fn().mockResolvedValue(binary),
    setBinaryDocuments: vi.fn(),
    setBinaryUiState: vi.fn(),
    openTab: vi.fn(),
    persistWorkspace: vi.fn(),
    remoteOpen: {
      invalidate: vi.fn(),
      beginOperation: vi.fn(() => 7),
      openRemoteFile: vi.fn().mockResolvedValue(undefined),
    },
    refreshRemoteDocument: vi.fn(),
    setStartupRemoteTab: vi.fn(),
    requestConfirmation: vi.fn().mockResolvedValue(true),
    refreshFileNodes: vi.fn().mockResolvedValue(undefined),
    setNotes: vi.fn(),
    openNote: vi.fn(),
    onFileOpened: vi.fn(),
    setStorageError: vi.fn(),
    listWorkspaceTree: vi.fn().mockResolvedValue([]),
    resolveLinkPath: vi.fn(() => 'Docs/report.pdf'),
    getOrigin: vi.fn(() => 'https://gitnotes.pages.dev'),
    getAccessToken: vi.fn(() => 'token'),
    createGitHubClient: vi.fn(() => ({
      getRepositorySnapshot: vi.fn().mockResolvedValue({
        headSha: 'head-2',
        files: [{ path: 'Docs/report.pdf', sha: 'blob-2', size: 3, mode: '100644' }],
      }),
    } as unknown as GitHubClient)),
    createManifest: vi.fn(() => ({ repositoryId: 'repo-1', branch: 'feature', headSha: 'head-2', files: [], capturedAt: 2 } as RemoteRepositoryManifest)),
    getManifest: vi.fn().mockResolvedValue(undefined),
    persistManifestWorkspace: vi.fn().mockResolvedValue(undefined),
    isLogoutInProgress: vi.fn(() => false),
    ...overrides,
  };
  return { controller: createDocumentOpenWorkflowController(dependencies), dependencies };
}

describe('document open workflow controller', () => {
  it('loads an uncached binary document, opens its branch-scoped tab and starts remote validation', async () => {
    const harness = createHarness();
    await harness.controller.openBinaryDocument(binary.id);

    expect(harness.dependencies.remoteOpen.invalidate).toHaveBeenCalledOnce();
    expect(harness.dependencies.readBinaryDocument).toHaveBeenCalledWith(binary.id);
    expect(harness.dependencies.openTab).toHaveBeenCalledWith(expect.objectContaining({
      id: 'binary:binary-1', repositoryId: 'repo-1', branch: 'feature',
    }));
    expect(harness.dependencies.persistWorkspace).toHaveBeenCalledOnce();
    expect(harness.dependencies.setBinaryDocuments).toHaveBeenCalledWith(expect.any(Function));
    expect(harness.dependencies.setStartupRemoteTab).toHaveBeenCalledWith('binary:binary-1:feature');
    expect(harness.dependencies.refreshRemoteDocument).toHaveBeenCalledWith('binary-1', 'binary', 'repo-1', 'feature', 7);
  });

  it('opens a cached note node without a remote materialization request', async () => {
    const node = { ...remoteNode, documentId: note.id };
    const harness = createHarness({ getFileNodes: vi.fn(() => [node]) });
    await harness.controller.openFileNode(node);

    expect(harness.dependencies.openNote).toHaveBeenCalledWith(note);
    expect(harness.dependencies.remoteOpen.openRemoteFile).not.toHaveBeenCalled();
    expect(harness.dependencies.onFileOpened).toHaveBeenCalledOnce();
    expect(harness.dependencies.setStorageError).toHaveBeenLastCalledWith(null);
  });

  it('delegates metadata-only remote file opening and merges a materialized note into state', async () => {
    const harness = createHarness();
    await harness.controller.openFileNode(remoteNode);

    expect(harness.dependencies.remoteOpen.openRemoteFile).toHaveBeenCalledWith(expect.objectContaining({
      node: remoteNode, repository, requireActiveRepository: undefined,
    }));
    const request = vi.mocked(harness.dependencies.remoteOpen.openRemoteFile).mock.calls[0][0];
    request.onNoteMaterialized?.({ ...note, id: 'new-note' });
    const updater = vi.mocked(harness.dependencies.setNotes).mock.calls[0][0];
    expect(typeof updater).toBe('function');
    expect((updater as (notes: DocumentRecord[]) => DocumentRecord[])([note]).map(item => item.id)).toEqual(['note-1', 'new-note']);
  });

  it('resolves a remote internal link against the source tab branch and preserves progress diagnostics', async () => {
    const harness = createHarness({
      getFileNodes: vi.fn(() => []),
      resolveLinkPath: vi.fn(() => 'Docs/report.pdf'),
    });
    expect(harness.controller.openWorkspaceLink('../Docs/report.pdf')).toBe(true);
    await vi.waitFor(() => expect(harness.dependencies.remoteOpen.openRemoteFile).toHaveBeenCalledOnce());

    expect(harness.dependencies.createGitHubClient).toHaveBeenCalledWith('token', 'owner', 'repo');
    expect(harness.dependencies.createManifest).toHaveBeenCalledWith('repo-1', 'feature', expect.objectContaining({ headSha: 'head-2' }));
    expect(harness.dependencies.persistManifestWorkspace).toHaveBeenCalledOnce();
    const request = vi.mocked(harness.dependencies.remoteOpen.openRemoteFile).mock.calls[0][0];
    expect(request.node.path).toBe('Docs/report.pdf');
    expect(request.repository.selectedBranch).toBe('feature');
    request.onProgress?.('blobDownload', 'downloaded');
    expect(harness.dependencies.setStorageError).not.toHaveBeenCalled();
  });

  it('reports exact-path misses with the internal-link diagnostic context', async () => {
    const harness = createHarness({
      createGitHubClient: vi.fn(() => ({
        getRepositorySnapshot: vi.fn().mockResolvedValue({
          headSha: 'head-2',
          files: [{ path: 'Archive/report.pdf', sha: 'blob-2', size: 3, mode: '100644' }],
        }),
      } as unknown as GitHubClient)),
    });
    harness.controller.openWorkspaceLink('Docs/report.pdf');
    await vi.waitFor(() => expect(harness.dependencies.setStorageError).toHaveBeenCalled());
    expect(harness.dependencies.setStorageError).toHaveBeenCalledWith(expect.stringContaining('GitNotes internal-link diagnostic'));
    expect(harness.dependencies.setStorageError).toHaveBeenCalledWith(expect.stringContaining('branch: feature'));
    expect(harness.dependencies.setStorageError).toHaveBeenCalledWith(expect.stringContaining('Target path is absent'));
  });

  it('does not continue a remote internal-link lookup after logout starts', async () => {
    const harness = createHarness({ isLogoutInProgress: vi.fn(() => true) });
    harness.controller.openWorkspaceLink('Docs/report.pdf');
    await vi.waitFor(() => expect(harness.dependencies.createGitHubClient).toHaveBeenCalledOnce());
    expect(harness.dependencies.persistManifestWorkspace).not.toHaveBeenCalled();
    expect(harness.dependencies.remoteOpen.openRemoteFile).not.toHaveBeenCalled();
  });
});

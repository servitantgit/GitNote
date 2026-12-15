import { describe, expect, it, vi } from 'vitest';
import type { DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceRepository, WorkspaceSnapshot } from '../../core/domain/workspace';
import type { RemoteFileBaseline } from '../../core/domain/working-tree';
import type { GitHubClient } from '../../infrastructure/github/github-client';
import { createRemoteDocumentRefreshController, type RemoteDocumentRefreshDependencies } from './remote-document-refresh-controller';

const repository = {
  id: 'github:owner/notes#main', owner: 'owner', name: 'notes',
  defaultBranch: 'main', selectedBranch: 'main', lastKnownHead: 'head-old',
} as WorkspaceRepository;
const workspace = {
  repositories: [repository], tabs: [], activeRepositoryId: repository.id, activeTabId: null,
} as WorkspaceSnapshot;
const note = {
  id: 'note-1', repositoryId: repository.id, path: 'note.md', title: 'Note',
  content: 'local', baseSha: 'sha-old', baseMode: '100644', syncState: 'clean',
} as DocumentRecord;
const baseline: RemoteFileBaseline = {
  id: `${repository.id}:note.md`, repositoryId: repository.id, path: 'note.md',
  sha: 'sha-old', mode: '100644', documentId: note.id, kind: 'note',
};

function createHarness(overrides: Partial<RemoteDocumentRefreshDependencies> = {}) {
  const snapshot = { headSha: 'head-new', files: [{ path: 'note.md', sha: 'sha-new', mode: '100644' }] };
  const client = { getRepositorySnapshot: vi.fn().mockResolvedValue(snapshot) } as unknown as GitHubClient;
  const setNotes = vi.fn();
  const setBinaryDocuments = vi.fn();
  const setBinaryUiState = vi.fn();
  const setStorageError = vi.fn();
  const getBaseline = vi.fn().mockResolvedValue(baseline);
  const resolveConflict = vi.fn().mockResolvedValue({ updatedDocumentIds: [note.id], removedDocumentIds: [], createdDocumentIds: [] });
  const dependencies: RemoteDocumentRefreshDependencies = {
    getWorkspace: () => workspace,
    getNotes: () => [note],
    getBinaryDocuments: () => ({}),
    getBinaryUiState: () => ({}),
    dirtyNoteIds: new Set(),
    dirtyTitleNoteIds: new Set(),
    deleteEditorState: vi.fn(),
    deleteScrollPosition: vi.fn(),
    commands: { registerRepository: vi.fn(), closeTab: vi.fn() },
    getAccessToken: () => 'token',
    createClient: vi.fn(() => client),
    readNote: vi.fn().mockResolvedValue(note),
    readBinaryDocument: vi.fn(),
    readBinaryDocumentIfPresent: vi.fn().mockResolvedValue(null),
    getBaseline,
    downloadRemoteFile: vi.fn().mockResolvedValue({ path: 'note.md', sha: 'sha-new' }),
    resolveConflict,
    requestVersionChoice: vi.fn().mockResolvedValue('remote'),
    flushPendingNoteSaves: vi.fn().mockResolvedValue(undefined),
    persistWorkspace: vi.fn(),
    refreshFileNodes: vi.fn().mockResolvedValue(undefined),
    isLatest: () => true,
    setNotes,
    setBinaryDocuments,
    setBinaryUiState,
    setStorageError,
    ...overrides,
  };
  return { dependencies, client, getBaseline, resolveConflict, setNotes, setStorageError };
}

describe('createRemoteDocumentRefreshController', () => {
  it('stops after the repository snapshot when the open operation is stale', async () => {
    const harness = createHarness({ isLatest: () => false });
    const refresh = createRemoteDocumentRefreshController(harness.dependencies);

    await refresh(note.id, 'note', repository.id, 'main', 7);

    expect(harness.client.getRepositorySnapshot).toHaveBeenCalledOnce();
    expect(harness.getBaseline).not.toHaveBeenCalled();
    expect(harness.resolveConflict).not.toHaveBeenCalled();
  });

  it('downloads and applies the remote version, then refreshes in-memory note state', async () => {
    const harness = createHarness();
    const refresh = createRemoteDocumentRefreshController(harness.dependencies);

    await refresh(note.id, 'note', repository.id, 'main', 7);

    expect(harness.resolveConflict).toHaveBeenCalledWith(
      repository.id,
      expect.objectContaining({ kind: 'modified', path: 'note.md', baseSha: 'sha-old', remoteSha: 'sha-new' }),
      expect.objectContaining({ path: 'note.md', sha: 'sha-new' }),
      'take-remote',
    );
    expect(harness.setNotes).toHaveBeenCalledOnce();
    expect(harness.setStorageError).toHaveBeenCalledWith(null);
  });

  it('reports an ambiguous remote move instead of choosing an arbitrary same-name file', async () => {
    const harness = createHarness({
      getBaseline: vi.fn().mockResolvedValue({ ...baseline, path: 'old/note.md' }),
      createClient: vi.fn(() => ({
        getRepositorySnapshot: vi.fn().mockResolvedValue({
          headSha: 'head-new',
          files: [
            { path: 'one/note.md', sha: 'sha-one', mode: '100644' },
            { path: 'two/note.md', sha: 'sha-two', mode: '100644' },
          ],
        }),
      }) as unknown as GitHubClient),
    });
    const refresh = createRemoteDocumentRefreshController(harness.dependencies);

    await refresh(note.id, 'note', repository.id, 'main', 7);

    expect(harness.setStorageError).toHaveBeenCalledWith(expect.stringContaining('відповідник неоднозначний'));
    expect(harness.resolveConflict).not.toHaveBeenCalled();
  });
});

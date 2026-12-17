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
  const registerRepository = vi.fn();
  const createManifest = vi.fn((_repositoryId, branch, snapshot) => ({
    repositoryId: _repositoryId, branch, headSha: snapshot.headSha, files: [], capturedAt: 1,
  }));
  const persistManifest = vi.fn().mockResolvedValue(undefined);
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
    commands: { registerRepository, closeTab: vi.fn() },
    getAccessToken: () => 'token',
    createClient: vi.fn(() => client),
    readNote: vi.fn().mockResolvedValue(note),
    readBinaryDocumentIfPresent: vi.fn().mockResolvedValue(null),
    getBaseline,
    downloadRemoteFile: vi.fn().mockResolvedValue({ path: 'note.md', sha: 'sha-new' }),
    createManifest,
    persistManifest,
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
  return { dependencies, client, getBaseline, resolveConflict, setNotes, setStorageError, createManifest, persistManifest, registerRepository };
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
    expect(harness.createManifest).toHaveBeenCalledWith(repository.id, 'main', expect.objectContaining({ headSha: 'head-new' }));
    expect(harness.persistManifest).toHaveBeenCalledWith(expect.objectContaining({ headSha: 'head-new' }));
    expect(harness.setStorageError).toHaveBeenCalledWith(null);
  });


  it('persists the latest branch manifest when the open file is unchanged but other remote paths changed', async () => {
    const snapshot = {
      headSha: 'head-new',
      files: [
        { path: 'note.md', sha: 'sha-old', size: 5, mode: '100644' as const },
        { path: 'new-remote-file.md', sha: 'sha-added', size: 8, mode: '100644' as const },
      ],
    };
    const client = { getRepositorySnapshot: vi.fn().mockResolvedValue(snapshot) } as unknown as GitHubClient;
    const harness = createHarness({
      createClient: vi.fn(() => client),
      getNotes: () => [{ ...note, syncState: 'clean' }],
      readNote: vi.fn().mockResolvedValue({ ...note, syncState: 'clean' }),
      downloadRemoteFile: vi.fn().mockResolvedValue({ path: 'note.md', sha: 'sha-old' }),
    });
    const refresh = createRemoteDocumentRefreshController(harness.dependencies);

    await refresh(note.id, 'note', repository.id, 'main', 7);

    expect(harness.dependencies.downloadRemoteFile).not.toHaveBeenCalled();
    expect(harness.persistManifest).toHaveBeenCalledWith(expect.objectContaining({ headSha: 'head-new' }));
    expect(harness.registerRepository).toHaveBeenCalledWith({ ...repository, lastKnownHead: 'head-new' });
    expect(harness.dependencies.refreshFileNodes).toHaveBeenCalledWith(repository.id);
  });

  it('does not interrupt edits made after open began when the remote baseline is unchanged', async () => {
    let currentNote: DocumentRecord = { ...note, syncState: 'clean' };
    let releaseRead: (() => void) | undefined;
    const dirtyNoteIds = new Set<string>();
    const snapshot = {
      headSha: 'head-new',
      files: [{ path: 'note.md', sha: 'sha-old', size: 5, mode: '100644' as const }],
    };
    const client = { getRepositorySnapshot: vi.fn().mockResolvedValue(snapshot) } as unknown as GitHubClient;
    const harness = createHarness({
      createClient: vi.fn(() => client),
      getNotes: () => [currentNote],
      dirtyNoteIds,
      readNote: vi.fn(() => new Promise<DocumentRecord | null>(resolve => {
        releaseRead = () => resolve(currentNote);
      })),
    });
    const refresh = createRemoteDocumentRefreshController(harness.dependencies);

    const pending = refresh(note.id, 'note', repository.id, 'main', 7);
    expect(releaseRead).toBeTypeOf('function');

    currentNote = { ...currentNote, content: 'edited after open started' };
    dirtyNoteIds.add(note.id);
    releaseRead!();
    await pending;

    expect(harness.dependencies.downloadRemoteFile).not.toHaveBeenCalled();
    expect(harness.dependencies.requestVersionChoice).not.toHaveBeenCalled();
    expect(harness.resolveConflict).not.toHaveBeenCalled();
    expect(harness.persistManifest).toHaveBeenCalledWith(expect.objectContaining({ headSha: 'head-new' }));
    expect(harness.dependencies.refreshFileNodes).toHaveBeenCalledWith(repository.id);
  });

  it('honors an explicit remote choice even when the baseline is unchanged', async () => {
    const snapshot = {
      headSha: 'head-new',
      files: [{ path: 'note.md', sha: 'sha-old', size: 5, mode: '100644' as const }],
    };
    const client = { getRepositorySnapshot: vi.fn().mockResolvedValue(snapshot) } as unknown as GitHubClient;
    const harness = createHarness({
      createClient: vi.fn(() => client),
      getNotes: () => [{ ...note, syncState: 'clean' }],
      readNote: vi.fn().mockResolvedValue({ ...note, syncState: 'clean' }),
    });
    const refresh = createRemoteDocumentRefreshController(harness.dependencies);

    await refresh(note.id, 'note', repository.id, 'main', 7, 'remote');

    expect(harness.dependencies.downloadRemoteFile).toHaveBeenCalledOnce();
    expect(harness.resolveConflict).toHaveBeenCalledWith(
      repository.id,
      expect.objectContaining({ path: 'note.md', remoteSha: 'sha-old' }),
      expect.objectContaining({ path: 'note.md' }),
      'take-remote',
    );
  });

  it('still asks about a draft that existed before open when the remote baseline is unchanged', async () => {
    const localDraft = { ...note, syncState: 'local' as const };
    const snapshot = {
      headSha: 'head-new',
      files: [{ path: 'note.md', sha: 'sha-old', size: 5, mode: '100644' as const }],
    };
    const client = { getRepositorySnapshot: vi.fn().mockResolvedValue(snapshot) } as unknown as GitHubClient;
    const harness = createHarness({
      createClient: vi.fn(() => client),
      getNotes: () => [localDraft],
      readNote: vi.fn().mockResolvedValue(localDraft),
      downloadRemoteFile: vi.fn().mockResolvedValue({ path: 'note.md', sha: 'sha-old' }),
    });
    const refresh = createRemoteDocumentRefreshController(harness.dependencies);

    await refresh(note.id, 'note', repository.id, 'main', 7);

    expect(harness.dependencies.requestVersionChoice).toHaveBeenCalledOnce();
    expect(harness.resolveConflict).toHaveBeenCalledWith(
      repository.id,
      expect.objectContaining({ kind: 'modified', path: 'note.md', baseSha: 'sha-old', remoteSha: 'sha-old' }),
      expect.objectContaining({ path: 'note.md' }),
      'take-remote',
    );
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

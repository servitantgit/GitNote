import { describe, expect, it, vi } from 'vitest';
import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceRepository, WorkspaceSnapshot } from '../../core/domain/workspace';
import type { RemoteRepositoryChange, RemoteRepositoryInspection } from '../../core/domain/remote-repository';
import type { GitHubClient } from '../../infrastructure/github/github-client';
import { createRemoteWorkspaceSyncController, type RemoteWorkspaceSyncDependencies } from './remote-workspace-sync-controller';

const repository: WorkspaceRepository = {
  id: 'github:owner/notes#main', owner: 'owner', name: 'notes',
  defaultBranch: 'main', selectedBranch: 'main', lastKnownHead: 'head-1',
};
const workspace: WorkspaceSnapshot = {
  repositories: [repository],
  tabs: [{ id: 'note:note-1', repositoryId: repository.id, branch: 'main', documentType: 'note', documentId: 'note-1', title: 'Note', openedAt: 1 }],
  activeRepositoryId: repository.id,
  activeTabId: 'note:note-1',
};
const note: DocumentRecord = {
  id: 'note-1', repositoryId: repository.id, path: 'note.md', title: 'Note',
  content: 'local', baseSha: 'sha-1', syncState: 'dirty', createdAt: 1, updatedAt: 1,
};
const conflict: RemoteRepositoryChange = {
  id: 'modified:note.md', kind: 'modified', path: 'note.md',
  baseSha: 'sha-1', remoteSha: 'sha-2', conflictsWithLocal: true,
};

function createHarness(overrides: Partial<RemoteWorkspaceSyncDependencies> = {}) {
  const context = {
    activeRepositoryId: repository.id,
    activeRepository: repository,
    workspace,
    notes: [note],
    binaryDocuments: {},
    binaryUiState: {},
    remoteInspection: { headSha: 'head-2', hasNewCommits: true, changes: [conflict] } as RemoteRepositoryInspection,
    remoteChecking: false,
    saveState: 'saved' as const,
  };
  const setRemoteChecking = vi.fn();
  const setRemoteCheckError = vi.fn();
  const setWorkingTreeNotice = vi.fn();
  const setWorkingTreeError = vi.fn();
  const setStorageError = vi.fn();
  const setRemoteInspection = vi.fn();
  const closeTab = vi.fn();
  const registerRepository = vi.fn();
  const updateTab = vi.fn();
  const deleteEditorState = vi.fn();
  const deleteScrollPosition = vi.fn();
  const resolveConflict = vi.fn().mockResolvedValue({ updatedDocumentIds: ['note-1'], removedDocumentIds: [], createdDocumentIds: [] });
  const inspect = vi.fn().mockResolvedValue({ headSha: 'head-2', hasNewCommits: false, changes: [] });
  const inspectSnapshot = vi.fn().mockResolvedValue({ headSha: 'head-2', hasNewCommits: true, changes: [] });
  const applyChanges = vi.fn().mockResolvedValue({ added: 0, updated: 0, deleted: 0, conflicts: 0, removedDocumentIds: [], updatedDocumentIds: [] });
  const getBranchHead = vi.fn().mockResolvedValue('head-2');
  const getRepositorySnapshot = vi.fn().mockResolvedValue({ headSha: 'head-2', files: [] });
  const downloadSnapshot = vi.fn().mockResolvedValue({
    headSha: 'head-2', files: [], tree: { headSha: 'head-2', files: [] },
  });
  const dependencies: RemoteWorkspaceSyncDependencies = {
    getContext: () => context,
    getAccessToken: () => 'token',
    createClient: vi.fn(() => ({ getBranchHead, getRepositorySnapshot }) as unknown as GitHubClient),
    readWorkingTree: vi.fn().mockResolvedValue([]),
    inspect,
    inspectSnapshot,
    readMaterializedBaselines: vi.fn().mockResolvedValue(new Map()),
    applyChanges,
    downloadSnapshot,
    downloadFile: vi.fn().mockResolvedValue({ path: 'note.md', sha: 'sha-2', mode: '100644', kind: 'note', content: 'remote' }),
    applyRefresh: vi.fn().mockResolvedValue({ added: 0, updated: 1, deleted: 0, conflicts: 0, removedDocumentIds: [] }),
    persistManifest: vi.fn().mockResolvedValue(undefined),
    createManifest: vi.fn((repositoryId: string, branch: string, snapshot: { headSha: string; files: unknown[] }) => ({ repositoryId, branch, headSha: snapshot.headSha, files: snapshot.files, capturedAt: 1 }) as never),
    resolveConflict,
    readNotes: vi.fn().mockResolvedValue([note]),
    readBinaryDocuments: vi.fn().mockResolvedValue([]),
    flushPendingNoteSaves: vi.fn().mockResolvedValue(undefined),
    commands: {
      getSnapshot: () => workspace,
      registerRepository,
      closeTab,
      updateTab,
    },
    deleteEditorState,
    deleteScrollPosition,
    dirtyNoteIds: new Set(['note-1']),
    dirtyTitleNoteIds: new Set(),
    persistWorkspace: vi.fn(),
    refreshFileNodes: vi.fn().mockResolvedValue(undefined),
    requestConfirmation: vi.fn().mockResolvedValue(true),
    setNotes: vi.fn(),
    setBinaryDocuments: vi.fn(),
    setBinaryUiState: vi.fn(),
    setRemoteInspection,
    setRemoteChecking,
    setResolvingRemoteChangeId: vi.fn(),
    setRemoteCheckError,
    setWorkingTreeNotice,
    setWorkingTreeError,
    setStorageError,
    ...overrides,
  };
  return {
    context, dependencies, setRemoteChecking, setRemoteCheckError, setWorkingTreeNotice,
    setRemoteInspection, closeTab, registerRepository, deleteEditorState, deleteScrollPosition,
    resolveConflict, inspect, inspectSnapshot, applyChanges, getBranchHead, getRepositorySnapshot, downloadSnapshot,
  };
}

describe('createRemoteWorkspaceSyncController', () => {
  it('inspects the selected branch after flushing note saves and includes unsaved binary changes', async () => {
    const binary = {
      id: 'binary-1', repositoryId: repository.id, path: 'report.xlsx', title: 'report.xlsx',
      content: new Blob(), mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size: 0, baseSha: 'binary-sha', syncState: 'clean', createdAt: 1, updatedAt: 1,
    } as BinaryDocumentRecord;
    const harness = createHarness({
      getContext: () => ({
        ...createHarness().dependencies.getContext(),
        binaryDocuments: { [binary.id]: binary },
        binaryUiState: { [binary.id]: { dirty: true, saveState: 'saved' as const, printRequest: 0, downloadRequest: 0 } },
      }),
    });

    await createRemoteWorkspaceSyncController(harness.dependencies).inspectRemoteRepository();

    expect(harness.dependencies.flushPendingNoteSaves).toHaveBeenCalledOnce();
    expect(harness.inspect).toHaveBeenCalledWith(
      expect.anything(), repository.id, 'main', 'head-1',
      [expect.objectContaining({ documentId: binary.id, documentKind: 'binary', path: 'report.xlsx', baseSha: 'binary-sha' })],
    );
    expect(harness.setRemoteInspection).toHaveBeenCalledWith(expect.objectContaining({ headSha: 'head-2' }));
    expect(harness.setRemoteChecking).toHaveBeenLastCalledWith(false);
  });

  it('reports a missing GitHub token and always clears the checking state', async () => {
    const harness = createHarness({ getAccessToken: () => null });

    await createRemoteWorkspaceSyncController(harness.dependencies).inspectRemoteRepository();

    expect(harness.inspect).not.toHaveBeenCalled();
    expect(harness.setRemoteCheckError).toHaveBeenCalledWith(expect.stringContaining('Авторизація GitHub відсутня'));
    expect(harness.setRemoteChecking).toHaveBeenLastCalledWith(false);
  });

  it('does not inspect the local workspace', async () => {
    const harness = createHarness({
      getContext: () => ({ ...createHarness().dependencies.getContext(), activeRepositoryId: 'local-workspace' }),
    });

    await createRemoteWorkspaceSyncController(harness.dependencies).inspectRemoteRepository();

    expect(harness.dependencies.flushPendingNoteSaves).not.toHaveBeenCalled();
    expect(harness.inspect).not.toHaveBeenCalled();
    expect(harness.setRemoteChecking).not.toHaveBeenCalled();
  });

  it('refreshes the repository, publishes the next inspection and advances the known head', async () => {
    const harness = createHarness();
    const controller = createRemoteWorkspaceSyncController(harness.dependencies);

    await controller.refreshRemoteRepository();

    expect(harness.dependencies.applyRefresh).toHaveBeenCalledWith(repository.id, [], new Set());
    expect(harness.dependencies.persistManifest).toHaveBeenCalledOnce();
    expect(harness.registerRepository).toHaveBeenCalledWith({ ...repository, lastKnownHead: 'head-2' });
    expect(harness.setRemoteInspection).toHaveBeenCalledWith(expect.objectContaining({ headSha: 'head-2' }));
    expect(harness.setWorkingTreeNotice).toHaveBeenCalledWith(expect.stringContaining('Конфліктів: 0'));
    expect(harness.setRemoteChecking).toHaveBeenLastCalledWith(false);
  });

  it('does not apply a downloaded snapshot when its HEAD differs from the inspection', async () => {
    const harness = createHarness({
      downloadSnapshot: vi.fn().mockResolvedValue({
        headSha: 'head-3', files: [], tree: { headSha: 'head-3', files: [] },
      }),
    });
    const controller = createRemoteWorkspaceSyncController(harness.dependencies);

    await controller.refreshRemoteRepository();

    expect(harness.dependencies.applyRefresh).not.toHaveBeenCalled();
    expect(harness.setRemoteCheckError).toHaveBeenCalledWith(expect.stringContaining('змінилася під час оновлення'));
    expect(harness.registerRepository).not.toHaveBeenCalled();
  });

  it('requires explicit confirmation before taking a remote version', async () => {
    const requestConfirmation = vi.fn().mockResolvedValue(false);
    const harness = createHarness({ requestConfirmation });

    await createRemoteWorkspaceSyncController(harness.dependencies).resolveRemoteConflict(conflict, 'take-remote');

    expect(requestConfirmation).toHaveBeenCalledOnce();
    expect(harness.dependencies.downloadFile).not.toHaveBeenCalled();
    expect(harness.resolveConflict).not.toHaveBeenCalled();
    expect(harness.setRemoteChecking).not.toHaveBeenCalled();
  });

  it('rejects conflict resolution when GitHub HEAD changed after inspection', async () => {
    const createClient = vi.fn(() => ({
      getRepositorySnapshot: vi.fn().mockResolvedValue({ headSha: 'head-3', files: [] }),
    }) as unknown as GitHubClient);
    const harness = createHarness({ createClient });

    await createRemoteWorkspaceSyncController(harness.dependencies).resolveRemoteConflict(conflict, 'keep-local');

    expect(harness.dependencies.downloadFile).not.toHaveBeenCalled();
    expect(harness.resolveConflict).not.toHaveBeenCalled();
    expect(harness.setRemoteCheckError).toHaveBeenCalledWith(expect.stringContaining('змінилася після перевірки'));
    expect(harness.setRemoteChecking).toHaveBeenLastCalledWith(false);
  });

  it('clears editor state and closes tabs for documents removed by refresh', async () => {
    const harness = createHarness({
      applyRefresh: vi.fn().mockResolvedValue({ added: 0, updated: 0, deleted: 1, conflicts: 0, removedDocumentIds: ['note-1'] }),
      readNotes: vi.fn().mockResolvedValue([]),
    });

    await createRemoteWorkspaceSyncController(harness.dependencies).refreshRemoteRepository();

    expect(harness.deleteEditorState).toHaveBeenCalledWith('note-1');
    expect(harness.deleteScrollPosition).toHaveBeenCalledWith('note-1');
    expect(harness.closeTab).toHaveBeenCalledWith('note:note-1');
    expect(harness.closeTab).toHaveBeenCalledWith('binary:note-1');
  });

  it('auto-check does not read the tree when the branch head is unchanged', async () => {
    const harness = createHarness();
    harness.getBranchHead.mockResolvedValue('head-1');

    await createRemoteWorkspaceSyncController(harness.dependencies).autoRefreshRemoteRepository();

    expect(harness.getBranchHead).toHaveBeenCalledWith('main');
    expect(harness.getRepositorySnapshot).not.toHaveBeenCalled();
    expect(harness.applyChanges).not.toHaveBeenCalled();
    expect(harness.setRemoteChecking).toHaveBeenLastCalledWith(false);
  });

  it('auto-check projects added remote files without downloading their bodies', async () => {
    const added = { path: 'Нова папка/файл-1.md', sha: 'added-1', size: 10, mode: '100644', kind: 'note' };
    const harness = createHarness();
    harness.getRepositorySnapshot.mockResolvedValue({ headSha: 'head-2', files: [added] });
    harness.inspectSnapshot
      .mockResolvedValueOnce({ headSha: 'head-2', hasNewCommits: true, changes: [{ id: 'added:Нова папка/файл-1.md', kind: 'added', path: added.path, remoteSha: added.sha, conflictsWithLocal: false }] })
      .mockResolvedValueOnce({ headSha: 'head-2', hasNewCommits: false, changes: [] });
    harness.applyChanges.mockResolvedValue({ added: 1, updated: 0, deleted: 0, conflicts: 0, removedDocumentIds: [], updatedDocumentIds: [] });

    await createRemoteWorkspaceSyncController(harness.dependencies).autoRefreshRemoteRepository();

    expect(harness.dependencies.downloadFile).not.toHaveBeenCalled();
    expect(harness.applyChanges).toHaveBeenCalledWith(repository.id, expect.objectContaining({ added: [added], updated: [], deletedPaths: [] }));
    expect(harness.registerRepository).toHaveBeenCalledWith({ ...repository, lastKnownHead: 'head-2' });
    expect(harness.dependencies.refreshFileNodes).toHaveBeenCalledWith(repository.id);
  });

  it('auto-check preserves a dirty local file and surfaces the remote conflict', async () => {
    const harness = createHarness({
      readWorkingTree: vi.fn().mockResolvedValue([{ id: 'modified:note-1', kind: 'modified', documentId: 'note-1', documentKind: 'note', path: 'note.md', baseSha: 'sha-1' }]),
      readMaterializedBaselines: vi.fn().mockResolvedValue(new Map([['note.md', { sha: 'sha-1', kind: 'note' as const, documentId: 'note-1' }]])),
    });
    harness.inspectSnapshot
      .mockResolvedValueOnce({ headSha: 'head-2', hasNewCommits: true, changes: [conflict] })
      .mockResolvedValueOnce({ headSha: 'head-2', hasNewCommits: false, changes: [conflict] });
    harness.applyChanges.mockResolvedValue({ added: 0, updated: 0, deleted: 0, conflicts: 1, removedDocumentIds: [], updatedDocumentIds: ['note-1'] });

    await createRemoteWorkspaceSyncController(harness.dependencies).autoRefreshRemoteRepository();

    expect(harness.dependencies.downloadFile).not.toHaveBeenCalled();
    expect(harness.applyChanges).toHaveBeenCalledWith(repository.id, expect.objectContaining({
      updated: [], conflictingPaths: new Set(['note.md']),
    }));
    expect(harness.setRemoteInspection).toHaveBeenLastCalledWith(expect.objectContaining({ changes: [conflict] }));
  });

  it('auto-check failure keeps the cached workspace usable and clears checking', async () => {
    const harness = createHarness();
    harness.getBranchHead.mockRejectedValue(new Error('offline'));

    await expect(createRemoteWorkspaceSyncController(harness.dependencies).autoRefreshRemoteRepository()).resolves.toBeUndefined();

    expect(harness.applyChanges).not.toHaveBeenCalled();
    expect(harness.setRemoteCheckError).toHaveBeenCalledWith('offline');
    expect(harness.setRemoteChecking).toHaveBeenLastCalledWith(false);
  });

  it('auto-check does not race a Working Tree commit', async () => {
    const harness = createHarness({
      getContext: () => ({ ...createHarness().dependencies.getContext(), workingTreeCommitting: true }),
    });

    await createRemoteWorkspaceSyncController(harness.dependencies).autoRefreshRemoteRepository();

    expect(harness.getBranchHead).not.toHaveBeenCalled();
    expect(harness.setRemoteChecking).not.toHaveBeenCalled();
  });

  it('auto-check treats a unique remote rename as a move, not delete plus add', async () => {
    const moved = { path: 'Work Notes/note.md', sha: 'sha-2', size: 10, mode: '100644', kind: 'note' };
    const harness = createHarness({
      readMaterializedBaselines: vi.fn().mockResolvedValue(new Map([['note.md', { sha: 'sha-1', kind: 'note' as const, documentId: 'note-1' }]])),
    });
    harness.getRepositorySnapshot.mockResolvedValue({ headSha: 'head-2', files: [moved] });
    harness.inspectSnapshot
      .mockResolvedValueOnce({ headSha: 'head-2', hasNewCommits: true, changes: [
        { id: 'deleted:note.md', kind: 'deleted', path: 'note.md', baseSha: 'sha-1', conflictsWithLocal: false },
        { id: 'added:Work Notes/note.md', kind: 'added', path: moved.path, remoteSha: 'sha-2', conflictsWithLocal: false },
      ] })
      .mockResolvedValueOnce({ headSha: 'head-2', hasNewCommits: false, changes: [] });
    harness.applyChanges.mockResolvedValue({ added: 0, updated: 1, deleted: 0, conflicts: 0, removedDocumentIds: [], updatedDocumentIds: ['note-1'] });

    await createRemoteWorkspaceSyncController(harness.dependencies).autoRefreshRemoteRepository();

    expect(harness.applyChanges).toHaveBeenCalledWith(repository.id, expect.objectContaining({
      added: [], deletedPaths: [],
      moves: [expect.objectContaining({ previousPath: 'note.md', file: moved })],
    }));
  });
});

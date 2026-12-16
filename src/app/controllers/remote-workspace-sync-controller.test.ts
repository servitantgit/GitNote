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
  const downloadSnapshot = vi.fn().mockResolvedValue({
    headSha: 'head-2', files: [], tree: { headSha: 'head-2', files: [] },
  });
  const dependencies: RemoteWorkspaceSyncDependencies = {
    getContext: () => context,
    getAccessToken: () => 'token',
    createClient: vi.fn(() => ({ getRepositorySnapshot: vi.fn().mockResolvedValue({ headSha: 'head-2', files: [] }) }) as unknown as GitHubClient),
    readWorkingTree: vi.fn().mockResolvedValue([]),
    inspect,
    downloadSnapshot,
    downloadFile: vi.fn().mockResolvedValue({ path: 'note.md', sha: 'sha-2', mode: '100644', kind: 'note', content: 'remote' }),
    applyRefresh: vi.fn().mockResolvedValue({ added: 0, updated: 1, deleted: 0, conflicts: 0, removedDocumentIds: [] }),
    persistManifest: vi.fn().mockResolvedValue(undefined),
    createManifest: vi.fn(() => ({}) as never),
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
    resolveConflict, inspect, downloadSnapshot,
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
});

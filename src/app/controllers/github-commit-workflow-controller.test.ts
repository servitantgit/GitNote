import { describe, expect, it, vi } from 'vitest';
import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceRepository, WorkspaceSnapshot } from '../../core/domain/workspace';
import type { WorkingTreeChange } from '../../core/domain/working-tree';
import { GitHubConflictError, type GitHubClient } from '../../infrastructure/github/github-client';
import {
  createGitHubCommitWorkflowController,
  type GitHubCommitWorkflowContext,
  type GitHubCommitWorkflowDependencies,
} from './github-commit-workflow-controller';

const repository: WorkspaceRepository = {
  id: 'owner/repo',
  owner: 'owner',
  name: 'repo',
  defaultBranch: 'main',
  selectedBranch: 'main',
  lastKnownHead: 'head-1',
};
const note: DocumentRecord = {
  id: 'note-1', repositoryId: repository.id, title: 'Note', content: 'body',
  path: 'Notes/note.md', syncState: 'dirty', createdAt: 1, updatedAt: 2,
};
const binary: BinaryDocumentRecord = {
  id: 'binary-1', repositoryId: repository.id, title: 'report.docx',
  path: 'Documents/report.docx', content: new Blob(['body']), mediaType: 'application/docx',
  size: 4, syncState: 'dirty', createdAt: 1, updatedAt: 2,
};
const workspace: WorkspaceSnapshot = {
  repositories: [repository],
  tabs: [{ id: 'note:note-1', repositoryId: repository.id, branch: 'main', documentType: 'note', documentId: note.id, noteId: note.id, title: note.title, openedAt: 1 }],
  activeRepositoryId: repository.id,
  activeTabId: 'note:note-1',
};

function createHarness(overrides: Partial<GitHubCommitWorkflowDependencies> = {}) {
  const context: GitHubCommitWorkflowContext = {
    localRepositoryId: 'local-workspace',
    workspace,
    activeRepositoryId: repository.id,
    activeRepository: repository,
    notes: [note],
    binaryDocuments: { [binary.id]: binary },
    binaryUiState: { [binary.id]: { dirty: false, saveState: 'saved', printRequest: 0, downloadRequest: 0 } },
    saveState: 'saved',
    workingTreeCommitting: false,
  };
  const changes: WorkingTreeChange[] = [{
    id: 'modified:note-1', kind: 'modified', documentId: note.id, documentKind: 'note',
    path: note.path!, baseSha: 'base-1',
  }];
  const committed = {
    commit: { sha: 'commit-1234567', url: 'https://github.com/owner/repo/commit/commit-1234567', files: [] },
    changeCount: 1,
    documents: [{ id: note.id, kind: 'note' as const, path: note.path!, mode: '100644' as const, updatedAt: note.updatedAt, contentSnapshot: note.content, baseSha: 'blob-1' }],
  };
  const dependencies: GitHubCommitWorkflowDependencies = {
    getContext: vi.fn(() => context),
    getAccessToken: vi.fn(() => 'token'),
    createClient: vi.fn(() => ({} as GitHubClient)),
    flushPendingNoteSaves: vi.fn().mockResolvedValue(undefined),
    readNote: vi.fn().mockResolvedValue({ ...note, syncState: 'clean' }),
    readBinaryDocument: vi.fn().mockResolvedValue({ ...binary, syncState: 'clean' }),
    commitDocument: vi.fn().mockResolvedValue({ commit: { sha: 'commit-1234567', files: [] }, document: { id: note.id, kind: 'note', path: note.path!, mode: '100644', updatedAt: note.updatedAt, contentSnapshot: note.content, baseSha: 'blob-1' } }),
    executeTreeCommit: vi.fn().mockResolvedValue(committed),
    refreshWorkingTree: vi.fn(async operation => operation()),
    readWorkingTree: vi.fn().mockResolvedValue(changes),
    requestCommitMessage: vi.fn().mockResolvedValue('Update notes'),
    runCommit: vi.fn(async operation => operation()),
    registerRepository: vi.fn(),
    persistWorkspace: vi.fn(),
    refreshCommitHistory: vi.fn(),
    clearRemoteInspection: vi.fn(),
    inspectRemoteRepository: vi.fn().mockResolvedValue(undefined),
    setNotes: vi.fn(),
    setBinaryDocuments: vi.fn(),
    setBinaryUiState: vi.fn(),
    setStorageError: vi.fn(),
    setWorkingTreeNotice: vi.fn(),
    setWorkingTreeError: vi.fn(),
    ...overrides,
  };
  return { controller: createGitHubCommitWorkflowController(dependencies), dependencies, context, committed };
}

describe('GitHub commit workflow controller', () => {
  it('commits the active note and publishes the returned branch head', async () => {
    const harness = createHarness();
    await harness.controller.saveActiveDocumentToGitHub(note.id, 'note');

    expect(harness.dependencies.flushPendingNoteSaves).toHaveBeenCalledOnce();
    expect(harness.dependencies.commitDocument).toHaveBeenCalledWith(
      expect.anything(), repository.id, 'main', 'head-1', note.id, 'Update Notes/note.md',
    );
    expect(harness.dependencies.registerRepository).toHaveBeenCalledWith({ ...repository, lastKnownHead: 'commit-1234567' });
    expect(harness.dependencies.refreshCommitHistory).toHaveBeenCalledOnce();
    expect(harness.dependencies.clearRemoteInspection).toHaveBeenCalledOnce();
  });

  it('commits the active binary document and clears its dirty UI state', async () => {
    const binaryWorkspace = { ...workspace, tabs: [{ id: 'binary:binary-1', repositoryId: repository.id, branch: 'main', documentType: 'binary' as const, documentId: binary.id, title: binary.title, openedAt: 1 }], activeTabId: 'binary:binary-1' };
    const harness = createHarness({
      getContext: vi.fn(() => ({ ...createHarness().context, workspace: binaryWorkspace })),
    });
    await harness.controller.saveActiveDocumentToGitHub(binary.id, 'binary');

    expect(harness.dependencies.readBinaryDocument).toHaveBeenCalledWith(binary.id);
    expect(harness.dependencies.setBinaryUiState).toHaveBeenCalledWith(expect.any(Function));
  });

  it('does not commit when the active repository is local or the tab belongs to another repository', async () => {
    const localContext = { ...createHarness().context, activeRepositoryId: 'local-workspace', workspace: { ...workspace, activeRepositoryId: 'local-workspace' } };
    const harness = createHarness({ getContext: vi.fn(() => localContext) });
    await harness.controller.saveActiveDocumentToGitHub(note.id, 'note');
    expect(harness.dependencies.commitDocument).not.toHaveBeenCalled();
  });

  it('refreshes the Working Tree, requests a message and publishes committed document metadata', async () => {
    const harness = createHarness();
    await harness.controller.createWorkingTreeCommit();

    expect(harness.dependencies.refreshWorkingTree).toHaveBeenCalledOnce();
    expect(harness.dependencies.requestCommitMessage).toHaveBeenCalledWith(expect.objectContaining({ initialValue: 'Оновлено файл «Notes/note.md»' }));
    expect(harness.dependencies.executeTreeCommit).toHaveBeenCalledWith(repository, 'head-1', 'Update notes', {
      flushPendingNoteSaves: harness.dependencies.flushPendingNoteSaves,
    });
    expect(harness.dependencies.setNotes).toHaveBeenCalledWith(expect.any(Function));
    expect(harness.dependencies.registerRepository).toHaveBeenCalledWith({ ...repository, lastKnownHead: 'commit-1234567' });
    expect(harness.dependencies.refreshCommitHistory).toHaveBeenCalledOnce();
  });

  it('blocks a Working Tree commit while a binary document has unsaved changes', async () => {
    const context = { ...createHarness().context, binaryUiState: { [binary.id]: { dirty: true, saveState: 'saved' as const, printRequest: 0, downloadRequest: 0 } } };
    const harness = createHarness({ getContext: vi.fn(() => context) });
    await harness.controller.createWorkingTreeCommit();

    expect(harness.dependencies.executeTreeCommit).not.toHaveBeenCalled();
    // Checked before the commit-message dialog, and the document is named.
    expect(harness.dependencies.requestCommitMessage).not.toHaveBeenCalled();
    expect(harness.dependencies.setWorkingTreeError).toHaveBeenCalledWith(
      expect.stringContaining(binary.path!),
    );
  });

  it('inspects the remote repository after a branch-head conflict', async () => {
    const conflict = new GitHubConflictError('main', 'expected', 'actual');
    const harness = createHarness({
      executeTreeCommit: vi.fn().mockRejectedValue(conflict),
    });
    await harness.controller.createWorkingTreeCommit();
    expect(harness.dependencies.inspectRemoteRepository).toHaveBeenCalledOnce();
  });
});

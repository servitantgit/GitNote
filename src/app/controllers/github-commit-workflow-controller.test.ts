import { describe, expect, it, vi } from 'vitest';
import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceRepository, WorkspaceSnapshot } from '../../core/domain/workspace';
import type { WorkingTreeChange } from '../../core/domain/working-tree';
import {
  GITHUB_FILE_SIZE_MAX_BYTES,
  GITHUB_FILE_SIZE_WARNING_BYTES,
} from '../../core/domain/github-file-size';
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
    createClient: vi.fn(() => ({ getRepository: vi.fn().mockResolvedValue({ private: true }) } as unknown as GitHubClient)),
    flushPendingNoteSaves: vi.fn().mockResolvedValue(undefined),
    readNote: vi.fn().mockResolvedValue({ ...note, syncState: 'clean' }),
    readBinaryDocument: vi.fn().mockResolvedValue({ ...binary, syncState: 'clean' }),
    listBinaryDocuments: vi.fn().mockResolvedValue([]),
    commitDocument: vi.fn().mockResolvedValue({ commit: { sha: 'commit-1234567', files: [] }, document: { id: note.id, kind: 'note', path: note.path!, mode: '100644', updatedAt: note.updatedAt, contentSnapshot: note.content, baseSha: 'blob-1' } }),
    executeTreeCommit: vi.fn().mockResolvedValue(committed),
    refreshWorkingTree: vi.fn(async operation => operation()),
    readWorkingTree: vi.fn().mockResolvedValue(changes),
    requestCommitMessage: vi.fn().mockResolvedValue('Update notes'),
    listAttachmentsByIds: vi.fn().mockResolvedValue([]),
    requestConfirmation: vi.fn().mockResolvedValue(true),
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
    clearUndoEntries: vi.fn(),
    ...overrides,
  };
  return { controller: createGitHubCommitWorkflowController(dependencies), dependencies, context, committed };
}

describe('GitHub commit workflow controller', () => {
  it('commits the active note and publishes the returned branch head', async () => {
    const harness = createHarness();
    await harness.controller.saveActiveDocumentToGitHub(note.id, 'note');

    // Once before preflight so size/attachment checks see pending edits,
    // and again inside the commit operation as the existing guard.
    expect(harness.dependencies.flushPendingNoteSaves).toHaveBeenCalledTimes(2);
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

  it('explains read-only access instead of attempting a doomed GitHub commit', async () => {
    const readOnlyRepository = { ...repository, canPush: false };
    const readOnlyWorkspace = { ...workspace, repositories: [readOnlyRepository] };
    const harness = createHarness({
      getContext: vi.fn(() => ({
        ...createHarness().context,
        workspace: readOnlyWorkspace,
        activeRepository: readOnlyRepository,
      })),
    });
    await harness.controller.saveActiveDocumentToGitHub(note.id, 'note');
    expect(harness.dependencies.commitDocument).not.toHaveBeenCalled();
    expect(harness.dependencies.setStorageError).toHaveBeenCalledWith(
      expect.stringContaining('owner/repo (лише читання)'),
    );

    await harness.controller.createWorkingTreeCommit();
    expect(harness.dependencies.executeTreeCommit).not.toHaveBeenCalled();
    expect(harness.dependencies.setWorkingTreeError).toHaveBeenCalledWith(
      expect.stringContaining('Локальні зміни збережено в цьому браузері'),
    );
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
  const attachmentId = '123e4567-e89b-12d3-a456-426614174000';
  const noteWithAttachment = { ...note, content: `![скан](attachment:${attachmentId})` };
  const attachmentRecord = {
    id: attachmentId, noteId: note.id, name: 'скан.png', path: 'скан.png',
    mediaType: 'image/png', size: 3, createdAt: 1, updatedAt: 1, content: new Blob(['x']),
  };

  it('warns before a single-file commit whose note references a local attachment', async () => {
    const context = { ...createHarness().context, notes: [noteWithAttachment] };
    const cancelled = createHarness({
      getContext: vi.fn(() => context),
      listAttachmentsByIds: vi.fn().mockResolvedValue([attachmentRecord]),
      requestConfirmation: vi.fn().mockResolvedValue(false),
    });
    await cancelled.controller.saveActiveDocumentToGitHub(note.id, 'note');
    expect(cancelled.dependencies.requestConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({ details: expect.stringContaining('скан.png') }),
    );
    expect(cancelled.dependencies.commitDocument).not.toHaveBeenCalled();

    const confirmed = createHarness({
      getContext: vi.fn(() => context),
      listAttachmentsByIds: vi.fn().mockResolvedValue([attachmentRecord]),
      requestConfirmation: vi.fn().mockResolvedValue(true),
    });
    await confirmed.controller.saveActiveDocumentToGitHub(note.id, 'note');
    expect(confirmed.dependencies.commitDocument).toHaveBeenCalledOnce();
  });

  it('warns in save-all only for notes whose content is being committed', async () => {
    const renamedOnly = { ...note, id: 'note-2', path: 'Notes/renamed.md', content: `![x](attachment:${attachmentId})` };
    const context = { ...createHarness().context, notes: [noteWithAttachment, renamedOnly] };
    const changes: WorkingTreeChange[] = [
      { id: 'm1', kind: 'modified', documentId: note.id, documentKind: 'note', path: note.path!, baseSha: 'b1' },
      { id: 'r2', kind: 'renamed', documentId: 'note-2', documentKind: 'note', path: renamedOnly.path, previousPath: 'Notes/old.md', baseSha: 'b2', modifiedAfterRename: false },
    ];
    const harness = createHarness({
      getContext: vi.fn(() => context),
      readWorkingTree: vi.fn().mockResolvedValue(changes),
      listAttachmentsByIds: vi.fn().mockResolvedValue([attachmentRecord]),
      requestConfirmation: vi.fn().mockResolvedValue(false),
    });
    await harness.controller.createWorkingTreeCommit();
    const confirmation = (harness.dependencies.requestConfirmation as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(confirmation.details).toContain('Notes/note.md');
    expect(confirmation.details).not.toContain('renamed.md');
    expect(harness.dependencies.requestCommitMessage).not.toHaveBeenCalled();
    expect(harness.dependencies.executeTreeCommit).not.toHaveBeenCalled();
  });

  it('does not look up attachments when no reference exists', async () => {
    const harness = createHarness();
    await harness.controller.createWorkingTreeCommit();
    expect(harness.dependencies.listAttachmentsByIds).not.toHaveBeenCalled();
    expect(harness.dependencies.requestConfirmation).not.toHaveBeenCalled();
  });

  it('warns with fresh visibility before committing a sensitive path', async () => {
    const changes: WorkingTreeChange[] = [
      { id: 'a1', kind: 'added', documentId: 'bin-env', documentKind: 'binary', path: '.env' },
    ];
    const harness = createHarness({
      readWorkingTree: vi.fn().mockResolvedValue(changes),
      createClient: vi.fn(() => ({ getRepository: vi.fn().mockResolvedValue({ private: false }) } as unknown as GitHubClient)),
      requestConfirmation: vi.fn().mockResolvedValue(false),
    });
    await harness.controller.createWorkingTreeCommit();
    const confirmation = (harness.dependencies.requestConfirmation as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(confirmation.message).toContain('публічний');
    expect(confirmation.details).toContain('.env');
    expect(confirmation.danger).toBe(true);
    expect(harness.dependencies.requestCommitMessage).not.toHaveBeenCalled();
    expect(harness.dependencies.executeTreeCommit).not.toHaveBeenCalled();
    expect(harness.dependencies.registerRepository).toHaveBeenCalledWith(
      expect.objectContaining({ isPrivate: false }),
    );
  });

  it('warns when a sensitive file was renamed to an innocent name, not on delete', async () => {
    const renamed: WorkingTreeChange[] = [
      { id: 'r1', kind: 'renamed', documentId: 'bin-env', documentKind: 'binary', path: 'notes.txt', previousPath: '.env', baseSha: 'b1', modifiedAfterRename: true },
    ];
    const harness = createHarness({
      readWorkingTree: vi.fn().mockResolvedValue(renamed),
      requestConfirmation: vi.fn().mockResolvedValue(false),
    });
    await harness.controller.createWorkingTreeCommit();
    expect(harness.dependencies.requestConfirmation).toHaveBeenCalledOnce();

    const deleted: WorkingTreeChange[] = [
      { id: 'd1', kind: 'deleted', documentId: 'bin-env', documentKind: 'binary', path: '.env', baseSha: 'b1' },
    ];
    const clean = createHarness({ readWorkingTree: vi.fn().mockResolvedValue(deleted) });
    await clean.controller.createWorkingTreeCommit();
    expect(clean.dependencies.requestConfirmation).not.toHaveBeenCalled();
  });

  it('blocks .git destinations without a confirmation', async () => {
    const changes: WorkingTreeChange[] = [
      { id: 'a1', kind: 'added', documentId: 'bin-git', documentKind: 'binary', path: '.git/config' },
    ];
    const harness = createHarness({ readWorkingTree: vi.fn().mockResolvedValue(changes) });
    await harness.controller.createWorkingTreeCommit();
    expect(harness.dependencies.requestConfirmation).not.toHaveBeenCalled();
    expect(harness.dependencies.setWorkingTreeError).toHaveBeenCalledWith(
      expect.stringContaining('.git/config'),
    );
    expect(harness.dependencies.executeTreeCommit).not.toHaveBeenCalled();
  });

  const largeBinaryMetadata = (size: number) => [{
    id: binary.id, repositoryId: repository.id, title: binary.title, path: binary.path,
    mediaType: binary.mediaType, size, syncState: 'local' as const, createdAt: 1, updatedAt: 2,
  }];
  const binaryChange: WorkingTreeChange[] = [{
    id: 'added:binary-1', kind: 'added', documentId: binary.id, documentKind: 'binary',
    path: binary.path!,
  }];

  it('blocks a Working Tree commit above 100 MiB before message or API, even when the file is not open', async () => {
    const context = { ...createHarness().context, binaryDocuments: {}, binaryUiState: {} };
    const harness = createHarness({
      getContext: vi.fn(() => context),
      readWorkingTree: vi.fn().mockResolvedValue(binaryChange),
      listBinaryDocuments: vi.fn().mockResolvedValue(
        largeBinaryMetadata(GITHUB_FILE_SIZE_MAX_BYTES + 1),
      ),
    });
    await harness.controller.createWorkingTreeCommit();
    expect(harness.dependencies.setWorkingTreeError).toHaveBeenCalledWith(
      expect.stringContaining(binary.path!),
    );
    expect(harness.dependencies.setWorkingTreeError).toHaveBeenCalledWith(
      expect.stringContaining('100 MiB'),
    );
    expect(harness.dependencies.requestConfirmation).not.toHaveBeenCalled();
    expect(harness.dependencies.requestCommitMessage).not.toHaveBeenCalled();
    expect(harness.dependencies.executeTreeCommit).not.toHaveBeenCalled();
  });

  it('warns above 50 MiB in Working Tree and single-file save; cancel commits nothing', async () => {
    const size = GITHUB_FILE_SIZE_WARNING_BYTES + 1;
    const cancelledTree = createHarness({
      readWorkingTree: vi.fn().mockResolvedValue(binaryChange),
      listBinaryDocuments: vi.fn().mockResolvedValue(largeBinaryMetadata(size)),
      requestConfirmation: vi.fn().mockResolvedValue(false),
    });
    await cancelledTree.controller.createWorkingTreeCommit();
    const treeConfirmation = (cancelledTree.dependencies.requestConfirmation as ReturnType<typeof vi.fn>)
      .mock.calls[0][0];
    expect(treeConfirmation.title).toBe('Великі файли для GitHub');
    expect(treeConfirmation.details).toContain(binary.path!);
    expect(cancelledTree.dependencies.requestCommitMessage).not.toHaveBeenCalled();
    expect(cancelledTree.dependencies.executeTreeCommit).not.toHaveBeenCalled();

    const binaryWorkspace = {
      ...workspace,
      tabs: [{ id: 'binary:binary-1', repositoryId: repository.id, branch: 'main', documentType: 'binary' as const, documentId: binary.id, title: binary.title, openedAt: 1 }],
      activeTabId: 'binary:binary-1',
    };
    const confirmedSingle = createHarness({
      getContext: vi.fn(() => ({ ...createHarness().context, workspace: binaryWorkspace })),
      readWorkingTree: vi.fn().mockResolvedValue(binaryChange),
      listBinaryDocuments: vi.fn().mockResolvedValue(largeBinaryMetadata(size)),
      requestConfirmation: vi.fn().mockResolvedValue(true),
    });
    await confirmedSingle.controller.saveActiveDocumentToGitHub(binary.id, 'binary');
    expect(confirmedSingle.dependencies.requestConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Великі файли для GitHub' }),
    );
    expect(confirmedSingle.dependencies.commitDocument).toHaveBeenCalledOnce();
  });

  it('does not size-warn rename-only reuse or deletion of an existing large blob', async () => {
    const renamed: WorkingTreeChange[] = [{
      id: 'r-large', kind: 'renamed', documentId: binary.id, documentKind: 'binary',
      path: 'Documents/renamed.docx', previousPath: binary.path!, baseSha: 'large-blob',
      modifiedAfterRename: false,
    }];
    const harness = createHarness({
      readWorkingTree: vi.fn().mockResolvedValue(renamed),
      listBinaryDocuments: vi.fn().mockResolvedValue(
        largeBinaryMetadata(GITHUB_FILE_SIZE_MAX_BYTES + 1),
      ),
    });
    await harness.controller.createWorkingTreeCommit();
    expect(harness.dependencies.requestConfirmation).not.toHaveBeenCalled();
    expect(harness.dependencies.executeTreeCommit).toHaveBeenCalledOnce();
  });

  it('retires undo notices of the repository after a successful Working Tree commit', async () => {
    const harness = createHarness();
    await harness.controller.createWorkingTreeCommit();
    expect(harness.dependencies.clearUndoEntries).toHaveBeenCalledWith(repository.id);
  });

  it('keeps undo notices when the Working Tree commit fails', async () => {
    const harness = createHarness({
      executeTreeCommit: vi.fn().mockRejectedValue(new Error('boom')),
    });
    await harness.controller.createWorkingTreeCommit().catch(() => undefined);
    expect(harness.dependencies.clearUndoEntries).not.toHaveBeenCalled();
  });

  it('retires only the saved document paths after a single-file commit', async () => {
    const harness = createHarness();
    await harness.controller.saveActiveDocumentToGitHub(note.id, 'note');
    expect(harness.dependencies.clearUndoEntries).toHaveBeenCalledWith(repository.id, [note.path]);
  });

  it('keeps undo notices when a single-file save commits nothing or fails', async () => {
    const nothing = createHarness({ commitDocument: vi.fn().mockResolvedValue(null) });
    await nothing.controller.saveActiveDocumentToGitHub(note.id, 'note');
    expect(nothing.dependencies.clearUndoEntries).not.toHaveBeenCalled();

    const failed = createHarness({ commitDocument: vi.fn().mockRejectedValue(new Error('boom')) });
    await failed.controller.saveActiveDocumentToGitHub(note.id, 'note');
    expect(failed.dependencies.clearUndoEntries).not.toHaveBeenCalled();
  });
});

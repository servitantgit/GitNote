import { describe, expect, it, vi } from 'vitest';
import type { DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceSnapshot } from '../../core/domain/workspace';
import { createNoteDocumentOperationsController, type NoteDocumentOperationsDependencies } from './note-document-operations-controller';

const note: DocumentRecord = {
  id: 'note-1', repositoryId: 'repo-1', title: 'Note', path: 'Notes/note-1.md',
  content: 'body', syncState: 'local', createdAt: 1, updatedAt: 1,
};
const snapshot: WorkspaceSnapshot = {
  repositories: [{ id: 'repo-1', owner: 'owner', name: 'repo', defaultBranch: 'main' }],
  tabs: [{ id: 'note:note-1', repositoryId: 'repo-1', branch: 'main', documentType: 'note', documentId: note.id, title: note.title, openedAt: 1 }],
  activeRepositoryId: 'repo-1',
  activeTabId: 'note:note-1',
};

function createHarness(overrides: Partial<NoteDocumentOperationsDependencies> = {}) {
  const dependencies: NoteDocumentOperationsDependencies = {
    getActiveNote: vi.fn(() => note),
    getNotes: vi.fn(() => [note]),
    requestConfirmation: vi.fn().mockResolvedValue(true),
    invalidatePendingSave: vi.fn(),
    removeWorkspaceFile: vi.fn().mockResolvedValue(undefined),
    removeDocument: vi.fn().mockResolvedValue(undefined),
    deleteScrollPosition: vi.fn(),
    dirtyNoteIds: new Set([note.id]),
    dirtyTitleNoteIds: new Set([note.id]),
    closeTab: vi.fn(),
    makeReplacementNote: vi.fn(() => ({
      id: 'replacement', repositoryId: 'local-workspace', title: 'Без назви',
      path: 'Notes/replacement.md', content: '', syncState: 'local' as const, createdAt: 2, updatedAt: 2,
    })),
    createWorkspaceDocument: vi.fn().mockResolvedValue(undefined),
    setNotes: vi.fn(),
    openTab: vi.fn(),
    getWorkspaceSnapshot: vi.fn(() => snapshot),
    persistWorkspace: vi.fn(),
    refreshFileNodes: vi.fn().mockResolvedValue(undefined),
    setStorageError: vi.fn(),
    ...overrides,
  };
  return { controller: createNoteDocumentOperationsController(dependencies), dependencies };
}

describe('note document operations controller', () => {
  it('removes the active note and its workspace file, then opens a replacement when it was the last note', async () => {
    const harness = createHarness();
    await harness.controller.deleteActiveNote();

    expect(harness.dependencies.requestConfirmation).toHaveBeenCalledOnce();
    expect(harness.dependencies.invalidatePendingSave).toHaveBeenCalledOnce();
    expect(harness.dependencies.removeWorkspaceFile).toHaveBeenCalledWith('repo-1', note.path);
    expect(harness.dependencies.deleteScrollPosition).toHaveBeenCalledWith(note.id);
    expect(harness.dependencies.dirtyNoteIds.has(note.id)).toBe(false);
    expect(harness.dependencies.dirtyTitleNoteIds.has(note.id)).toBe(false);
    expect(harness.dependencies.closeTab).toHaveBeenCalledWith('note:note-1');
    expect(harness.dependencies.createWorkspaceDocument).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'replacement' }),
      'Notes/replacement.md',
    );
    expect(harness.dependencies.setNotes).toHaveBeenCalledWith([expect.objectContaining({ id: 'replacement' })]);
    expect(harness.dependencies.openTab).toHaveBeenCalledWith(expect.objectContaining({ id: 'note:replacement' }));
    expect(harness.dependencies.persistWorkspace).toHaveBeenCalledOnce();
    expect(harness.dependencies.refreshFileNodes).toHaveBeenCalledOnce();
    expect(harness.dependencies.setStorageError).toHaveBeenLastCalledWith(null);
  });

  it('does not mutate state when deletion confirmation is declined', async () => {
    const harness = createHarness({ requestConfirmation: vi.fn().mockResolvedValue(false) });
    await harness.controller.deleteActiveNote();

    expect(harness.dependencies.invalidatePendingSave).not.toHaveBeenCalled();
    expect(harness.dependencies.removeWorkspaceFile).not.toHaveBeenCalled();
    expect(harness.dependencies.closeTab).not.toHaveBeenCalled();
    expect(harness.dependencies.persistWorkspace).not.toHaveBeenCalled();
  });

  it('uses the document source when the active note has no workspace path', async () => {
    const harness = createHarness({
      getActiveNote: vi.fn(() => ({ ...note, path: undefined })),
      getNotes: vi.fn(() => [{ ...note, path: undefined }, { ...note, id: 'note-2' }]),
    });
    await harness.controller.deleteActiveNote();

    expect(harness.dependencies.removeDocument).toHaveBeenCalledWith(note.id);
    expect(harness.dependencies.removeWorkspaceFile).not.toHaveBeenCalled();
    expect(harness.dependencies.setNotes).toHaveBeenCalledWith([expect.objectContaining({ id: 'note-2' })]);
  });

  it('keeps storage errors visible when deletion fails', async () => {
    const harness = createHarness({ removeWorkspaceFile: vi.fn().mockRejectedValue(new Error('storage unavailable')) });
    await harness.controller.deleteActiveNote();

    expect(harness.dependencies.setStorageError).toHaveBeenCalledWith('storage unavailable');
    expect(harness.dependencies.persistWorkspace).not.toHaveBeenCalled();
  });
});

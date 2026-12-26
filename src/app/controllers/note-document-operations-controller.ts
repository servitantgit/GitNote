import type { DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceSnapshot } from '../../core/domain/workspace';
import { noteTitleFromPath } from '../../core/domain/workspace-rename';

export interface NoteDocumentOperationsDependencies {
  getActiveNote(): DocumentRecord | null;
  getNotes(): DocumentRecord[];
  requestConfirmation(request: {
    title: string;
    message: string;
    confirmLabel: string;
    danger: boolean;
  }): Promise<boolean>;
  invalidatePendingSave(): void;
  removeWorkspaceFile(repositoryId: string, path: string): Promise<void>;
  removeDocument(documentId: string): Promise<void>;
  deleteScrollPosition(documentId: string): void;
  dirtyNoteIds: Set<string>;
  dirtyTitleNoteIds: Set<string>;
  closeTab(tabId: string): void;
  makeReplacementNote(): DocumentRecord;
  createWorkspaceDocument(note: DocumentRecord, path: string): Promise<DocumentRecord | unknown>;
  setNotes(notes: DocumentRecord[]): void;
  openTab(tab: WorkspaceSnapshot['tabs'][number]): void;
  getWorkspaceSnapshot(): WorkspaceSnapshot;
  persistWorkspace(): void;
  refreshFileNodes(): Promise<void>;
  setStorageError(value: string | null): void;
}

function noteTab(note: DocumentRecord): WorkspaceSnapshot['tabs'][number] {
  return {
    id: `note:${note.id}`,
    repositoryId: note.repositoryId,
    branch: 'main',
    documentType: 'note',
    documentId: note.id,
    noteId: note.id,
    title: noteTitleFromPath(note.path, note.title || 'Без назви'),
    openedAt: Date.now(),
  };
}

/** Owns active-note deletion and the empty-workspace replacement invariant. */
export function createNoteDocumentOperationsController(dependencies: NoteDocumentOperationsDependencies) {
  const deleteActiveNote = async (): Promise<void> => {
    const activeNote = dependencies.getActiveNote();
    if (!activeNote) return;
    const confirmed = await dependencies.requestConfirmation({
      title: 'Видалити нотатку?',
      message: `«${noteTitleFromPath(activeNote.path, activeNote.title)}» буде видалено з локального сховища.`,
      confirmLabel: 'Видалити',
      danger: true,
    });
    if (!confirmed) return;
    try {
      dependencies.invalidatePendingSave();
      if (activeNote.path) await dependencies.removeWorkspaceFile(activeNote.repositoryId, activeNote.path);
      else await dependencies.removeDocument(activeNote.id);
      dependencies.deleteScrollPosition(activeNote.id);
      dependencies.dirtyNoteIds.delete(activeNote.id);
      dependencies.dirtyTitleNoteIds.delete(activeNote.id);
      dependencies.closeTab(`note:${activeNote.id}`);
      const remaining = dependencies.getNotes().filter(note => note.id !== activeNote.id);
      if (remaining.length === 0) {
        const replacement = dependencies.makeReplacementNote();
        const created = await dependencies.createWorkspaceDocument(replacement, replacement.path!);
        const stored = created && typeof created === 'object' && 'id' in created
          ? created as DocumentRecord
          : replacement;
        dependencies.setNotes([stored]);
        dependencies.openTab(noteTab(stored));
      } else {
        dependencies.setNotes(remaining);
        if (!dependencies.getWorkspaceSnapshot().activeTabId) dependencies.openTab(noteTab(remaining[0]));
      }
      dependencies.persistWorkspace();
      await dependencies.refreshFileNodes();
      dependencies.setStorageError(null);
    } catch (error) {
      dependencies.setStorageError(error instanceof Error ? error.message : 'Не вдалося видалити нотатку.');
    }
  };

  return { deleteActiveNote };
}

import type { SetStateAction } from 'react';
import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import { workspaceTabDocumentId } from '../../core/domain/workspace';
import type { WorkspaceSnapshot } from '../../core/domain/workspace';
import {
  parentWorkspacePath,
  validateWorkspaceName,
  workspacePathName,
  type WorkspaceFileNode,
} from '../../core/domain/workspace-file-system';

type BinaryUiState = {
  dirty: boolean;
  saveState: 'loading' | 'saved' | 'pending' | 'saving' | 'error';
  printRequest: number;
  downloadRequest: number;
};

export interface WorkspaceTreeOperationsContext {
  activeRepositoryId: string;
  fileNodes: WorkspaceFileNode[];
  notes: DocumentRecord[];
  binaryDocuments: Record<string, BinaryDocumentRecord>;
  binaryUiState: Record<string, BinaryUiState>;
  dirtyNoteIds: Set<string>;
  dirtyTitleNoteIds: Set<string>;
  saveState: BinaryUiState['saveState'];
  workspace: WorkspaceSnapshot | null;
  attachmentsNoteId: string | null;
  selectedFolderPath: string;
}

export interface WorkspaceTreeCommands {
  closeTab(tabId: string): void;
  updateTab(tabId: string, updates: { title: string }): void;
  getSnapshot(): WorkspaceSnapshot;
}

export interface WorkspaceTreeOperationsDependencies {
  getContext(): WorkspaceTreeOperationsContext;
  requestPrompt(options: { title: string; label: string; initialValue: string; confirmLabel: string }): Promise<string | null>;
  requestConfirmation(options: {
    title: string;
    message: string;
    details: string;
    confirmLabel: string;
    danger: boolean;
  }): Promise<boolean>;
  flushPendingNoteSaves(): Promise<void>;
  invalidatePendingSave(): void;
  createFolder(repositoryId: string, parentPath: string, name: string): Promise<WorkspaceFileNode>;
  rename(repositoryId: string, path: string, name: string): Promise<void>;
  move(repositoryId: string, path: string, targetParentPath: string): Promise<void>;
  remove(repositoryId: string, path: string): Promise<void>;
  readNotes(): Promise<DocumentRecord[]>;
  commands: WorkspaceTreeCommands;
  deleteEditorState(documentId: string): void;
  deleteScrollPosition(documentId: string): void;
  persistWorkspace(): void;
  refreshFileNodes(): Promise<void>;
  setNotes(updater: SetStateAction<DocumentRecord[]>): void;
  setBinaryDocuments(updater: SetStateAction<Record<string, BinaryDocumentRecord>>): void;
  setBinaryUiState(updater: SetStateAction<Record<string, BinaryUiState>>): void;
  setAttachmentsNoteId(value: string | null): void;
  setSelectedFolderPath(updater: SetStateAction<string>): void;
  setStorageError(value: string | null): void;
}

function isPathWithin(path: string, parentPath: string): boolean {
  return path === parentPath || path.startsWith(parentPath + '/');
}

function buildPathChanges(nodes: WorkspaceFileNode[], previousPath: string, nextPath: string): Map<string, string> {
  return new Map(nodes
    .filter(node => isPathWithin(node.path, previousPath))
    .map(node => [node.path, nextPath + node.path.slice(previousPath.length)]));
}

/** Coordinates file-tree mutations and their application-level document/tab consequences. */
export function createWorkspaceTreeOperationsController(dependencies: WorkspaceTreeOperationsDependencies) {
  const refreshAfterRelocation = async (pathChanges: Map<string, string>): Promise<void> => {
    const context = dependencies.getContext();
    const refreshedNotes = await dependencies.readNotes();
    dependencies.setNotes(refreshedNotes);
    for (const document of Object.values(context.binaryDocuments)) {
      const nextPath = document.path ? pathChanges.get(document.path) : undefined;
      if (nextPath && context.workspace?.tabs.some(tab => tab.id === `binary:${document.id}`)) {
        dependencies.commands.updateTab(`binary:${document.id}`, { title: workspacePathName(nextPath) });
      }
    }
    dependencies.setBinaryDocuments(current => Object.fromEntries(Object.entries(current).map(([id, document]) => {
      const nextPath = document.path ? pathChanges.get(document.path) : undefined;
      return nextPath
        ? [id, { ...document, path: nextPath, title: workspacePathName(nextPath) }]
        : [id, document];
    })));
    dependencies.setSelectedFolderPath(current => pathChanges.get(current) ?? current);
    await dependencies.refreshFileNodes();
    dependencies.persistWorkspace();
  };

  const createFolder = async (): Promise<void> => {
    const context = dependencies.getContext();
    const name = await dependencies.requestPrompt({
      title: 'Створити папку',
      label: 'Назва папки',
      initialValue: '',
      confirmLabel: 'Створити',
    });
    if (!name) return;
    try {
      await dependencies.createFolder(context.activeRepositoryId, context.selectedFolderPath, name);
      await dependencies.refreshFileNodes();
      dependencies.setStorageError(null);
    } catch (error) {
      dependencies.setStorageError(error instanceof Error ? error.message : 'Не вдалося створити папку.');
    }
  };

  const renameTreeNode = async (node: WorkspaceFileNode): Promise<void> => {
    const entered = await dependencies.requestPrompt({
      title: 'Перейменувати елемент',
      label: 'Нова назва',
      initialValue: node.name,
      confirmLabel: 'Зберегти',
    });
    if (entered === null) return;
    try {
      let name = validateWorkspaceName(entered);
      const context = dependencies.getContext();
      const isMarkdownNote = Boolean(node.documentId && context.notes.some(note => note.id === node.documentId));
      if (isMarkdownNote) {
        const extension = name.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : '';
        if (extension && extension !== '.md') throw new Error('Файл нотатки має залишатися у форматі .md.');
        if (!extension) name += '.md';
      }
      const parentPath = parentWorkspacePath(node.path);
      const nextPath = parentPath ? `${parentPath}/${name}` : name;
      if (nextPath === node.path) return;
      await dependencies.flushPendingNoteSaves();
      const pathChanges = buildPathChanges(context.fileNodes, node.path, nextPath);
      await dependencies.rename(context.activeRepositoryId, node.path, name);
      await refreshAfterRelocation(pathChanges);
      dependencies.setStorageError(null);
    } catch (error) {
      dependencies.setStorageError(error instanceof Error ? error.message : 'Не вдалося перейменувати елемент.');
    }
  };

  const moveTreeNode = async (node: WorkspaceFileNode, targetParentPath: string): Promise<void> => {
    try {
      const target = targetParentPath ? `${targetParentPath}/${node.name}` : node.name;
      if (target === node.path) return;
      const context = dependencies.getContext();
      await dependencies.flushPendingNoteSaves();
      const pathChanges = buildPathChanges(context.fileNodes, node.path, target);
      await dependencies.move(context.activeRepositoryId, node.path, targetParentPath);
      await refreshAfterRelocation(pathChanges);
      dependencies.setStorageError(null);
    } catch (error) {
      dependencies.setStorageError(error instanceof Error ? error.message : 'Не вдалося перемістити елемент.');
    }
  };

  const deleteTreeNode = async (node: WorkspaceFileNode): Promise<void> => {
    const context = dependencies.getContext();
    const removedNodes = context.fileNodes.filter(item => isPathWithin(item.path, node.path));
    const removedIds = new Set(removedNodes.flatMap(item => item.documentId ? [item.documentId] : []));
    const removedNotes = context.notes.filter(note => removedIds.has(note.id));
    const removedBinaries = Object.values(context.binaryDocuments).filter(document => removedIds.has(document.id));
    const hasUnsavedChanges = removedNotes.some(note => context.dirtyNoteIds.has(note.id) || context.dirtyTitleNoteIds.has(note.id))
      || removedBinaries.some(document => context.binaryUiState[document.id]?.dirty);
    if (context.saveState === 'saving') {
      dependencies.setStorageError('Дочекайтеся завершення поточного збереження перед видаленням.');
      return;
    }
    const details = [
      removedNotes.length ? `Нотаток: ${removedNotes.length}` : '',
      removedNodes.length - removedNotes.length ? `Інших елементів: ${removedNodes.length - removedNotes.length}` : '',
      hasUnsavedChanges ? 'Незбережені зміни буде втрачено.' : '',
    ].filter(Boolean).join('\n');
    const confirmed = await dependencies.requestConfirmation({
      title: node.kind === 'folder' ? 'Видалити папку та весь її вміст?' : 'Видалити файл?',
      message: `«${node.name}»`,
      details: [details, 'Дію неможливо скасувати.'].filter(Boolean).join('\n\n'),
      confirmLabel: 'Видалити',
      danger: true,
    });
    if (!confirmed) return;

    try {
      dependencies.invalidatePendingSave();
      await dependencies.remove(context.activeRepositoryId, node.path);
      for (const note of removedNotes) {
        context.dirtyNoteIds.delete(note.id);
        context.dirtyTitleNoteIds.delete(note.id);
        dependencies.deleteEditorState(note.id);
        dependencies.deleteScrollPosition(note.id);
      }
      for (const tab of [...(context.workspace?.tabs ?? [])]) {
        if (removedIds.has(workspaceTabDocumentId(tab))) {
          dependencies.commands.closeTab(tab.id);
        }
      }
      if (context.workspace) dependencies.persistWorkspace();
      dependencies.setNotes(current => current.filter(note => !removedIds.has(note.id)));
      dependencies.setBinaryDocuments(current => Object.fromEntries(Object.entries(current).filter(([id]) => !removedIds.has(id))));
      dependencies.setBinaryUiState(current => Object.fromEntries(Object.entries(current).filter(([id]) => !removedIds.has(id))));
      if (context.attachmentsNoteId && removedIds.has(context.attachmentsNoteId)) dependencies.setAttachmentsNoteId(null);
      dependencies.setSelectedFolderPath(current => isPathWithin(current, node.path) ? parentWorkspacePath(node.path) : current);
      await dependencies.refreshFileNodes();
      dependencies.setStorageError(null);
    } catch (error) {
      dependencies.setStorageError(error instanceof Error ? error.message : 'Не вдалося видалити елемент.');
    }
  };

  return { createFolder, renameTreeNode, moveTreeNode, deleteTreeNode };
}

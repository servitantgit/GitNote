import type { SetStateAction } from 'react';
import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import { workspaceTabDocumentId } from '../../core/domain/workspace';
import type { WorkspaceRepository, WorkspaceSnapshot } from '../../core/domain/workspace';
import type { WorkingTreeChange } from '../../core/domain/working-tree';
import { generateWorkingTreeCommitMessage } from '../../core/domain/working-tree-commit-message';
import type { GitHubClient } from '../../infrastructure/github/github-client';
import { GitHubConflictError, GitHubRateLimitError } from '../../infrastructure/github/github-client';
import { commitWorkspaceDocument } from '../../infrastructure/github/commit-working-tree';
import { executeWorkingTreeCommit } from '../services/execute-working-tree-commit';

type BinaryUiState = {
  dirty: boolean;
  saveState: 'loading' | 'saved' | 'pending' | 'saving' | 'error';
  printRequest: number;
  downloadRequest: number;
};
type DocumentType = 'note' | 'binary';
type WorkingTreeCommitResult = Awaited<ReturnType<typeof executeWorkingTreeCommit>>;

export interface GitHubCommitWorkflowContext {
  localRepositoryId: string;
  workspace: WorkspaceSnapshot | null;
  activeRepositoryId: string;
  activeRepository: WorkspaceRepository;
  notes: DocumentRecord[];
  binaryDocuments: Record<string, BinaryDocumentRecord>;
  binaryUiState: Record<string, BinaryUiState>;
  saveState: BinaryUiState['saveState'];
  workingTreeCommitting: boolean;
}

export interface GitHubCommitWorkflowDependencies {
  getContext(): GitHubCommitWorkflowContext;
  getAccessToken(): string | null;
  createClient(token: string, owner: string, repository: string): GitHubClient;
  flushPendingNoteSaves(): Promise<void>;
  readNote(documentId: string): Promise<DocumentRecord | null>;
  readBinaryDocument(documentId: string): Promise<BinaryDocumentRecord>;
  commitDocument: typeof commitWorkspaceDocument;
  executeTreeCommit: typeof executeWorkingTreeCommit;
  refreshWorkingTree(operation: () => Promise<WorkingTreeChange[]>): Promise<WorkingTreeChange[]>;
  readWorkingTree(repositoryId: string, notes: DocumentRecord[]): Promise<WorkingTreeChange[]>;
  requestCommitMessage(options: { title: string; label: string; initialValue: string; confirmLabel: string }): Promise<string | null>;
  runCommit<T>(
    operation: () => Promise<T>,
    options?: { getNotice?: (result: T) => string | null; getErrorMessage?: (error: unknown) => string },
  ): Promise<T>;
  registerRepository(repository: WorkspaceRepository): void;
  persistWorkspace(): void;
  refreshCommitHistory(): void;
  clearRemoteInspection(): void;
  inspectRemoteRepository(): Promise<void>;
  setNotes(updater: SetStateAction<DocumentRecord[]>): void;
  setBinaryDocuments(updater: SetStateAction<Record<string, BinaryDocumentRecord>>): void;
  setBinaryUiState(updater: SetStateAction<Record<string, BinaryUiState>>): void;
  setStorageError(value: string | null): void;
  setWorkingTreeNotice(value: string | null): void;
  setWorkingTreeError(value: string | null): void;
}

/** Owns explicit GitHub commits for one document and for the complete Working Tree. */
export function createGitHubCommitWorkflowController(dependencies: GitHubCommitWorkflowDependencies) {
  const saveActiveDocumentToGitHub = async (documentId: string, documentType: DocumentType): Promise<void> => {
    const context = dependencies.getContext();
    if (context.workingTreeCommitting) return;
    const snapshot = context.workspace;
    const tab = snapshot?.tabs.find(item => workspaceTabDocumentId(item) === documentId);
    const repository = snapshot?.repositories.find(item => item.id === tab?.repositoryId);
    if (!snapshot || !tab || !repository || repository.id === context.localRepositoryId || context.activeRepositoryId !== repository.id || snapshot.activeRepositoryId !== repository.id) return;
    const token = dependencies.getAccessToken();
    if (!token) {
      dependencies.setStorageError('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
      return;
    }
    dependencies.setStorageError(null);
    try {
      await dependencies.runCommit(async () => {
        if (documentType === 'note') await dependencies.flushPendingNoteSaves();
        const path = documentType === 'note'
          ? context.notes.find(note => note.id === documentId)?.path ?? documentId
          : context.binaryDocuments[documentId]?.path ?? documentId;
        const result = await dependencies.commitDocument(
          dependencies.createClient(token, repository.owner, repository.name),
          repository.id,
          tab.branch,
          repository.lastKnownHead ?? '',
          documentId,
          `Update ${path}`,
        );
        if (!result) {
          dependencies.setWorkingTreeNotice('Немає локальних змін для збереження на GitHub.');
          return;
        }
        if (documentType === 'note') {
          const refreshed = await dependencies.readNote(documentId);
          if (refreshed) dependencies.setNotes(current => current.map(note => note.id === documentId ? refreshed : note));
        } else {
          const refreshed = await dependencies.readBinaryDocument(documentId);
          dependencies.setBinaryDocuments(current => ({ ...current, [documentId]: refreshed }));
          dependencies.setBinaryUiState(current => ({
            ...current,
            [documentId]: { dirty: false, saveState: 'saved', printRequest: 0, downloadRequest: 0 },
          }));
        }
        dependencies.registerRepository({ ...repository, lastKnownHead: result.commit.sha });
        dependencies.persistWorkspace();
        dependencies.refreshCommitHistory();
        dependencies.clearRemoteInspection();
        dependencies.setWorkingTreeNotice(`Збережено на GitHub: ${result.commit.sha.slice(0, 7)}`);
        dependencies.setWorkingTreeError(null);
      });
    } catch (error) {
      dependencies.setStorageError(error instanceof Error ? error.message : 'Не вдалося зберегти файл на GitHub.');
    }
  };

  const createWorkingTreeCommit = async (): Promise<void> => {
    const context = dependencies.getContext();
    const { activeRepositoryId, localRepositoryId, workingTreeCommitting, saveState, activeRepository } = context;
    if (activeRepositoryId === localRepositoryId || workingTreeCommitting) return;
    if (saveState === 'saving') {
      dependencies.setWorkingTreeError('Дочекайтеся завершення локального збереження перед комітом.');
      return;
    }
    let currentChanges: WorkingTreeChange[];
    try {
      currentChanges = await dependencies.refreshWorkingTree(() => dependencies.readWorkingTree(activeRepositoryId, context.notes));
    } catch {
      return;
    }
    const unsavedBinary = Object.values(context.binaryDocuments).filter(document =>
      document.repositoryId === activeRepositoryId && context.binaryUiState[document.id]?.dirty,
    );
    if (unsavedBinary.length > 0) {
      const paths = unsavedBinary.map(document => document.path ?? document.title).join(', ');
      dependencies.setWorkingTreeError(
        `Відкритий документ має незбережені зміни: ${paths}. Збережіть його спочатку — «Зберегти всі зміни» не включає правки, які ще тільки у вікні редактора.`,
      );
      return;
    }
    if (!currentChanges.length) return;
    const message = await dependencies.requestCommitMessage({
      title: 'Створити коміт',
      label: 'Повідомлення коміту',
      initialValue: generateWorkingTreeCommitMessage(currentChanges),
      confirmLabel: 'Створити коміт',
    });
    if (message === null || !message.trim()) return;
    try {
      await dependencies.runCommit(async () => {
        const expectedHead = context.workspace?.repositories.find(repository => repository.id === activeRepositoryId)?.lastKnownHead ?? '';
        const result = await dependencies.executeTreeCommit(
          activeRepository,
          expectedHead,
          message,
          { flushPendingNoteSaves: dependencies.flushPendingNoteSaves },
        );
        const committedById = new Map(result.documents.map(document => [document.id, document]));
        dependencies.setNotes(current => current.map(note => {
          const committed = committedById.get(note.id);
          if (!committed || committed.kind !== 'note') return note;
          const unchanged = note.content === committed.contentSnapshot && note.path === committed.path;
          return { ...note, baseSha: committed.baseSha, baseMode: committed.mode, syncState: unchanged ? 'clean' : 'dirty' };
        }));
        dependencies.setBinaryDocuments(current => Object.fromEntries(Object.entries(current).map(([id, document]) => {
          const committed = committedById.get(id);
          if (!committed || committed.kind !== 'binary') return [id, document];
          return [id, { ...document, baseSha: committed.baseSha, baseMode: committed.mode, syncState: context.binaryUiState[id]?.dirty ? 'dirty' : 'clean' }];
        })));
        dependencies.registerRepository({ ...activeRepository, lastKnownHead: result.commit.sha });
        dependencies.persistWorkspace();
        dependencies.refreshCommitHistory();
        dependencies.clearRemoteInspection();
        dependencies.setStorageError(null);
        return result;
      }, {
        getNotice: (result: WorkingTreeCommitResult) => `Коміт створено: ${result.commit.sha.slice(0, 7)}`,
        getErrorMessage: error => error instanceof GitHubConflictError
          ? 'Гілка GitHub змінилася під час створення коміту. Локальні зміни збережені. Завантажую огляд віддалених змін.'
          : error instanceof GitHubRateLimitError
            ? `GitHub обмежив частоту запитів. Повторіть коміт приблизно через ${Math.max(1, Math.ceil(error.retryAfterMs / 1000))} с. Локальні зміни збережені.`
            : error instanceof Error ? error.message : 'Не вдалося створити коміт.',
      });
    } catch (error) {
      if (error instanceof GitHubConflictError) await dependencies.inspectRemoteRepository();
    }
  };

  return { saveActiveDocumentToGitHub, createWorkingTreeCommit };
}

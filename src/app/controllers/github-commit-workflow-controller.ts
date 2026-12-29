import type { SetStateAction } from 'react';
import type { BinaryDocumentRecord, DocumentAttachmentRecord, DocumentRecord } from '../../core/domain/document-source';
import {
  buildLocalAttachmentCommitWarnings,
  findLocalAttachmentReferences,
  localAttachmentCommitConfirmation,
} from '../../core/domain/local-attachment-references';
import { classifySensitiveWorkspacePath } from '../../core/domain/sensitive-path';
import {
  githubBlockedFileSizeMessage,
  githubFileSizeLines,
  partitionGitHubFileSizes,
  type GitHubFileSizeCandidate,
} from '../../core/domain/github-file-size';
import { githubRepositoryCanPush, repositoryReadOnlyReason, workspaceTabDocumentId } from '../../core/domain/workspace';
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
  listBinaryDocuments(): Promise<Array<Omit<BinaryDocumentRecord, 'content'>>>;
  commitDocument: typeof commitWorkspaceDocument;
  executeTreeCommit: typeof executeWorkingTreeCommit;
  refreshWorkingTree(operation: () => Promise<WorkingTreeChange[]>): Promise<WorkingTreeChange[]>;
  readWorkingTree(repositoryId: string, notes: DocumentRecord[]): Promise<WorkingTreeChange[]>;
  requestCommitMessage(options: { title: string; label: string; initialValue: string; confirmLabel: string }): Promise<string | null>;
  listAttachmentsByIds(ids: string[]): Promise<DocumentAttachmentRecord[]>;
  requestConfirmation(options: {
    title: string;
    message: string;
    details?: string;
    confirmLabel: string;
    danger?: boolean;
    warning?: boolean;
  }): Promise<boolean>;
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
  /** Retire undo notices a successful commit made obsolete (see undo-queue). */
  clearUndoEntries(repositoryId: string, paths?: string[]): void;
}

/** Owns explicit GitHub commits for one document and for the complete Working Tree. */
export function createGitHubCommitWorkflowController(dependencies: GitHubCommitWorkflowDependencies) {
  const confirmLocalAttachments = async (notes: DocumentRecord[]): Promise<boolean> => {
    const ids = [...new Set(notes.flatMap(note =>
      findLocalAttachmentReferences(note.content).map(reference => reference.id)))];
    if (ids.length === 0) return true;
    const records = await dependencies.listAttachmentsByIds(ids);
    const warnings = buildLocalAttachmentCommitWarnings(notes, records);
    if (warnings.length === 0) return true;
    return dependencies.requestConfirmation(localAttachmentCommitConfirmation(warnings));
  };

  /**
   * Sizes of files whose content this commit would actually write.
   * Deletions and rename-only blob reuse are excluded: an existing large
   * blob may move or disappear without a new upload. Binary metadata is
   * listed from storage because Working Tree files need not be open.
   */
  const collectGitHubWriteSizes = async (
    changes: WorkingTreeChange[],
    repositoryId: string,
  ): Promise<{ warning: GitHubFileSizeCandidate[]; blocked: GitHubFileSizeCandidate[] }> => {
    const context = dependencies.getContext();
    const writes = changes.filter(change =>
      change.kind !== 'deleted'
      && !change.remoteOnly
      && !(change.kind === 'renamed' && !change.modifiedAfterRename)
      && change.documentId);
    if (writes.length === 0) return { warning: [], blocked: [] };
    const binaryMetadata = writes.some(change => change.documentKind === 'binary')
      ? await dependencies.listBinaryDocuments()
      : [];
    const metadataById = new Map(binaryMetadata
      .filter(document => document.repositoryId === repositoryId)
      .map(document => [document.id, document]));
    const candidates: GitHubFileSizeCandidate[] = [];
    for (const change of writes) {
      if (change.documentKind === 'note') {
        const note = context.notes.find(item => item.id === change.documentId);
        if (note) {
          candidates.push({
            path: change.path,
            size: new TextEncoder().encode(note.content).byteLength,
          });
        }
      } else {
        const opened = context.binaryDocuments[change.documentId!];
        const metadata = metadataById.get(change.documentId!);
        const size = Math.max(opened?.content.size ?? 0, metadata?.size ?? 0);
        if (opened || metadata) candidates.push({ path: change.path, size });
      }
    }
    return partitionGitHubFileSizes(candidates);
  };

  const confirmLargeGitHubFiles = async (
    warning: GitHubFileSizeCandidate[],
    repository: WorkspaceRepository,
    branch: string,
  ): Promise<boolean> => {
    if (warning.length === 0) return true;
    return dependencies.requestConfirmation({
      title: 'Великі файли для GitHub',
      message: `Ці файли більші за 50 MiB і потраплять у ${repository.owner}/${repository.name} (гілка ${branch}). GitHub попереджає про такі файли; збереження може бути повільним і важким для браузера, а файл назавжди лишиться в історії комітів.`,
      details: githubFileSizeLines(warning).join('\n'),
      confirmLabel: 'Зберегти на GitHub все одно',
      warning: true,
    });
  };

  const confirmSensitiveCommit = async (
    changes: WorkingTreeChange[],
    repository: WorkspaceRepository,
    branch: string,
    token: string,
  ): Promise<boolean> => {
    const gitInternal = changes.filter(change =>
      change.kind !== 'deleted' && classifySensitiveWorkspacePath(change.path) === 'git-internal');
    if (gitInternal.length > 0) {
      dependencies.setWorkingTreeError(
        `Ці шляхи не можна зберегти на GitHub: ${gitInternal.map(change => change.path).join(', ')}. Перейменуйте або видаліть їх — вміст .git не належить до репозиторію.`,
      );
      return false;
    }
    const sensitive = changes.filter(change => change.kind !== 'deleted' && (
      classifySensitiveWorkspacePath(change.path) !== null
      || (change.previousPath ? classifySensitiveWorkspacePath(change.previousPath) !== null : false)
    ));
    if (sensitive.length === 0) return true;
    let isPrivate = repository.isPrivate;
    let visibilityKnown = typeof isPrivate === 'boolean';
    try {
      const fresh = await dependencies.createClient(token, repository.owner, repository.name).getRepository();
      isPrivate = fresh.private;
      visibilityKnown = true;
      const freshCanPush = githubRepositoryCanPush(fresh);
      if (repository.isPrivate !== fresh.private
        || (freshCanPush !== undefined && repository.canPush !== freshCanPush)
        || repository.archived !== fresh.archived) {
        dependencies.registerRepository({
          ...repository,
          isPrivate: fresh.private,
          canPush: freshCanPush ?? repository.canPush,
          archived: fresh.archived,
        });
        dependencies.persistWorkspace();
      }
    } catch {
      // Keep the cached value; unknown is treated as public below.
    }
    const visibility = !visibilityKnown
      ? 'Видимість репозиторію не вдалося визначити — вважайте його публічним: вміст буде видно всім в інтернеті.'
      : isPrivate
        ? 'Репозиторій приватний: доступ лише у користувачів із доступом, але вміст потрапить в історію комітів.'
        : 'Репозиторій публічний: вміст буде видно всім в інтернеті й потрапить в історію комітів.';
    const lines = sensitive.map(change => change.previousPath && change.previousPath !== change.path
      ? `• ${change.previousPath} → ${change.path}`
      : `• ${change.path}`);
    return dependencies.requestConfirmation({
      title: 'Схоже на секрети',
      message: `Ці файли схожі на секрети й потраплять у ${repository.owner}/${repository.name} (гілка ${branch}). ${visibility} Пізніше видалення історію не очистить.`,
      details: lines.join('\n'),
      confirmLabel: 'Зберегти на GitHub все одно',
      danger: !isPrivate || !visibilityKnown,
      warning: Boolean(isPrivate && visibilityKnown),
    });
  };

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
    const readOnlyReason = repositoryReadOnlyReason(repository);
    if (readOnlyReason) {
      dependencies.setStorageError(readOnlyReason);
      return;
    }
    dependencies.setStorageError(null);
    try {
      // Persist pending note edits first so Working Tree/size preflight
      // sees the exact content that would be committed.
      if (documentType === 'note') await dependencies.flushPendingNoteSaves();
      let ownChanges: WorkingTreeChange[] = [];
      try {
        const all = await dependencies.readWorkingTree(repository.id, context.notes);
        ownChanges = all.filter(change => change.documentId === documentId);
      } catch {
        const path = documentType === 'note'
          ? context.notes.find(note => note.id === documentId)?.path
          : context.binaryDocuments[documentId]?.path;
        if (path) {
          ownChanges = [{
            id: documentId, documentId, documentKind: documentType, kind: 'modified', path,
          } as WorkingTreeChange];
        }
      }
      const fileSizes = await collectGitHubWriteSizes(ownChanges, repository.id);
      if (fileSizes.blocked.length > 0) {
        dependencies.setStorageError(githubBlockedFileSizeMessage(fileSizes.blocked));
        return;
      }
      if (!await confirmSensitiveCommit(ownChanges, repository, tab.branch, token)) return;
      if (documentType === 'note') {
        const note = context.notes.find(item => item.id === documentId)
          ?? await dependencies.readNote(documentId);
        if (note && !await confirmLocalAttachments([note])) return;
      }
      if (!await confirmLargeGitHubFiles(fileSizes.warning, repository, tab.branch)) return;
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
        dependencies.clearUndoEntries(repository.id, ownChanges.flatMap(change =>
          change.previousPath ? [change.path, change.previousPath] : [change.path]));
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
    const readOnlyReason = repositoryReadOnlyReason(activeRepository);
    if (readOnlyReason) {
      dependencies.setWorkingTreeError(readOnlyReason);
      return;
    }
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
    const token = dependencies.getAccessToken();
    if (!token) {
      dependencies.setWorkingTreeError('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
      return;
    }
    const branch = activeRepository.selectedBranch ?? activeRepository.defaultBranch;
    let fileSizes: Awaited<ReturnType<typeof collectGitHubWriteSizes>>;
    try {
      fileSizes = await collectGitHubWriteSizes(currentChanges, activeRepositoryId);
    } catch (error) {
      dependencies.setWorkingTreeError(error instanceof Error ? error.message : 'Не вдалося перевірити розміри файлів перед комітом.');
      return;
    }
    if (fileSizes.blocked.length > 0) {
      dependencies.setWorkingTreeError(githubBlockedFileSizeMessage(fileSizes.blocked));
      return;
    }
    if (!await confirmSensitiveCommit(currentChanges, activeRepository, branch, token)) return;
    const notesToCommit = currentChanges
      .filter(change => change.documentKind === 'note' && change.kind !== 'deleted'
        && !change.remoteOnly && !(change.kind === 'renamed' && !change.modifiedAfterRename))
      .flatMap(change => {
        const note = context.notes.find(item => item.id === change.documentId);
        return note ? [note] : [];
      });
    try {
      if (!await confirmLocalAttachments(notesToCommit)) return;
    } catch (error) {
      dependencies.setWorkingTreeError(error instanceof Error ? error.message : 'Не вдалося перевірити вкладення нотаток.');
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
    if (!await confirmLargeGitHubFiles(fileSizes.warning, activeRepository, branch)) return;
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
        dependencies.clearUndoEntries(activeRepositoryId);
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

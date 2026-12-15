import type { SetStateAction } from 'react';
import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceRepository, WorkspaceSnapshot } from '../../core/domain/workspace';
import type { RemoteConflictResolution, RemoteRepositoryChange, RemoteRepositoryInspection } from '../../core/domain/remote-repository';
import type { WorkingTreeChange } from '../../core/domain/working-tree';
import type { GitHubClient } from '../../infrastructure/github/github-client';
import {
  createGitHubRepositoryManifest,
  downloadGitHubRepositoryFile,
  downloadGitHubRepositoryFiles,
} from '../../infrastructure/github/github-repository-loader';
import { inspectRemoteRepository } from '../../infrastructure/github/remote-repository-inspection';
import { readWorkingTree } from '../../infrastructure/storage/local-working-tree';
import { applyRemoteWorkspaceRefresh } from '../../infrastructure/storage/local-workspace-file-system';
import { persistRemoteManifestWorkspace } from '../../infrastructure/storage/remote-manifest-store';
import { resolveRemoteWorkspaceConflict } from '../../infrastructure/storage/remote-workspace-conflicts';
import { GitHubClient as DefaultGitHubClient } from '../../infrastructure/github/github-client';

type BinaryUiState = {
  dirty: boolean;
  saveState: 'loading' | 'saved' | 'pending' | 'saving' | 'error';
  printRequest: number;
  downloadRequest: number;
};

type DownloadedSnapshot = Awaited<ReturnType<typeof downloadGitHubRepositoryFiles>>;
type RefreshResult = Awaited<ReturnType<typeof applyRemoteWorkspaceRefresh>>;
type ConflictResult = Awaited<ReturnType<typeof resolveRemoteWorkspaceConflict>>;

export interface RemoteWorkspaceSyncContext {
  activeRepositoryId: string;
  activeRepository: WorkspaceRepository;
  workspace: WorkspaceSnapshot | null;
  notes: DocumentRecord[];
  binaryDocuments: Record<string, BinaryDocumentRecord>;
  binaryUiState: Record<string, BinaryUiState>;
  remoteInspection: RemoteRepositoryInspection | null;
  remoteChecking: boolean;
  saveState: BinaryUiState['saveState'];
}

export interface RemoteWorkspaceSyncCommands {
  getSnapshot(): WorkspaceSnapshot;
  registerRepository(repository: WorkspaceRepository): void;
  closeTab(tabId: string): void;
  updateTab(tabId: string, updates: { title: string }): void;
}

export interface RemoteWorkspaceSyncDependencies {
  getContext(): RemoteWorkspaceSyncContext;
  getAccessToken(): string | null;
  createClient(token: string, owner: string, repository: string): GitHubClient;
  readWorkingTree(repositoryId: string, notes: DocumentRecord[]): Promise<WorkingTreeChange[]>;
  inspect(
    client: GitHubClient,
    repositoryId: string,
    branch: string,
    expectedHead: string,
    localChanges: WorkingTreeChange[],
  ): Promise<RemoteRepositoryInspection>;
  downloadSnapshot(client: GitHubClient, branch: string): Promise<DownloadedSnapshot>;
  downloadFile(client: GitHubClient, snapshot: { headSha: string; files: DownloadedSnapshot['tree']['files'] }, path: string): ReturnType<typeof downloadGitHubRepositoryFile>;
  applyRefresh(repositoryId: string, files: DownloadedSnapshot['files'], conflictingPaths: Set<string>): Promise<RefreshResult>;
  persistManifest(manifest: ReturnType<typeof createGitHubRepositoryManifest>): Promise<void>;
  createManifest(repositoryId: string, branch: string, snapshot: DownloadedSnapshot['tree']): ReturnType<typeof createGitHubRepositoryManifest>;
  resolveConflict(repositoryId: string, change: RemoteRepositoryChange, remoteFile: Awaited<ReturnType<typeof downloadGitHubRepositoryFile>>, resolution: RemoteConflictResolution): Promise<ConflictResult>;
  readNotes(): Promise<DocumentRecord[]>;
  readBinaryDocuments(): Promise<BinaryDocumentRecord[]>;
  flushPendingNoteSaves(): Promise<void>;
  commands: RemoteWorkspaceSyncCommands;
  deleteEditorState(documentId: string): void;
  deleteScrollPosition(documentId: string): void;
  dirtyNoteIds: Set<string>;
  dirtyTitleNoteIds: Set<string>;
  persistWorkspace(): void;
  refreshFileNodes(repositoryId: string): Promise<void>;
  requestConfirmation(options: {
    title: string;
    message: string;
    details: string;
    confirmLabel: string;
    danger: boolean;
  }): Promise<boolean>;
  setNotes(updater: SetStateAction<DocumentRecord[]>): void;
  setBinaryDocuments(updater: SetStateAction<Record<string, BinaryDocumentRecord>>): void;
  setBinaryUiState(updater: SetStateAction<Record<string, BinaryUiState>>): void;
  setRemoteInspection(inspection: RemoteRepositoryInspection): void;
  setRemoteChecking(value: boolean): void;
  setResolvingRemoteChangeId(value: string | null): void;
  setRemoteCheckError(value: string | null): void;
  setWorkingTreeNotice(value: string | null): void;
  setWorkingTreeError(value: string | null): void;
  setStorageError(value: string | null): void;
}

const LOCAL_REPOSITORY_ID = 'local-workspace';

/** Coordinates remote inspection, refresh and explicit conflict resolution outside App rendering. */
export function createRemoteWorkspaceSyncController(dependencies: RemoteWorkspaceSyncDependencies) {
  const inspectRemoteRepository = async (): Promise<void> => {
    const context = dependencies.getContext();
    const { activeRepositoryId, activeRepository, workspace, notes, binaryDocuments, binaryUiState, remoteChecking } = context;
    if (activeRepositoryId === LOCAL_REPOSITORY_ID || remoteChecking) return;
    dependencies.setRemoteChecking(true);
    dependencies.setRemoteCheckError(null);
    try {
      await dependencies.flushPendingNoteSaves();
      const token = dependencies.getAccessToken();
      if (!token) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
      const branch = activeRepository.selectedBranch ?? activeRepository.defaultBranch;
      const expectedHead = workspace?.repositories.find(item => item.id === activeRepositoryId)?.lastKnownHead ?? '';
      const client = dependencies.createClient(token, activeRepository.owner, activeRepository.name);
      const localChanges = await dependencies.readWorkingTree(activeRepositoryId, notes);
      const unsavedBinaryChanges: WorkingTreeChange[] = Object.values(binaryDocuments)
        .filter(document => document.repositoryId === activeRepositoryId && document.path && binaryUiState[document.id]?.dirty)
        .map(document => ({
          id: `modified:${document.id}`,
          kind: 'modified',
          documentId: document.id,
          documentKind: 'binary',
          path: document.path!,
          baseSha: document.baseSha,
        }));
      const inspection = await dependencies.inspect(client, activeRepositoryId, branch, expectedHead, [...localChanges, ...unsavedBinaryChanges]);
      dependencies.setRemoteInspection(inspection);
    } catch (error) {
      dependencies.setRemoteCheckError(error instanceof Error ? error.message : 'Не вдалося перевірити віддалені зміни.');
    } finally {
      dependencies.setRemoteChecking(false);
    }
  };

  const refreshRemoteRepository = async (): Promise<void> => {
    const context = dependencies.getContext();
    const { activeRepositoryId, activeRepository, workspace, notes, binaryDocuments, binaryUiState, remoteChecking, saveState } = context;
    if (activeRepositoryId === LOCAL_REPOSITORY_ID || remoteChecking) return;
    dependencies.setRemoteChecking(true);
    dependencies.setRemoteCheckError(null);
    dependencies.setWorkingTreeNotice(null);
    try {
      if (saveState === 'saving') throw new Error('Дочекайтеся завершення локального збереження.');
      await dependencies.flushPendingNoteSaves();
      const unsavedBinary = Object.values(binaryDocuments).some(document =>
        document.repositoryId === activeRepositoryId && binaryUiState[document.id]?.dirty,
      );
      if (unsavedBinary) throw new Error('Спочатку збережіть відкриті Office або HTML-документи.');
      const token = dependencies.getAccessToken();
      if (!token) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
      const branch = activeRepository.selectedBranch ?? activeRepository.defaultBranch;
      const expectedHead = workspace?.repositories.find(repository => repository.id === activeRepositoryId)?.lastKnownHead ?? '';
      const client = dependencies.createClient(token, activeRepository.owner, activeRepository.name);
      const localChanges = await dependencies.readWorkingTree(activeRepositoryId, notes);
      const inspection = await dependencies.inspect(client, activeRepositoryId, branch, expectedHead, localChanges);
      const snapshot = await dependencies.downloadSnapshot(client, branch);
      if (snapshot.headSha !== inspection.headSha) {
        throw new Error('Гілка GitHub змінилася під час оновлення. Перевірте віддалені зміни ще раз.');
      }
      const conflictingPaths = new Set(inspection.changes.filter(change => change.conflictsWithLocal).map(change => change.path));
      const applied = await dependencies.applyRefresh(activeRepositoryId, snapshot.files, conflictingPaths);
      if (applied.conflicts === 0) {
        await dependencies.persistManifest(dependencies.createManifest(activeRepositoryId, branch, snapshot.tree));
      }

      const refreshedNotes = await dependencies.readNotes();
      const replacedNoteIds = refreshedNotes.filter(note => {
        const previous = notes.find(item => item.id === note.id);
        return previous && previous.content !== note.content;
      }).map(note => note.id);
      for (const id of replacedNoteIds) {
        dependencies.deleteEditorState(id);
        dependencies.deleteScrollPosition(id);
        dependencies.dirtyNoteIds.delete(id);
        dependencies.dirtyTitleNoteIds.delete(id);
      }
      for (const id of applied.removedDocumentIds) {
        dependencies.deleteEditorState(id);
        dependencies.deleteScrollPosition(id);
        dependencies.dirtyNoteIds.delete(id);
        dependencies.dirtyTitleNoteIds.delete(id);
        dependencies.commands.closeTab(`note:${id}`);
        dependencies.commands.closeTab(`binary:${id}`);
      }
      dependencies.setNotes(refreshedNotes);
      const refreshedBinaries = await dependencies.readBinaryDocuments();
      dependencies.setBinaryDocuments(Object.fromEntries(refreshedBinaries.map(item => [item.id, item])));
      const inspectedHead = applied.conflicts === 0 ? snapshot.headSha : expectedHead;
      if (workspace && applied.conflicts === 0) {
        dependencies.commands.registerRepository({ ...activeRepository, lastKnownHead: snapshot.headSha });
        dependencies.persistWorkspace();
      }
      await dependencies.refreshFileNodes(activeRepositoryId);
      const latestChanges = await dependencies.readWorkingTree(activeRepositoryId, refreshedNotes);
      const nextInspection = await dependencies.inspect(client, activeRepositoryId, branch, inspectedHead, latestChanges);
      dependencies.setRemoteInspection(nextInspection);
      dependencies.setWorkingTreeNotice(
        `Оновлено з GitHub: додано ${applied.added}, змінено ${applied.updated}, видалено ${applied.deleted}. Конфліктів: ${applied.conflicts}.`,
      );
      dependencies.setWorkingTreeError(null);
      dependencies.setStorageError(null);
    } catch (error) {
      dependencies.setRemoteCheckError(error instanceof Error ? error.message : 'Не вдалося оновити робочий простір із GitHub.');
    } finally {
      dependencies.setRemoteChecking(false);
    }
  };

  const resolveRemoteConflict = async (change: RemoteRepositoryChange, resolution: RemoteConflictResolution): Promise<void> => {
    const context = dependencies.getContext();
    const { activeRepositoryId, activeRepository, workspace, remoteInspection, binaryDocuments, binaryUiState, remoteChecking, saveState } = context;
    if (activeRepositoryId === LOCAL_REPOSITORY_ID || remoteChecking || !remoteInspection || !change.conflictsWithLocal) return;
    if (resolution === 'take-remote') {
      const confirmed = await dependencies.requestConfirmation({
        title: change.kind === 'deleted' ? 'Видалити локальну версію?' : 'Прийняти версію GitHub?',
        message: change.kind === 'deleted'
          ? `Видалити локальний файл «${change.path}» відповідно до GitHub?`
          : `Замінити локальний файл «${change.path}» версією з GitHub?`,
        details: 'Локальний вміст цього файлу буде втрачено. Дія змінює лише локальний робочий простір і не створює коміт.',
        confirmLabel: change.kind === 'deleted' ? 'Видалити локальний файл' : 'Прийняти GitHub',
        danger: true,
      });
      if (!confirmed) return;
    }

    dependencies.setRemoteChecking(true);
    dependencies.setResolvingRemoteChangeId(change.id);
    dependencies.setRemoteCheckError(null);
    try {
      if (saveState === 'saving') throw new Error('Дочекайтеся завершення локального збереження.');
      await dependencies.flushPendingNoteSaves();
      const unsavedBinary = Object.values(binaryDocuments).some(document =>
        document.repositoryId === activeRepositoryId && binaryUiState[document.id]?.dirty,
      );
      if (unsavedBinary) throw new Error('Спочатку збережіть відкриті Office або HTML-документи.');
      const token = dependencies.getAccessToken();
      if (!token) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
      const branch = activeRepository.selectedBranch ?? activeRepository.defaultBranch;
      const expectedHead = workspace?.repositories.find(repository => repository.id === activeRepositoryId)?.lastKnownHead ?? '';
      const client = dependencies.createClient(token, activeRepository.owner, activeRepository.name);
      const snapshot = await client.getRepositorySnapshot(branch);
      if (snapshot.headSha !== remoteInspection.headSha) {
        throw new Error('Гілка GitHub змінилася після перевірки. Перевірте віддалені зміни ще раз.');
      }
      const remoteFile = await dependencies.downloadFile(client, snapshot, change.path);
      if (change.kind === 'deleted' ? remoteFile !== null : remoteFile === null) {
        throw new Error('Віддалений файл змінився після перевірки. Оновіть список конфліктів.');
      }
      const applied = await dependencies.resolveConflict(activeRepositoryId, change, remoteFile, resolution);

      const refreshedNotes = await dependencies.readNotes();
      const replacedNoteIds = refreshedNotes.filter(note => {
        const previous = context.notes.find(item => item.id === note.id);
        return previous && (previous.content !== note.content || previous.path !== note.path);
      }).map(note => note.id);
      for (const id of replacedNoteIds) {
        dependencies.deleteEditorState(id);
        dependencies.deleteScrollPosition(id);
        dependencies.dirtyNoteIds.delete(id);
        dependencies.dirtyTitleNoteIds.delete(id);
      }
      for (const id of applied.removedDocumentIds) {
        dependencies.deleteEditorState(id);
        dependencies.deleteScrollPosition(id);
        dependencies.dirtyNoteIds.delete(id);
        dependencies.dirtyTitleNoteIds.delete(id);
        dependencies.commands.closeTab(`note:${id}`);
        dependencies.commands.closeTab(`binary:${id}`);
      }
      dependencies.setNotes(refreshedNotes);

      const refreshedBinaries = await dependencies.readBinaryDocuments();
      dependencies.setBinaryDocuments(Object.fromEntries(refreshedBinaries.map(item => [item.id, item])));
      dependencies.setBinaryUiState(current => {
        const next = { ...current };
        for (const id of [...applied.updatedDocumentIds, ...applied.createdDocumentIds]) {
          if (refreshedBinaries.some(document => document.id === id)) {
            next[id] = { dirty: false, saveState: 'saved', printRequest: current[id]?.printRequest ?? 0, downloadRequest: current[id]?.downloadRequest ?? 0 };
          }
        }
        for (const id of applied.removedDocumentIds) delete next[id];
        return next;
      });

      if (workspace) {
        const snapshotTabs = dependencies.commands.getSnapshot().tabs;
        for (const note of refreshedNotes) {
          if (applied.updatedDocumentIds.includes(note.id) && snapshotTabs.some(tab => tab.id === `note:${note.id}`)) {
            dependencies.commands.updateTab(`note:${note.id}`, { title: note.title || 'Без назви' });
          }
        }
        for (const document of refreshedBinaries) {
          if (applied.updatedDocumentIds.includes(document.id) && snapshotTabs.some(tab => tab.id === `binary:${document.id}`)) {
            dependencies.commands.updateTab(`binary:${document.id}`, { title: document.title });
          }
        }
      }

      await dependencies.refreshFileNodes(activeRepositoryId);
      const latestChanges = await dependencies.readWorkingTree(activeRepositoryId, refreshedNotes);
      let nextInspection = await dependencies.inspect(client, activeRepositoryId, branch, expectedHead, latestChanges);
      if (nextInspection.changes.length === 0) {
        if (workspace) {
          dependencies.commands.registerRepository({ ...activeRepository, lastKnownHead: snapshot.headSha });
          dependencies.persistWorkspace();
        }
        nextInspection = await dependencies.inspect(client, activeRepositoryId, branch, snapshot.headSha, latestChanges);
      } else if (workspace) {
        dependencies.persistWorkspace();
      }
      dependencies.setRemoteInspection(nextInspection);
      dependencies.setWorkingTreeNotice(resolution === 'keep-local'
        ? `Локальну версію «${change.path}» залишено. Вона залишилася локальною зміною.`
        : `Версію GitHub для «${change.path}» прийнято.`);
      dependencies.setWorkingTreeError(null);
      dependencies.setStorageError(null);
    } catch (error) {
      dependencies.setRemoteCheckError(error instanceof Error ? error.message : 'Не вдалося розв’язати конфлікт.');
    } finally {
      dependencies.setRemoteChecking(false);
      dependencies.setResolvingRemoteChangeId(null);
    }
  };

  return { inspectRemoteRepository, refreshRemoteRepository, resolveRemoteConflict };
}

export function createDefaultRemoteWorkspaceSyncDependencies(): Pick<
  RemoteWorkspaceSyncDependencies,
  'createClient' | 'readWorkingTree' | 'inspect' | 'downloadSnapshot' | 'downloadFile' | 'applyRefresh' | 'persistManifest' | 'createManifest' | 'resolveConflict'
> {
  return {
    createClient: (token, owner, repository) => new DefaultGitHubClient(token, owner, repository),
    readWorkingTree,
    inspect: inspectRemoteRepository,
    downloadSnapshot: downloadGitHubRepositoryFiles,
    downloadFile: downloadGitHubRepositoryFile,
    applyRefresh: applyRemoteWorkspaceRefresh,
    persistManifest: persistRemoteManifestWorkspace,
    createManifest: createGitHubRepositoryManifest,
    resolveConflict: resolveRemoteWorkspaceConflict,
  };
}

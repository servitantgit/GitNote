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
import { inspectRemoteRepository, inspectRemoteRepositorySnapshot } from '../../infrastructure/github/remote-repository-inspection';
import { readWorkingTree } from '../../infrastructure/storage/local-working-tree';
import { applyRemoteWorkspaceChanges, applyRemoteWorkspaceRefresh, type RemoteWorkspaceChangeSet } from '../../infrastructure/storage/local-workspace-file-system';
import { database } from '../../infrastructure/storage/database';
import { persistRemoteManifestWorkspace } from '../../infrastructure/storage/remote-manifest-store';
import { resolveRemoteWorkspaceConflict } from '../../infrastructure/storage/remote-workspace-conflicts';
import { GitHubClient as DefaultGitHubClient } from '../../infrastructure/github/github-client';
import { noteTitleFromPath } from '../../core/domain/workspace-rename';
import { workspacePathName } from '../../core/domain/workspace-file-system';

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
  workingTreeCommitting?: boolean;
  logoutInProgress?: boolean;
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
  inspectSnapshot(snapshot: DownloadedSnapshot['tree'], repositoryId: string, branch: string, expectedHead: string, localChanges: WorkingTreeChange[]): Promise<RemoteRepositoryInspection>;
  readMaterializedBaselines(repositoryId: string): Promise<Map<string, { sha: string; kind: 'note' | 'binary'; documentId: string }>>;
  applyChanges(repositoryId: string, changes: RemoteWorkspaceChangeSet): Promise<RefreshResult>;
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


  const autoRefreshRemoteRepository = async (): Promise<void> => {
    const context = dependencies.getContext();
    const { activeRepositoryId, activeRepository, workspace, notes, binaryDocuments, binaryUiState, remoteChecking, saveState } = context;
    if (
      activeRepositoryId === LOCAL_REPOSITORY_ID
      || remoteChecking
      || saveState === 'saving'
      || context.workingTreeCommitting
      || context.logoutInProgress
      || activeRepository.id !== activeRepositoryId
    ) return;
    const token = dependencies.getAccessToken();
    if (!token) return;
    dependencies.setRemoteChecking(true);
    try {
      await dependencies.flushPendingNoteSaves();
      const branch = activeRepository.selectedBranch ?? activeRepository.defaultBranch;
      const expectedHead = workspace?.repositories.find(item => item.id === activeRepositoryId)?.lastKnownHead ?? '';
      const client = dependencies.createClient(token, activeRepository.owner, activeRepository.name);
      // One ref request is the steady-state cost on load/focus/online. The
      // recursive tree is read only after the branch head actually moved.
      const branchHead = await client.getBranchHead(branch);
      if (expectedHead && branchHead === expectedHead) return;
      const snapshot = await client.getRepositorySnapshot(branch);
      const current = dependencies.getContext();
      if (
        current.activeRepositoryId !== activeRepositoryId
        || current.workingTreeCommitting
        || current.logoutInProgress
        || (current.workspace?.repositories.find(item => item.id === activeRepositoryId)?.lastKnownHead ?? '') !== expectedHead
      ) return;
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
      const inspection = await dependencies.inspectSnapshot(
        snapshot, activeRepositoryId, branch, expectedHead, [...localChanges, ...unsavedBinaryChanges],
      );
      const conflictingPaths = new Set(
        inspection.changes.filter(change => change.conflictsWithLocal).map(change => change.path),
      );
      const manifest = dependencies.createManifest(activeRepositoryId, branch, snapshot);
      const manifestByPath = new Map(manifest.files.map(file => [file.path, file]));
      const materializedBaselines = await dependencies.readMaterializedBaselines(activeRepositoryId);
      const materializedPaths = new Set(materializedBaselines.keys());
      const updated = [];
      for (const change of inspection.changes) {
        if (change.kind !== 'modified' || change.conflictsWithLocal || !materializedPaths.has(change.path)) continue;
        const downloaded = await dependencies.downloadFile(client, snapshot, change.path);
        if (!downloaded) throw new Error(`Не вдалося завантажити оновлений файл «${change.path}».`);
        updated.push(downloaded);
      }

      // A remote rename/move arrives as delete+add. Preserve the materialized
      // document identity (tab, attachments) when the destination is the
      // unique same-basename or same-blob candidate, mirroring the active
      // document refresh path.
      const addedChanges = inspection.changes.filter(change => change.kind === 'added' && !change.conflictsWithLocal);
      const deletedChanges = inspection.changes.filter(change => change.kind === 'deleted' && !change.conflictsWithLocal);
      const claimedAddedPaths = new Set<string>();
      const moves: Array<{ previousPath: string; file: NonNullable<ReturnType<typeof manifestByPath.get>>; downloaded?: Awaited<ReturnType<typeof dependencies.downloadFile>> }> = [];
      for (const deleted of deletedChanges) {
        const baseline = materializedBaselines.get(deleted.path);
        if (!baseline) continue;
        const basename = deleted.path.split('/').at(-1);
        const candidates = addedChanges.filter(change => !claimedAddedPaths.has(change.path)
          && manifestByPath.get(change.path)?.kind === baseline.kind
          && (change.path.split('/').at(-1) === basename || change.remoteSha === baseline.sha));
        const sameName = candidates.filter(change => change.path.split('/').at(-1) === basename);
        const sameSha = candidates.filter(change => change.remoteSha === baseline.sha);
        const chosen = sameName.length === 1 ? sameName[0] : sameSha.length === 1 ? sameSha[0] : undefined;
        if (!chosen) continue;
        const file = manifestByPath.get(chosen.path)!;
        claimedAddedPaths.add(chosen.path);
        moves.push({
          previousPath: deleted.path,
          file,
          downloaded: file.sha === baseline.sha ? undefined : await dependencies.downloadFile(client, snapshot, chosen.path) ?? undefined,
        });
        if (file.sha !== baseline.sha && !moves.at(-1)!.downloaded) {
          throw new Error(`Не вдалося завантажити переміщений файл «${chosen.path}».`);
        }
      }
      const movedPreviousPaths = new Set(moves.map(move => move.previousPath));
      const beforeApply = dependencies.getContext();
      if (
        beforeApply.activeRepositoryId !== activeRepositoryId
        || beforeApply.workingTreeCommitting
        || beforeApply.logoutInProgress
      ) return;
      // Persist the manifest first: a visible remote-only node without its
      // manifest entry would be unopenable. If projection is blocked by a
      // local path operation/collision, apply the other safe changes, skip
      // additions, and do not advance the known head.
      let manifestPersisted = false;
      let manifestError: string | null = null;
      try {
        await dependencies.persistManifest(manifest);
        manifestPersisted = true;
      } catch (error) {
        manifestError = error instanceof Error ? error.message : 'Не вдалося оновити дерево GitHub.';
      }
      const applied = await dependencies.applyChanges(activeRepositoryId, {
        added: manifestPersisted
          ? addedChanges
            .filter(change => !claimedAddedPaths.has(change.path))
            .map(change => manifestByPath.get(change.path))
            .filter((file): file is NonNullable<typeof file> => Boolean(file))
          : [],
        moves: manifestPersisted ? moves : [],
        updated,
        deletedPaths: deletedChanges
          .filter(change => !movedPreviousPaths.has(change.path))
          .map(change => change.path),
        conflictingPaths,
      });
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
      const latestContext = dependencies.getContext();
      if (latestContext.activeRepositoryId !== activeRepositoryId || latestContext.logoutInProgress) return;
      // The user may have typed while GitHub was being checked. Never let the
      // refreshed snapshot roll those in-memory edits back.
      const initialById = new Map(notes.map(note => [note.id, note]));
      const currentById = new Map(latestContext.notes.map(note => [note.id, note]));
      const mergedNotes = refreshedNotes.map(note => {
        const current = currentById.get(note.id);
        const initial = initialById.get(note.id);
        return current && initial && current.content !== initial.content && !replacedNoteIds.includes(note.id)
          ? current
          : note;
      });
      for (const current of latestContext.notes) {
        if (!mergedNotes.some(note => note.id === current.id) && !applied.removedDocumentIds.includes(current.id)) {
          mergedNotes.push(current);
        }
      }
      dependencies.setNotes(mergedNotes);
      const refreshedBinaries = await dependencies.readBinaryDocuments();
      const mergedBinaries = Object.fromEntries(refreshedBinaries.map(item => [item.id, item]));
      for (const [id, current] of Object.entries(latestContext.binaryDocuments)) {
        if (!mergedBinaries[id] && !applied.removedDocumentIds.includes(id)) mergedBinaries[id] = current;
      }
      dependencies.setBinaryDocuments(mergedBinaries);
      if (workspace && manifestPersisted) {
        dependencies.commands.registerRepository({ ...activeRepository, lastKnownHead: snapshot.headSha });
        dependencies.persistWorkspace();
      }
      await dependencies.refreshFileNodes(activeRepositoryId);
      const latestChanges = await dependencies.readWorkingTree(activeRepositoryId, refreshedNotes);
      const nextInspection = await dependencies.inspectSnapshot(
        snapshot,
        activeRepositoryId,
        branch,
        manifestPersisted ? snapshot.headSha : expectedHead,
        [...latestChanges, ...unsavedBinaryChanges],
      );
      dependencies.setRemoteInspection(nextInspection);
      dependencies.setRemoteCheckError(manifestError);
      if (applied.added || applied.updated || applied.deleted || applied.conflicts) {
        dependencies.setWorkingTreeNotice(
          `Оновлено з GitHub: додано ${applied.added}, змінено ${applied.updated}, видалено ${applied.deleted}. Конфліктів: ${applied.conflicts}.`,
        );
      }
    } catch (error) {
      // Automatic checks must never trap the user or hide the local workspace.
      // The cached tree stays usable and manual «Перевірити GitHub» remains.
      dependencies.setRemoteCheckError(error instanceof Error ? error.message : 'Не вдалося автоматично перевірити GitHub.');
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
      const latestContext = dependencies.getContext();
      if (latestContext.activeRepositoryId !== activeRepositoryId || latestContext.logoutInProgress) return;
      // The user may have typed while GitHub was being checked. Never let the
      // refreshed snapshot roll those in-memory edits back.
      const initialById = new Map(notes.map(note => [note.id, note]));
      const currentById = new Map(latestContext.notes.map(note => [note.id, note]));
      const mergedNotes = refreshedNotes.map(note => {
        const current = currentById.get(note.id);
        const initial = initialById.get(note.id);
        return current && initial && current.content !== initial.content && !replacedNoteIds.includes(note.id)
          ? current
          : note;
      });
      for (const current of latestContext.notes) {
        if (!mergedNotes.some(note => note.id === current.id) && !applied.removedDocumentIds.includes(current.id)) {
          mergedNotes.push(current);
        }
      }
      dependencies.setNotes(mergedNotes);
      const refreshedBinaries = await dependencies.readBinaryDocuments();
      const mergedBinaries = Object.fromEntries(refreshedBinaries.map(item => [item.id, item]));
      for (const [id, current] of Object.entries(latestContext.binaryDocuments)) {
        if (!mergedBinaries[id] && !applied.removedDocumentIds.includes(id)) mergedBinaries[id] = current;
      }
      dependencies.setBinaryDocuments(mergedBinaries);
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
            dependencies.commands.updateTab(`note:${note.id}`, { title: noteTitleFromPath(note.path, note.title || 'Без назви') });
          }
        }
        for (const document of refreshedBinaries) {
          if (applied.updatedDocumentIds.includes(document.id) && snapshotTabs.some(tab => tab.id === `binary:${document.id}`)) {
            dependencies.commands.updateTab(`binary:${document.id}`, { title: document.path ? workspacePathName(document.path) : document.title });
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

  return { inspectRemoteRepository, autoRefreshRemoteRepository, refreshRemoteRepository, resolveRemoteConflict };
}

export function createDefaultRemoteWorkspaceSyncDependencies(): Pick<
  RemoteWorkspaceSyncDependencies,
  'createClient' | 'readWorkingTree' | 'inspect' | 'inspectSnapshot' | 'readMaterializedBaselines' | 'applyChanges' | 'downloadSnapshot' | 'downloadFile' | 'applyRefresh' | 'persistManifest' | 'createManifest' | 'resolveConflict'
> {
  return {
    createClient: (token, owner, repository) => new DefaultGitHubClient(token, owner, repository),
    readWorkingTree,
    inspect: inspectRemoteRepository,
    inspectSnapshot: inspectRemoteRepositorySnapshot,
    readMaterializedBaselines: async repositoryId => new Map((await database.remoteFiles.where('repositoryId').equals(repositoryId).toArray()).map(file => [file.path, { sha: file.sha, kind: file.kind, documentId: file.documentId }])),
    applyChanges: applyRemoteWorkspaceChanges,
    downloadSnapshot: downloadGitHubRepositoryFiles,
    downloadFile: downloadGitHubRepositoryFile,
    applyRefresh: applyRemoteWorkspaceRefresh,
    persistManifest: persistRemoteManifestWorkspace,
    createManifest: createGitHubRepositoryManifest,
    resolveConflict: resolveRemoteWorkspaceConflict,
  };
}

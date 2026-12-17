import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceRepository, WorkspaceSnapshot } from '../../core/domain/workspace';
import type { RemoteConflictResolution, RemoteRepositoryChange } from '../../core/domain/remote-repository';
import type { RemoteFileBaseline } from '../../core/domain/working-tree';
import type { RemoteRepositoryManifest } from '../../core/domain/remote-manifest';
import type { RemoteWorkspaceImportFile } from '../../infrastructure/storage/local-workspace-file-system';
import { GitHubClient } from '../../infrastructure/github/github-client';

type DocumentType = 'note' | 'binary';
type VersionChoice = 'local' | 'remote';
type BinaryUiState = { dirty: boolean; saveState: 'loading' | 'saved' | 'pending' | 'saving' | 'error'; printRequest: number; downloadRequest: number };

export interface RemoteDocumentRefreshCommands {
  registerRepository(repository: WorkspaceRepository): void;
  closeTab(tabId: string): void;
}

export interface RemoteDocumentRefreshDependencies {
  getWorkspace(): WorkspaceSnapshot | null;
  getNotes(): DocumentRecord[];
  getBinaryDocuments(): Record<string, BinaryDocumentRecord>;
  getBinaryUiState(): Record<string, BinaryUiState>;
  dirtyNoteIds: Set<string>;
  dirtyTitleNoteIds: Set<string>;
  deleteEditorState(documentId: string): void;
  deleteScrollPosition(documentId: string): void;
  commands: RemoteDocumentRefreshCommands;
  getAccessToken(): string | null;
  createClient(token: string, owner: string, repository: string): GitHubClient;
  readNote(documentId: string): Promise<DocumentRecord | null>;
  readBinaryDocumentIfPresent(documentId: string): Promise<BinaryDocumentRecord | null>;
  getBaseline(documentId: string): Promise<RemoteFileBaseline | undefined>;
  downloadRemoteFile(client: GitHubClient, snapshot: Awaited<ReturnType<GitHubClient['getRepositorySnapshot']>>, path: string): Promise<RemoteWorkspaceImportFile | null>;
  createManifest(repositoryId: string, branch: string, snapshot: Awaited<ReturnType<GitHubClient['getRepositorySnapshot']>>): RemoteRepositoryManifest;
  persistManifest(manifest: RemoteRepositoryManifest): Promise<void>;
  resolveConflict(repositoryId: string, change: RemoteRepositoryChange, remoteFile: RemoteWorkspaceImportFile | null, resolution: RemoteConflictResolution): Promise<{ updatedDocumentIds: string[]; removedDocumentIds: string[]; createdDocumentIds: string[] }>;
  requestVersionChoice(options: { title: string; message: string; details: string; localLabel: string; remoteLabel: string }): Promise<VersionChoice | null>;
  flushPendingNoteSaves(): Promise<void>;
  persistWorkspace(): void;
  refreshFileNodes(repositoryId: string): Promise<void>;
  isLatest(sequence: number): boolean;
  setNotes(updater: (current: DocumentRecord[]) => DocumentRecord[]): void;
  setBinaryDocuments(updater: (current: Record<string, BinaryDocumentRecord>) => Record<string, BinaryDocumentRecord>): void;
  setBinaryUiState(updater: (current: Record<string, BinaryUiState>) => Record<string, BinaryUiState>): void;
  setStorageError(message: string | null): void;
}

/** Reconciles a document opened from a remote repository with its current GitHub version. */
export function createRemoteDocumentRefreshController(dependencies: RemoteDocumentRefreshDependencies) {
  return async function refreshRemoteDocument(
    documentId: string,
    documentType: DocumentType,
    repositoryId: string,
    branch: string,
    sequence: number,
    preferredChoice?: VersionChoice,
  ): Promise<void> {
    const {
      getWorkspace, getNotes, getBinaryDocuments, getBinaryUiState,
      dirtyNoteIds, dirtyTitleNoteIds, deleteEditorState, deleteScrollPosition, commands,
      getAccessToken, createClient, readNote, readBinaryDocumentIfPresent, getBaseline,
      downloadRemoteFile, createManifest, persistManifest, resolveConflict, requestVersionChoice, flushPendingNoteSaves,
      persistWorkspace, refreshFileNodes, isLatest, setNotes, setBinaryDocuments,
      setBinaryUiState, setStorageError,
    } = dependencies;
    if (repositoryId === 'local-workspace') return;
    try {
      const workspace = getWorkspace();
      const repository = workspace?.repositories.find(item => item.id === repositoryId);
      if (!repository) throw new Error('Репозиторій для цієї вкладки більше не підключений.');
      if (workspace?.activeRepositoryId !== repositoryId) return;
      const token = getAccessToken();
      if (!token) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
      const client = createClient(token, repository.owner, repository.name);
      const noteAtOpen = documentType === 'note' ? getNotes().find(note => note.id === documentId) : undefined;
      const binaryAtOpen = documentType === 'binary' ? getBinaryDocuments()[documentId] : undefined;
      const binaryUiState = getBinaryUiState();
      const localDirtyAtOpen = documentType === 'note'
        ? Boolean(noteAtOpen && (noteAtOpen.syncState !== 'clean' || dirtyNoteIds.has(documentId) || dirtyTitleNoteIds.has(documentId)))
        : Boolean(binaryAtOpen && (binaryAtOpen.syncState !== 'clean' || binaryUiState[documentId]?.dirty));
      const record = documentType === 'note' ? await readNote(documentId) : await readBinaryDocumentIfPresent(documentId);
      if (!record) return;
      if (!record.path) return;

      const snapshot = await client.getRepositorySnapshot(branch);
      if (!isLatest(sequence)) return;
      const persistSnapshotManifest = async () => persistManifest(createManifest(repositoryId, branch, snapshot));
      const baseline = await getBaseline(documentId);
      let remotePath = baseline?.path ?? record.path;
      let remoteFile = snapshot.files.find(file => file.path === remotePath);
      let previousPath: string | undefined;
      if (!remoteFile && baseline) {
        const basename = remotePath.split('/').at(-1);
        const sameName = snapshot.files.filter(file => file.path.split('/').at(-1) === basename);
        const sameSha = snapshot.files.filter(file => file.sha === baseline.sha);
        const movedFile = sameName.length === 1 ? sameName[0] : sameSha.length === 1 ? sameSha[0] : undefined;
        if (movedFile) {
          previousPath = remotePath;
          remotePath = movedFile.path;
          remoteFile = movedFile;
        } else if (sameName.length > 1 || sameSha.length > 1) {
          const candidates = [...new Set([...sameName, ...sameSha].map(file => file.path))].slice(0, 10);
          setStorageError(`Віддалений файл «${baseline.path}» переміщено, але відповідник неоднозначний: ${candidates.join(' | ')}`);
          return;
        }
      }
      const currentNote = documentType === 'note' ? getNotes().find(note => note.id === documentId) : undefined;
      const currentBinaryUiState = getBinaryUiState();
      const localDirty = record.syncState !== 'clean'
        || (currentNote ? dirtyNoteIds.has(documentId) || dirtyTitleNoteIds.has(documentId) : false)
        || (documentType === 'binary' && Boolean(currentBinaryUiState[documentId]?.dirty));
      const baseSha = baseline?.sha ?? record.baseSha;
      const baseMode = baseline?.mode ?? record.baseMode;
      const remoteChanged = remoteFile
        ? remoteFile.path !== baseline?.path || remoteFile.sha !== baseSha || remoteFile.mode !== baseMode
        : Boolean(baseline || baseSha);
      const updateKnownHead = () => {
        const currentWorkspace = getWorkspace();
        const currentRepository = currentWorkspace?.repositories.find(item => item.id === repositoryId);
        if (currentRepository && currentRepository.lastKnownHead !== snapshot.headSha) {
          commands.registerRepository({ ...currentRepository, lastKnownHead: snapshot.headSha });
          persistWorkspace();
        }
      };
      // An unchanged remote baseline cannot conflict with edits made after this open began.
      // Only an explicit Take Remote/Discard request should replace the local draft in this case.
      if (!remoteChanged && !localDirtyAtOpen && preferredChoice !== 'remote') {
        await persistSnapshotManifest();
        await refreshFileNodes(repositoryId);
        updateKnownHead();
        return;
      }
      if (!remoteFile && !baseline && !baseSha) {
        await persistSnapshotManifest();
        await refreshFileNodes(repositoryId);
        updateKnownHead();
        return;
      }

      const change: RemoteRepositoryChange = {
        id: `${remoteFile ? (baseline || baseSha ? 'modified' : 'added') : 'deleted'}:${remotePath}`,
        kind: remoteFile ? (baseline || baseSha ? 'modified' : 'added') : 'deleted',
        path: remoteFile?.path ?? remotePath,
        previousPath,
        baseSha,
        remoteSha: remoteFile?.sha,
        conflictsWithLocal: true,
      };
      const downloaded = remoteFile ? await downloadRemoteFile(client, snapshot, remotePath) : null;
      if (!isLatest(sequence)) return;

      let choice: VersionChoice = preferredChoice ?? 'remote';
      if (localDirtyAtOpen || localDirty) {
        const selected = preferredChoice ?? await requestVersionChoice({
          title: 'Є локальна та віддалена версії',
          message: `Файл «${record.path}» має локальні дані, які відрізняються від GitHub.`,
          details: 'Оберіть, яку версію відкрити. Автоматичного об’єднання вмісту не буде.',
          localLabel: 'Відкрити локальну',
          remoteLabel: remoteFile ? 'Відкрити з GitHub' : 'Прийняти видалення',
        });
        if (!selected) return;
        choice = selected;
      }
      if (!isLatest(sequence)) return;

      const pendingNotes = getNotes().filter(note => dirtyNoteIds.has(note.id) || dirtyTitleNoteIds.has(note.id));
      if (pendingNotes.length) await flushPendingNoteSaves();

      if (documentType === 'binary' && choice === 'local' && getBinaryUiState()[documentId]?.dirty) {
        await resolveConflict(repositoryId, change, downloaded, 'keep-local');
        await persistSnapshotManifest();
        await refreshFileNodes(repositoryId);
        updateKnownHead();
        setStorageError(null);
        return;
      }

      const resolutionResult = await resolveConflict(repositoryId, change, downloaded, choice === 'remote' ? 'take-remote' : 'keep-local');
      await persistSnapshotManifest();
      updateKnownHead();
      const changedIds = choice === 'remote'
        ? [...new Set([...resolutionResult.updatedDocumentIds, ...resolutionResult.createdDocumentIds])]
        : [documentId];
      const removedIds = new Set(resolutionResult.removedDocumentIds);
      if (choice === 'remote') {
        for (const id of changedIds) {
          deleteEditorState(id);
          deleteScrollPosition(id);
          dirtyNoteIds.delete(id);
          dirtyTitleNoteIds.delete(id);
        }
      }
      for (const id of removedIds) {
        deleteEditorState(id);
        deleteScrollPosition(id);
        dirtyNoteIds.delete(id);
        dirtyTitleNoteIds.delete(id);
        commands.closeTab(`note:${id}`);
        commands.closeTab(`binary:${id}`);
      }
      if (removedIds.size > 0) persistWorkspace();
      const [refreshedNotes, refreshedBinaries] = await Promise.all([
        Promise.all(changedIds.map(id => readNote(id))),
        Promise.all(changedIds.map(id => readBinaryDocumentIfPresent(id))),
      ]);
      const validNotes = refreshedNotes.filter((note): note is DocumentRecord => Boolean(note));
      const validBinaries = refreshedBinaries.filter((document): document is BinaryDocumentRecord => Boolean(document));
      setNotes(current => {
        const nextNotes = current.filter(note => !removedIds.has(note.id));
        for (const note of validNotes) {
          const index = nextNotes.findIndex(item => item.id === note.id);
          if (index >= 0) nextNotes[index] = note;
          else nextNotes.push(note);
        }
        return nextNotes;
      });
      setBinaryDocuments(current => {
        const nextRecords = { ...current };
        for (const id of removedIds) delete nextRecords[id];
        for (const document of validBinaries) nextRecords[document.id] = document;
        return nextRecords;
      });
      if (choice === 'remote') {
        setBinaryUiState(current => {
          const nextState = { ...current };
          for (const id of removedIds) delete nextState[id];
          for (const document of validBinaries) {
            nextState[document.id] = { dirty: false, saveState: 'saved', printRequest: 0, downloadRequest: 0 };
          }
          return nextState;
        });
      }
      await refreshFileNodes(repositoryId);
      setStorageError(null);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Не вдалося перевірити версію файла на GitHub.');
    }
  };
}

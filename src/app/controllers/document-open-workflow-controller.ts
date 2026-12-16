import type { SetStateAction } from 'react';
import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import type { RemoteRepositoryManifest } from '../../core/domain/remote-manifest';
import { workspaceTabDocumentId, workspaceTabDocumentType, type WorkspaceRepository, type WorkspaceSnapshot } from '../../core/domain/workspace';
import type { WorkspaceFileNode } from '../../core/domain/workspace-file-system';
import { parentWorkspacePath, workspacePathName } from '../../core/domain/workspace-file-system';
import { GitHubApiError, type GitHubClient } from '../../infrastructure/github/github-client';
import type { RemoteFileOpenRequest } from '../services/open-remote-workspace-file';

type RemoteSnapshot = Awaited<ReturnType<GitHubClient['getRepositorySnapshot']>>;
type RemoteOpenSession = {
  invalidate(): void;
  beginOperation(): number;
  openRemoteFile(request: RemoteFileOpenRequest): Promise<unknown>;
};

export interface DocumentOpenWorkflowDependencies {
  localRepositoryId: string;
  getWorkspace(): WorkspaceSnapshot | null;
  getNotes(): DocumentRecord[];
  getFileNodes(): WorkspaceFileNode[];
  getActiveNote(): DocumentRecord | null;
  getActiveTab(): WorkspaceSnapshot['tabs'][number] | null;
  getBinaryDocuments(): Record<string, BinaryDocumentRecord>;
  readBinaryDocument(id: string): Promise<BinaryDocumentRecord>;
  setBinaryDocuments(updater: SetStateAction<Record<string, BinaryDocumentRecord>>): void;
  setBinaryUiState(updater: SetStateAction<Record<string, { dirty: boolean; saveState: 'loading' | 'saved' | 'pending' | 'saving' | 'error'; printRequest: number; downloadRequest: number }>>): void;
  openTab(tab: WorkspaceSnapshot['tabs'][number]): void;
  persistWorkspace(): void;
  remoteOpen: RemoteOpenSession;
  refreshRemoteDocument(documentId: string, documentType: 'note' | 'binary', repositoryId: string, branch: string, sequence: number): Promise<void> | void;
  setStartupRemoteTab(key: string): void;
  requestConfirmation(request: Parameters<RemoteFileOpenRequest['confirmLargeFile']>[0] | {
    title: string; message: string; confirmLabel: string; danger: boolean;
  }): Promise<boolean>;
  refreshFileNodes(): Promise<void>;
  setNotes(updater: SetStateAction<DocumentRecord[]>): void;
  openNote(note: DocumentRecord): void;
  onFileOpened(): void;
  setStorageError(value: string | null): void;
  listWorkspaceTree(repositoryId: string): Promise<WorkspaceFileNode[]>;
  resolveLinkPath(notePath: string, target: string, origin: string): string | null;
  getOrigin(): string;
  getAccessToken(): string | null;
  createGitHubClient(token: string, owner: string, repository: string): GitHubClient;
  createManifest(repositoryId: string, branch: string, snapshot: RemoteSnapshot): RemoteRepositoryManifest;
  getManifest(repositoryId: string, branch: string): Promise<RemoteRepositoryManifest | undefined>;
  persistManifestWorkspace(manifest: RemoteRepositoryManifest): Promise<unknown>;
  isLogoutInProgress(): boolean;
}

function binaryTab(document: BinaryDocumentRecord, branch: string): WorkspaceSnapshot['tabs'][number] {
  return {
    id: `binary:${document.id}`,
    repositoryId: document.repositoryId,
    branch,
    documentType: 'binary',
    documentId: document.id,
    title: document.title,
    openedAt: Date.now(),
  };
}

/** Owns document-open use cases while leaving editor and responsive UI state in App. */
export function createDocumentOpenWorkflowController(dependencies: DocumentOpenWorkflowDependencies) {
  const openBinaryDocument = async (id: string): Promise<void> => {
    dependencies.remoteOpen.invalidate();
    const workspace = dependencies.getWorkspace();
    if (!workspace) return;
    try {
      let document = dependencies.getBinaryDocuments()[id];
      if (!document) {
        document = await dependencies.readBinaryDocument(id);
        dependencies.setBinaryDocuments(current => ({ ...current, [id]: document! }));
      }
      const snapshot = dependencies.getWorkspace();
      if (!snapshot) return;
      const repository = snapshot.repositories.find(item => item.id === document!.repositoryId);
      const existing = snapshot.tabs.find(tab => workspaceTabDocumentType(tab) === 'binary' && workspaceTabDocumentId(tab) === id);
      const branch = existing?.branch ?? repository?.selectedBranch ?? repository?.defaultBranch ?? 'main';
      dependencies.openTab(binaryTab(document, branch));
      dependencies.persistWorkspace();
      dependencies.setBinaryUiState(current => ({
        ...current,
        [id]: current[id] ?? { dirty: false, saveState: 'saved', printRequest: 0, downloadRequest: 0 },
      }));
      dependencies.setStorageError(null);
      const sequence = dependencies.remoteOpen.beginOperation();
      dependencies.setStartupRemoteTab(`binary:${id}:${branch}`);
      void dependencies.refreshRemoteDocument(id, 'binary', document.repositoryId, branch, sequence);
    } catch (error) {
      dependencies.setStorageError(error instanceof Error ? error.message : 'Не вдалося відкрити документ.');
    }
  };

  const onNoteMaterialized = (note: DocumentRecord) => {
    dependencies.setNotes(current => current.some(item => item.id === note.id)
      ? current.map(item => item.id === note.id ? note : item)
      : [...current, note]);
  };

  const openFileNode = async (node: WorkspaceFileNode): Promise<void> => {
    try {
      if (!node.documentId) {
        const repository = dependencies.getWorkspace()?.repositories.find(item => item.id === node.repositoryId);
        if (!repository || node.repositoryId === dependencies.localRepositoryId) {
          throw new Error(`Локальний файл "${node.path}" не має документа.`);
        }
        await dependencies.remoteOpen.openRemoteFile({
          node,
          repository,
          confirmLargeFile: dependencies.requestConfirmation,
          getActiveRepositoryId: () => dependencies.getWorkspace()?.activeRepositoryId ?? null,
          refreshFileNodes: dependencies.refreshFileNodes,
          onNoteMaterialized,
          openNote: dependencies.openNote,
          openBinaryDocument,
        });
      } else {
        const note = dependencies.getNotes().find(item => item.id === node.documentId);
        if (note) dependencies.openNote(note);
        else await openBinaryDocument(node.documentId);
      }
      dependencies.setStorageError(null);
      dependencies.onFileOpened();
    } catch (error) {
      dependencies.setStorageError(error instanceof Error ? error.message : `Не вдалося відкрити "${node.path}".`);
    }
  };

  const openWorkspaceLink = (target: string): boolean => {
    const activeNote = dependencies.getActiveNote();
    if (!activeNote?.path) return false;
    const repositoryId = activeNote.repositoryId;
    const path = dependencies.resolveLinkPath(activeNote.path, target, dependencies.getOrigin());
    if (!path) return false;
    const node = dependencies.getFileNodes().find(item => item.repositoryId === repositoryId && item.kind === 'file' && item.path === path);
    if (node) {
      void openFileNode(node);
      return true;
    }

    const workspace = dependencies.getWorkspace();
    const repository = workspace?.repositories.find(item => item.id === repositoryId);
    if (!repository || repositoryId === dependencies.localRepositoryId) {
      void dependencies.listWorkspaceTree(repositoryId).then(nodes => {
        const refreshedNode = nodes.find(item => item.repositoryId === repositoryId && item.kind === 'file' && item.path === path);
        if (refreshedNode) {
          void openFileNode(refreshedNode);
          return;
        }
        dependencies.setStorageError(`Файл "${path}" не знайдено в активному робочому просторі.`);
      }).catch(error => {
        dependencies.setStorageError(error instanceof Error ? error.message : `Не вдалося відкрити файл "${path}".`);
      });
      return true;
    }

    const token = dependencies.getAccessToken();
    if (!token) {
      dependencies.setStorageError('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
      return true;
    }

    // The source tab owns its branch context, independently of the repository picker.
    const activeTab = dependencies.getActiveTab();
    const branch = activeTab?.repositoryId === repositoryId
      ? activeTab.branch
      : repository.selectedBranch ?? repository.defaultBranch;
    const diagnostic = {
      remoteTree: 'not requested',
      remoteFile: 'not checked',
      blobDownload: 'not started',
      localCache: 'not updated',
      documentOpen: 'not started',
    };
    void (async () => {
      const client = dependencies.createGitHubClient(token, repository.owner, repository.name);
      diagnostic.remoteTree = 'requesting';
      const snapshot = await client.getRepositorySnapshot(branch);
      if (dependencies.isLogoutInProgress()) return;
      diagnostic.remoteTree = `loaded; head=${snapshot.headSha}; files=${snapshot.files.length}`;
      const currentManifest = dependencies.createManifest(repositoryId, branch, snapshot);
      const storedManifest = await dependencies.getManifest(repositoryId, branch);
      if (dependencies.isLogoutInProgress()) return;
      if (!storedManifest || storedManifest.headSha === currentManifest.headSha) {
        await dependencies.persistManifestWorkspace(currentManifest);
      }
      const remoteFile = snapshot.files.find(file => file.path === path);
      if (!remoteFile) {
        diagnostic.remoteFile = 'not found (exact, case-sensitive path match)';
        const filename = path.split('/').at(-1)?.toLowerCase();
        const similarPaths = snapshot.files
          .filter(file => file.path.split('/').at(-1)?.toLowerCase() === filename)
          .map(file => file.path)
          .slice(0, 10);
        throw new Error(`Target path is absent from the returned Git tree. Same-filename paths: ${similarPaths.join(' | ') || '(none)'}`);
      }
      diagnostic.remoteFile = `found; sha=${remoteFile.sha}; size=${remoteFile.size}; mode=${remoteFile.mode}`;
      const remoteNode: WorkspaceFileNode = {
        id: `remote:${repositoryId}:${path}`,
        repositoryId,
        path,
        parentPath: parentWorkspacePath(path),
        name: workspacePathName(path),
        kind: 'file',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      await dependencies.remoteOpen.openRemoteFile({
        node: remoteNode,
        repository: { ...repository, selectedBranch: branch },
        onProgress: (stage, detail) => { diagnostic[stage] = detail; },
        requireActiveRepository: false,
        confirmLargeFile: dependencies.requestConfirmation,
        getActiveRepositoryId: () => dependencies.getWorkspace()?.activeRepositoryId ?? null,
        refreshFileNodes: dependencies.refreshFileNodes,
        onNoteMaterialized,
        openNote: dependencies.openNote,
        openBinaryDocument,
      });
    })().catch(error => {
      if (dependencies.isLogoutInProgress()) return;
      const errorMessage = error instanceof Error ? error.message : String(error);
      const apiDetails = error instanceof GitHubApiError
        ? `\nhttpStatus: ${error.status}\napiEndpoint: ${error.endpoint}`
        : '';
      const details = [
        'GitNotes internal-link diagnostic',
        `repositoryId: ${repositoryId}`,
        `repository: ${repository.owner}/${repository.name}`,
        `branch: ${branch}`,
        `sourceNote: ${activeNote.path}`,
        `originalTarget: ${target}`,
        `resolvedPath: ${path}`,
        'localTreeBeforeLookup: miss',
        `remoteTree: ${diagnostic.remoteTree}`,
        `remoteFile: ${diagnostic.remoteFile}`,
        `blobDownload: ${diagnostic.blobDownload}`,
        `localCache: ${diagnostic.localCache}`,
        `documentOpen: ${diagnostic.documentOpen}`,
        `error: ${errorMessage}${apiDetails}`,
      ].join('\n');
      dependencies.setStorageError(details);
    });
    return true;
  };

  return { openBinaryDocument, openFileNode, openWorkspaceLink };
}

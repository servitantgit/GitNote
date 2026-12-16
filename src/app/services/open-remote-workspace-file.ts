import type { DocumentMeta, DocumentRead, DocumentRecord } from '../../core/domain/document-source';
import type { RemoteRepositoryManifest, RemoteManifestFile } from '../../core/domain/remote-manifest';
import type { RemotePathOperation } from '../../core/domain/remote-path-operations';
import type { WorkspaceFileNode } from '../../core/domain/workspace-file-system';
import type { WorkspaceRepository } from '../../core/domain/workspace';
import { documentSource } from '../../infrastructure/storage/local-document-source';
import { cacheRemoteWorkspaceFile } from '../../infrastructure/storage/local-workspace-file-system';
import { remoteManifestStore } from '../../infrastructure/storage/remote-manifest-store';
import { downloadGitHubRepositoryFile } from '../../infrastructure/github/github-repository-loader';
import type { RemoteWorkspaceImportFile } from '../../infrastructure/storage/local-workspace-file-system';
import { GitHubClient } from '../../infrastructure/github/github-client';
import { readGitHubAccessToken } from '../../infrastructure/github/github-session';

export interface LargeFileConfirmation {
  title: string;
  message: string;
  details: string;
  confirmLabel: string;
  warning: boolean;
}

export interface RemoteFileOpenRequest {
  node: WorkspaceFileNode;
  repository: WorkspaceRepository;
  requireActiveRepository?: boolean;
  confirmLargeFile(request: LargeFileConfirmation): Promise<boolean>;
  getActiveRepositoryId(): string | null;
  refreshFileNodes(repositoryId: string): Promise<unknown>;
  onNoteMaterialized(note: DocumentRecord): void;
  openNote(note: DocumentRecord): void;
  openBinaryDocument(documentId: string): Promise<void>;
  onProgress?(stage: 'blobDownload' | 'localCache' | 'documentOpen', detail: string): void;
}

export interface RemoteFileOpenContext {
  isLatest(): boolean;
  setLoading(loading: boolean): void;
}

export interface RemoteFileOpenRuntime {
  readAccessToken(): string | null;
  getManifest(repositoryId: string, branch: string): Promise<RemoteRepositoryManifest | undefined>;
  getPathOperation(repositoryId: string, currentPath: string): Promise<RemotePathOperation | undefined>;
  createClient(token: string, owner: string, repository: string): GitHubClient;
  downloadFile(client: GitHubClient, snapshot: { headSha: string; files: Array<{ path: string; sha: string; size: number; mode: '100644' | '100755' }> }, path: string): Promise<RemoteWorkspaceImportFile | null>;
  cacheFile(repositoryId: string, downloaded: RemoteWorkspaceImportFile, remoteFile: RemoteManifestFile): Promise<{ documentId?: string }>;
  listNoteMetadata(): Promise<DocumentMeta[]>;
  readNote(documentId: string): Promise<DocumentRead>;
}

export const defaultRemoteFileOpenRuntime: RemoteFileOpenRuntime = {
  readAccessToken: readGitHubAccessToken,
  getManifest: (repositoryId, branch) => remoteManifestStore.get(repositoryId, branch),
  getPathOperation: (repositoryId, currentPath) => remoteManifestStore.getPathOperation(repositoryId, currentPath),
  createClient: (token, owner, repository) => new GitHubClient(token, owner, repository),
  downloadFile: downloadGitHubRepositoryFile,
  cacheFile: cacheRemoteWorkspaceFile,
  listNoteMetadata: () => documentSource.list(),
  readNote: documentId => documentSource.read(documentId),
};

function formatFileSize(bytes: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB'];
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

/** Loads and materializes one remote file. The repository tree remains metadata-only. */
export async function openRemoteWorkspaceFile(
  request: RemoteFileOpenRequest,
  context: RemoteFileOpenContext,
  runtime: RemoteFileOpenRuntime = defaultRemoteFileOpenRuntime,
): Promise<void> {
  const { node, repository, requireActiveRepository = true, confirmLargeFile, getActiveRepositoryId, refreshFileNodes, onNoteMaterialized, openNote, openBinaryDocument } = request;
  const { isLatest, setLoading } = context;
  const token = runtime.readAccessToken();
  if (!token) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');

  const branch = repository.selectedBranch ?? repository.defaultBranch;
  const manifest = await runtime.getManifest(node.repositoryId, branch);
  const pathOperation = await runtime.getPathOperation(node.repositoryId, node.path);
  const remotePath = pathOperation?.sourcePath ?? node.path;
  const remoteFile = manifest?.files.find(file => file.path === remotePath);
  if (!manifest || !remoteFile) {
    throw new Error(`Файл "${node.path}" відсутній у збереженому manifest гілки "${branch}". Оновіть дерево GitHub.`);
  }

  if (remoteFile.size > 50 * 1024 * 1024) {
    const details = remoteFile.size > 100 * 1024 * 1024
      ? 'GitHub блокує додавання звичайних Git-файлів понад 100 MiB. Цей запис може бути історичним, тому завантаження може завершитися помилкою.'
      : 'GitHub попереджає про файли понад 50 MiB. Завантаження може зайняти час і потребувати значного обсягу пам’яті браузера.';
    const confirmed = await confirmLargeFile({
      title: 'Великий файл',
      message: `Файл «${node.name}» має розмір ${formatFileSize(remoteFile.size)}.`,
      details,
      confirmLabel: 'Завантажити',
      warning: true,
    });
    if (!confirmed) return;
  }

  if (!isLatest()) return;
  setLoading(true);
  const client = runtime.createClient(token, repository.owner, repository.name);
  request.onProgress?.('blobDownload', 'requesting');
  const downloaded = await runtime.downloadFile(client, {
    headSha: manifest.headSha,
    files: [{ path: remoteFile.path, sha: remoteFile.sha, size: remoteFile.size, mode: remoteFile.mode }],
  }, remoteFile.path);
  if (!downloaded) throw new Error(`Не вдалося завантажити "${node.path}" за SHA з manifest.`);
  request.onProgress?.('blobDownload', `downloaded; kind=${downloaded.kind}`);

  // Cache immutable remote content even if navigation changed while downloading.
  // Only the active UI/document side effects are guarded by the sequence below.
  request.onProgress?.('localCache', 'caching');
  const downloadedAtCurrentPath = downloaded.path === node.path ? downloaded : { ...downloaded, path: node.path };
  const cachedNode = await runtime.cacheFile(node.repositoryId, downloadedAtCurrentPath, remoteFile);
  const documentId = cachedNode.documentId;
  request.onProgress?.('localCache', `cached; documentId=${documentId ?? '(missing)'}`);
  if (!documentId) throw new Error(`Файл "${node.path}" не отримав локальний document ID після завантаження.`);

  let materializedNote: DocumentRecord | null = null;
  if (downloaded.kind === 'note') {
    const meta = (await runtime.listNoteMetadata()).find(item => item.id === documentId);
    if (!meta) throw new Error(`Не знайдено метадані нотатки "${node.path}" після завантаження.`);
    materializedNote = { ...meta, ...await runtime.readNote(documentId) };
    onNoteMaterialized(materializedNote);
  }

  if (getActiveRepositoryId() === node.repositoryId) {
    await refreshFileNodes(node.repositoryId);
  }
  // A stale navigation must not prevent the cache/tree from catching up with the
  // completed download. Only opening the document is navigation-dependent.
  if (!isLatest() || (requireActiveRepository && getActiveRepositoryId() !== node.repositoryId)) return;

  request.onProgress?.('documentOpen', 'opening');
  if (materializedNote) openNote(materializedNote);
  else await openBinaryDocument(documentId);
  request.onProgress?.('documentOpen', 'opened');
}

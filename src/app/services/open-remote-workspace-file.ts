import type { DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceFileNode } from '../../core/domain/workspace-file-system';
import type { WorkspaceRepository } from '../../core/domain/workspace';
import { documentSource } from '../../infrastructure/storage/local-document-source';
import { cacheRemoteWorkspaceFile } from '../../infrastructure/storage/local-workspace-file-system';
import { remoteManifestStore } from '../../infrastructure/storage/remote-manifest-store';
import { downloadGitHubRepositoryFile } from '../../infrastructure/github/github-repository-loader';
import { GitHubClient } from '../../infrastructure/github/github-client';
import { readGitHubAccessToken } from '../../infrastructure/github/github-session';

interface LargeFileConfirmation {
  title: string;
  message: string;
  details: string;
  confirmLabel: string;
  warning: boolean;
}

interface RemoteFileOpenDependencies {
  node: WorkspaceFileNode;
  repository: WorkspaceRepository;
  isLatest(): boolean;
  setLoading(loading: boolean): void;
  confirmLargeFile(request: LargeFileConfirmation): Promise<boolean>;
  getActiveRepositoryId(): string | null;
  refreshFileNodes(repositoryId: string): Promise<unknown>;
  onNoteMaterialized(note: DocumentRecord): void;
  openNote(note: DocumentRecord): void;
  openBinaryDocument(documentId: string): Promise<void>;
}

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

/**
 * Loads one remote workspace file on demand. The repository tree remains metadata-only;
 * only the selected blob is fetched, then validated and materialized into the local cache.
 */
export async function openRemoteWorkspaceFile({
  node,
  repository,
  isLatest,
  setLoading,
  confirmLargeFile,
  getActiveRepositoryId,
  refreshFileNodes,
  onNoteMaterialized,
  openNote,
  openBinaryDocument,
}: RemoteFileOpenDependencies): Promise<void> {
  const token = readGitHubAccessToken();
  if (!token) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');

  const branch = repository.selectedBranch ?? repository.defaultBranch;
  const manifest = await remoteManifestStore.get(node.repositoryId, branch);
  const remoteFile = manifest?.files.find(file => file.path === node.path);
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
  const client = new GitHubClient(token, repository.owner, repository.name);
  const downloaded = await downloadGitHubRepositoryFile(client, {
    headSha: manifest.headSha,
    files: [{ path: remoteFile.path, sha: remoteFile.sha, size: remoteFile.size, mode: remoteFile.mode }],
  }, node.path);
  if (!downloaded) throw new Error(`Не вдалося завантажити "${node.path}" за SHA з manifest.`);

  const cachedNode = await cacheRemoteWorkspaceFile(node.repositoryId, downloaded, remoteFile);
  const documentId = cachedNode.documentId;
  if (!documentId) throw new Error(`Файл "${node.path}" не отримав локальний document ID після завантаження.`);

  let materializedNote: DocumentRecord | null = null;
  if (downloaded.kind === 'note') {
    const meta = (await documentSource.list()).find(item => item.id === documentId);
    if (!meta) throw new Error(`Не знайдено метадані нотатки "${node.path}" після завантаження.`);
    materializedNote = { ...meta, ...await documentSource.read(documentId) };
    onNoteMaterialized(materializedNote);
  }

  if (getActiveRepositoryId() === node.repositoryId) {
    await refreshFileNodes(node.repositoryId);
  }
  if (!isLatest() || getActiveRepositoryId() !== node.repositoryId) return;

  if (materializedNote) openNote(materializedNote);
  else await openBinaryDocument(documentId);
}

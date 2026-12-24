import { detectDocumentFormat, isPlainTextFormatId } from '../../core/domain/document-format';
import { createRemoteRepositoryManifest, type RemoteRepositoryManifest } from '../../core/domain/remote-manifest';
import { base64ToBytes } from './github-client';
import type { GitHubClient, GitHubFile } from './github-client';
import { importRemoteWorkspaceFiles, type RemoteWorkspaceImportFile } from '../storage/local-workspace-file-system';

const MIME_TYPES: Record<string, string> = {
  html: 'text/html', htm: 'text/html',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon',
  csv: 'text/csv', tsv: 'text/tab-separated-values',
};

function mediaTypeForPath(path: string): string {
  const extension = path.split('/').at(-1)?.split('.').at(-1)?.toLowerCase() ?? '';
  if (MIME_TYPES[extension]) return MIME_TYPES[extension];
  return isPlainTextFormatId(detectDocumentFormat(path).id) ? 'text/plain' : 'application/octet-stream';
}

/** Maps one already-read Git tree snapshot to the validated metadata-only manifest. */
export function createGitHubRepositoryManifest(
  repositoryId: string,
  branch: string,
  snapshot: { headSha: string; files: GitHubFile[] },
): RemoteRepositoryManifest {
  return createRemoteRepositoryManifest(
    repositoryId,
    branch,
    snapshot.headSha,
    snapshot.files.map(file => ({
      path: file.path,
      sha: file.sha,
      size: file.size,
      mode: file.mode as '100644' | '100755',
      kind: detectDocumentFormat(file.path).id === 'markdown' ? 'note' : 'binary',
    })),
  );
}

/** Reads the complete branch tree as metadata only; no Git blob endpoint is called. */
export async function readGitHubRepositoryManifest(
  client: GitHubClient,
  repositoryId: string,
  branch: string,
): Promise<RemoteRepositoryManifest> {
  return createGitHubRepositoryManifest(repositoryId, branch, await client.getRepositorySnapshot(branch));
}

export async function downloadGitHubRepositoryFile(
  client: GitHubClient,
  snapshot: { headSha: string; files: GitHubFile[] },
  path: string,
): Promise<RemoteWorkspaceImportFile | null> {
  const file = snapshot.files.find(item => item.path === path);
  if (!file) return null;
  if (file.mode !== '100644' && file.mode !== '100755') {
    throw new Error(`Unsupported Git file mode for "${file.path}". Symbolic links are not imported as regular files.`);
  }
  const blob = await client.getBlobBase64(file.sha);
  if (file.size > 0 && blob.size !== file.size) {
    throw new Error(`GitHub returned an unexpected size for "${file.path}".`);
  }
  if (detectDocumentFormat(file.path).id === 'markdown') {
    let content: string;
    try {
      content = new TextDecoder('utf-8', { fatal: true }).decode(base64ToBytes(blob.contentBase64));
    } catch {
      throw new Error(`Markdown file "${file.path}" is not valid UTF-8. Import was stopped.`);
    }
    return { path: file.path, sha: file.sha, mode: file.mode, kind: 'note', content };
  }
  const bytes = base64ToBytes(blob.contentBase64);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const mediaType = mediaTypeForPath(file.path);
  return {
    path: file.path, sha: file.sha, mode: file.mode, kind: 'binary',
    content: new Blob([buffer], { type: mediaType }), mediaType,
  };
}

export async function downloadGitHubRepositoryFiles(
  client: GitHubClient,
  branch: string,
): Promise<{ headSha: string; files: RemoteWorkspaceImportFile[]; tree: { headSha: string; files: GitHubFile[] } }> {
  const snapshot = await client.getRepositorySnapshot(branch);
  const files: RemoteWorkspaceImportFile[] = [];
  for (const file of snapshot.files) {
    const downloaded = await downloadGitHubRepositoryFile(client, snapshot, file.path);
    if (downloaded) files.push(downloaded);
  }
  return { headSha: snapshot.headSha, files, tree: snapshot };
}

/** Downloads a stable branch snapshot and imports it once without touching existing repository data. */
export async function importGitHubRepository(
  client: GitHubClient,
  repositoryId: string,
  branch: string,
): Promise<{ headSha: string; noteCount: number; binaryCount: number }> {
  const snapshot = await downloadGitHubRepositoryFiles(client, branch);
  const imported = await importRemoteWorkspaceFiles(repositoryId, snapshot.files, branch, snapshot.headSha);
  return { headSha: snapshot.headSha, ...imported };
}

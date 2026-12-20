import type { RemoteManifestFile } from '../../core/domain/remote-manifest';
import { rewriteWorkspaceMarkdownLinks } from '../../infrastructure/storage/markdown-workspace-links';

export interface RemoteMarkdownLinkRewrite {
  sourcePath: string;
  currentPath: string;
  sha: string;
  mode: RemoteManifestFile['mode'];
  size: number;
  content: string;
}

export interface RemoteMarkdownLinkRewriteProgress {
  completed: number;
  total: number;
  path: string;
}

export interface RemoteMarkdownLinkRewriteRuntime {
  readTextBlob(sha: string): Promise<string>;
}

const MARKDOWN_EXTENSION = /\.(?:md|markdown|mdown|mkd)$/i;
const MAX_CONCURRENT_BLOB_READS = 4;

export function isRemoteMarkdownPath(path: string): boolean {
  return MARKDOWN_EXTENSION.test(path);
}

/**
 * Scans unopened Markdown files in a captured remote manifest for links affected
 * by an explicit path relocation. It returns only changed bodies and never
 * writes to storage, so callers can abort without leaving a partial workspace.
 */
export async function scanRemoteMarkdownLinkRewrites(
  files: RemoteManifestFile[],
  materializedPaths: ReadonlySet<string>,
  pathChanges: ReadonlyMap<string, string>,
  runtime: RemoteMarkdownLinkRewriteRuntime,
  onProgress?: (progress: RemoteMarkdownLinkRewriteProgress) => void,
  indexedCandidatePaths?: ReadonlySet<string>,
  onIndexedDocument?: (document: { sourcePath: string; currentPath: string; sha: string; content: string }) => void | Promise<void>,
): Promise<RemoteMarkdownLinkRewrite[]> {
  const candidates = files.filter(file =>
    file.kind === 'note' && MARKDOWN_EXTENSION.test(file.path) && !materializedPaths.has(file.path)
      && (!indexedCandidatePaths || indexedCandidatePaths.has(file.path)),
  );
  if (candidates.length === 0 || pathChanges.size === 0) return [];

  const existingPaths = new Set(files.map(file => file.path));
  const results: RemoteMarkdownLinkRewrite[] = [];
  let nextIndex = 0;
  let completed = 0;
  let failure: unknown;

  const worker = async (): Promise<void> => {
    while (failure === undefined) {
      const index = nextIndex++;
      if (index >= candidates.length) return;
      const file = candidates[index];
      try {
        const content = await runtime.readTextBlob(file.sha);
        const currentPath = pathChanges.get(file.path) ?? file.path;
        const rewritten = rewriteWorkspaceMarkdownLinks(
          content, file.path, currentPath, pathChanges, existingPaths,
        );
        await onIndexedDocument?.({ sourcePath: file.path, currentPath, sha: file.sha, content: rewritten });
        if (rewritten !== content) {
          results.push({
            sourcePath: file.path,
            currentPath,
            sha: file.sha,
            mode: file.mode,
            size: file.size,
            content: rewritten,
          });
        }
        completed += 1;
        onProgress?.({ completed, total: candidates.length, path: file.path });
      } catch (error) {
        failure = error;
      }
    }
  };

  await Promise.all(Array.from(
    { length: Math.min(MAX_CONCURRENT_BLOB_READS, candidates.length) },
    () => worker(),
  ));
  if (failure !== undefined) throw failure;
  return results.sort((left, right) => left.sourcePath.localeCompare(right.sourcePath));
}

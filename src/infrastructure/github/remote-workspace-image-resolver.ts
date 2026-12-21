import { detectDocumentFormat } from '../../core/domain/document-format';
import { resolveWorkspaceAssetPath } from '../../core/domain/workspace-file-system';
import type { RemoteRepositoryManifest } from '../../core/domain/remote-manifest';
import { base64ToBytes, type GitHubClient } from './github-client';

type BlobReader = Pick<GitHubClient, 'getBlobBase64'>;
type RemoteImage = {
  path: string;
  sha: string;
  mode: '100644' | '100755';
  kind: 'binary';
  content: Blob;
  mediaType: string;
};

const IMAGE_MEDIA_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};

// In-flight and recently completed downloads, keyed by immutable blob SHA.
// Keeping the settled promise matters: callers persist the image into the
// workspace cache asynchronously, and a concurrent resolver arriving after
// the fetch but before that cache write would otherwise download it again.
const imageRequests = new Map<string, Promise<RemoteImage | null>>();
const MAX_CACHED_IMAGES = 32;

/**
 * Fetch one image referenced by a remote Markdown note using its saved branch
 * manifest. The caller persists the returned binary file through the normal
 * workspace cache so later opens reuse the same VFS node and remote baseline.
 */
export async function downloadRemoteWorkspaceImage(
  client: BlobReader,
  manifest: RemoteRepositoryManifest,
  notePath: string,
  target: string,
): Promise<RemoteImage | null> {
  const path = resolveWorkspaceAssetPath(notePath, target);
  if (!path) return null;

  const entry = manifest.files.find(file => file.path === path);
  if (!entry || entry.kind !== 'binary') return null;

  const format = detectDocumentFormat(path);
  const mediaType = format.id === 'image' ? IMAGE_MEDIA_TYPES[format.extension ?? ''] : undefined;
  if (!mediaType) return null;

  const key = [manifest.repositoryId, manifest.branch, path, entry.sha].join('\u0000');
  let request = imageRequests.get(key);
  if (!request) {
    request = (async () => {
      const remoteBlob = await client.getBlobBase64(entry.sha);
      if (remoteBlob.size !== entry.size) {
        throw new Error(`GitHub returned an unexpected size for image "${path}".`);
      }
      const bytes = base64ToBytes(remoteBlob.contentBase64);
      if (bytes.byteLength !== entry.size) {
        throw new Error(`Downloaded image "${path}" does not match its manifest size.`);
      }
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      return {
        path,
        sha: entry.sha,
        mode: entry.mode,
        kind: 'binary' as const,
        content: new Blob([buffer], { type: mediaType }),
        mediaType,
      };
    })();
    imageRequests.set(key, request);
    while (imageRequests.size > MAX_CACHED_IMAGES) {
      const oldest = imageRequests.keys().next().value;
      if (oldest === undefined || oldest === key) break;
      imageRequests.delete(oldest);
    }
    // Failures are not cached: a later resolve may retry.
    request.catch(() => {
      if (imageRequests.get(key) === request) imageRequests.delete(key);
    });
  }

  return request;
}

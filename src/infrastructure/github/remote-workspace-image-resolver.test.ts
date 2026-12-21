import { describe, expect, it, vi } from 'vitest';
import { createRemoteRepositoryManifest } from '../../core/domain/remote-manifest';
import { downloadRemoteWorkspaceImage } from './remote-workspace-image-resolver';

const imageBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const imageBase64 = btoa(String.fromCharCode(...imageBytes));

let manifestCounter = 0;
function manifest() {
  manifestCounter += 1;
  return createRemoteRepositoryManifest(`github:owner/repo-${manifestCounter}#main`, 'main', 'head', [
    { path: 'assets/cover image.png', sha: 'image-sha', size: imageBytes.length, mode: '100644', kind: 'binary' },
    { path: 'assets/readme.md', sha: 'note-sha', size: 12, mode: '100644', kind: 'note' },
    { path: 'assets/data.bin', sha: 'binary-sha', size: 4, mode: '100644', kind: 'binary' },
  ]);
}

describe('downloadRemoteWorkspaceImage', () => {
  it('resolves note-relative and URL-encoded paths, then downloads the manifest SHA', async () => {
    const getBlobBase64 = vi.fn(async () => ({ contentBase64: imageBase64, size: imageBytes.length }));
    const result = await downloadRemoteWorkspaceImage(
      { getBlobBase64 }, manifest(), 'docs/README.md', '../assets/cover%20image.png',
    );

    expect(getBlobBase64).toHaveBeenCalledOnce();
    expect(getBlobBase64).toHaveBeenCalledWith('image-sha');
    expect(result?.path).toBe('assets/cover image.png');
    expect(result?.kind).toBe('binary');
    expect(result?.mediaType).toBe('image/png');
    expect(result?.content.type).toBe('image/png');
    expect(result?.content.size).toBe(imageBytes.length);
  });

  it('resolves root-relative assets without escaping the repository', async () => {
    const getBlobBase64 = vi.fn(async () => ({ contentBase64: imageBase64, size: imageBytes.length }));
    const result = await downloadRemoteWorkspaceImage(
      { getBlobBase64 }, manifest(), 'nested/README.md', '/assets/cover%20image.png',
    );
    expect(result?.path).toBe('assets/cover image.png');

    const escaped = await downloadRemoteWorkspaceImage(
      { getBlobBase64 }, manifest(), 'README.md', '../../outside.png',
    );
    expect(escaped).toBeNull();
    expect(getBlobBase64).toHaveBeenCalledOnce();
  });

  it('does not request non-image files, notes, or external URLs', async () => {
    const getBlobBase64 = vi.fn(async () => ({ contentBase64: imageBase64, size: imageBytes.length }));
    expect(await downloadRemoteWorkspaceImage({ getBlobBase64 }, manifest(), 'README.md', 'assets/readme.md')).toBeNull();
    expect(await downloadRemoteWorkspaceImage({ getBlobBase64 }, manifest(), 'README.md', 'assets/data.bin')).toBeNull();
    expect(await downloadRemoteWorkspaceImage({ getBlobBase64 }, manifest(), 'README.md', 'https://example.com/image.png')).toBeNull();
    expect(getBlobBase64).not.toHaveBeenCalled();
  });

  it('rejects a blob whose reported or decoded size differs from the manifest', async () => {
    const getBlobBase64 = vi.fn(async () => ({ contentBase64: imageBase64, size: imageBytes.length + 1 }));
    await expect(downloadRemoteWorkspaceImage(
      { getBlobBase64 }, manifest(), 'README.md', 'assets/cover%20image.png',
    )).rejects.toThrow('unexpected size');
  });

  it('rejects decoded bytes that do not match the manifest even when the API size field matches', async () => {
    const getBlobBase64 = vi.fn(async () => ({ contentBase64: btoa('short'), size: imageBytes.length }));
    await expect(downloadRemoteWorkspaceImage(
      { getBlobBase64 }, manifest(), 'README.md', 'assets/cover%20image.png',
    )).rejects.toThrow('does not match its manifest size');
  });

  it('coalesces concurrent requests for the same branch asset and SHA', async () => {
    let release!: (value: { contentBase64: string; size: number }) => void;
    const getBlobBase64 = vi.fn(() => new Promise<{ contentBase64: string; size: number }>(resolve => { release = resolve; }));
    const client = { getBlobBase64 };
    const sharedManifest = manifest();
    const first = downloadRemoteWorkspaceImage(client, sharedManifest, 'docs/README.md', '../assets/cover%20image.png');
    const second = downloadRemoteWorkspaceImage(client, sharedManifest, 'other/README.md', '../assets/cover%20image.png');
    expect(getBlobBase64).toHaveBeenCalledOnce();
    release({ contentBase64: imageBase64, size: imageBytes.length });
    const [a, b] = await Promise.all([first, second]);
    expect(a?.path).toBe('assets/cover image.png');
    expect(b?.path).toBe('assets/cover image.png');
  });

  it('reuses the completed download while the caller is still caching it', async () => {
    const getBlobBase64 = vi.fn(async () => ({ contentBase64: imageBase64, size: imageBytes.length }));
    const sharedManifest = manifest();
    const first = await downloadRemoteWorkspaceImage(
      { getBlobBase64 }, sharedManifest, 'docs/README.md', '../assets/cover%20image.png',
    );
    // Regression: the pending entry used to be dropped as soon as the fetch
    // settled, before cacheRemoteWorkspaceFile finished, so a second
    // resolver in that window fetched the same blob again.
    const second = await downloadRemoteWorkspaceImage(
      { getBlobBase64 }, sharedManifest, 'docs/README.md', '../assets/cover%20image.png',
    );
    expect(getBlobBase64).toHaveBeenCalledOnce();
    expect(second).toBe(first);
  });

  it('does not cache failures, so a later resolve retries', async () => {
    const sharedManifest = manifest();
    const failing = vi.fn(async () => { throw new Error('network down'); });
    await expect(downloadRemoteWorkspaceImage(
      { getBlobBase64: failing }, sharedManifest, 'README.md', 'assets/cover%20image.png',
    )).rejects.toThrow('network down');
    const getBlobBase64 = vi.fn(async () => ({ contentBase64: imageBase64, size: imageBytes.length }));
    const result = await downloadRemoteWorkspaceImage(
      { getBlobBase64 }, sharedManifest, 'README.md', 'assets/cover%20image.png',
    );
    expect(result?.path).toBe('assets/cover image.png');
    expect(getBlobBase64).toHaveBeenCalledOnce();
  });
});

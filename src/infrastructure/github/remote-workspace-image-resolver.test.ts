import { describe, expect, it, vi } from 'vitest';
import { createRemoteRepositoryManifest } from '../../core/domain/remote-manifest';
import { downloadRemoteWorkspaceImage } from './remote-workspace-image-resolver';

const imageBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const imageBase64 = btoa(String.fromCharCode(...imageBytes));

function manifest() {
  return createRemoteRepositoryManifest('github:owner/repo#main', 'main', 'head', [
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
    const first = downloadRemoteWorkspaceImage(client, manifest(), 'docs/README.md', '../assets/cover%20image.png');
    const second = downloadRemoteWorkspaceImage(client, manifest(), 'other/README.md', '../assets/cover%20image.png');
    expect(getBlobBase64).toHaveBeenCalledOnce();
    release({ contentBase64: imageBase64, size: imageBytes.length });
    const [a, b] = await Promise.all([first, second]);
    expect(a?.path).toBe('assets/cover image.png');
    expect(b?.path).toBe('assets/cover image.png');
  });
});

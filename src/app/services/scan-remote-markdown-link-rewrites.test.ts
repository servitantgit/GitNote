import { describe, expect, it, vi } from 'vitest';
import type { RemoteManifestFile } from '../../core/domain/remote-manifest';
import { scanRemoteMarkdownLinkRewrites } from './scan-remote-markdown-link-rewrites';

const files: RemoteManifestFile[] = [
  { path: 'Notes/index.md', sha: 'index-sha', size: 40, mode: '100644', kind: 'note' },
  { path: 'Notes/guide.md', sha: 'guide-sha', size: 50, mode: '100644', kind: 'note' },
  { path: 'Notes/data.json', sha: 'json-sha', size: 10, mode: '100644', kind: 'binary' },
  { path: 'Images/photo.png', sha: 'image-sha', size: 20, mode: '100644', kind: 'binary' },
];

describe('scanRemoteMarkdownLinkRewrites', () => {
  it('rewrites inbound links in unopened notes and links inside the moved note', async () => {
    const readTextBlob = vi.fn(async (sha: string) => ({
      'index-sha': '[Guide](guide.md)\n![Photo](../Images/photo.png)',
      'guide-sha': '[Index](index.md)',
    })[sha] ?? '');
    const changes = new Map([
      ['Notes/guide.md', 'Archive/guide.md'],
      ['Images/photo.png', 'Media/photo.png'],
    ]);

    const result = await scanRemoteMarkdownLinkRewrites(files, new Set(), changes, { readTextBlob });

    expect(result).toEqual([
      {
        sourcePath: 'Notes/guide.md', currentPath: 'Archive/guide.md',
        sha: 'guide-sha', mode: '100644', size: 50,
        content: '[Index](../Notes/index.md)',
      },
      {
        sourcePath: 'Notes/index.md', currentPath: 'Notes/index.md',
        sha: 'index-sha', mode: '100644', size: 40,
        content: '[Guide](../Archive/guide.md)\n![Photo](../Media/photo.png)',
      },
    ]);
    expect(readTextBlob).toHaveBeenCalledTimes(2);
    expect(readTextBlob).toHaveBeenCalledWith('index-sha');
    expect(readTextBlob).toHaveBeenCalledWith('guide-sha');
  });

  it('does not fetch materialized notes or non-Markdown files', async () => {
    const readTextBlob = vi.fn(async () => '[Guide](guide.md)');
    await scanRemoteMarkdownLinkRewrites(
      files,
      new Set(['Notes/index.md']),
      new Map([['Notes/guide.md', 'Archive/guide.md']]),
      { readTextBlob },
    );

    expect(readTextBlob).toHaveBeenCalledTimes(1);
    expect(readTextBlob).toHaveBeenCalledWith('guide-sha');
  });

  it('reports progress for every successfully scanned remote Markdown file', async () => {
    const onProgress = vi.fn();
    await scanRemoteMarkdownLinkRewrites(
      files,
      new Set(),
      new Map([['Notes/guide.md', 'Archive/guide.md']]),
      { readTextBlob: async () => '[Unchanged](missing.md)' },
      onProgress,
    );

    expect(onProgress).toHaveBeenCalledTimes(2);
    expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ total: 2 }));
    expect(onProgress.mock.calls.map(([progress]) => progress.completed).sort()).toEqual([1, 2]);
  });

  it('fails the whole scan when a remote blob cannot be read', async () => {
    await expect(scanRemoteMarkdownLinkRewrites(
      files,
      new Set(),
      new Map([['Notes/guide.md', 'Archive/guide.md']]),
      { readTextBlob: async sha => { if (sha === 'guide-sha') throw new Error('blob unavailable'); return ''; } },
    )).rejects.toThrow('blob unavailable');
  });

  it('reindexes a moved remote Markdown document even when its content does not change', async () => {
    const readTextBlob = vi.fn(async () => '# No links');
    const onIndexedDocument = vi.fn();
    const rewrites = await scanRemoteMarkdownLinkRewrites(
      files,
      new Set(),
      new Map([['Notes/guide.md', 'Archive/guide.md']]),
      { readTextBlob },
      undefined,
      new Set(['Notes/guide.md']),
      onIndexedDocument,
    );

    expect(rewrites).toEqual([]);
    expect(onIndexedDocument).toHaveBeenCalledWith({
      sourcePath: 'Notes/guide.md',
      currentPath: 'Archive/guide.md',
      sha: 'guide-sha',
      content: '# No links',
    });
  });

  it('does not fetch anything when no path changes exist', async () => {
    const readTextBlob = vi.fn(async () => '');
    await expect(scanRemoteMarkdownLinkRewrites(files, new Set(), new Map(), { readTextBlob })).resolves.toEqual([]);
    expect(readTextBlob).not.toHaveBeenCalled();
  });

  it('reads only the indexed remote dependents, not unrelated Markdown documents', async () => {
    const readTextBlob = vi.fn(async (sha: string) => ({
      'guide-sha': '[Photo](../Images/photo.png)',
    })[sha] ?? '');
    await scanRemoteMarkdownLinkRewrites(
      files,
      new Set(),
      new Map([['Images/photo.png', 'Media/photo.png']]),
      { readTextBlob },
      undefined,
      new Set(['Notes/guide.md']),
    );
    expect(readTextBlob).toHaveBeenCalledTimes(1);
    expect(readTextBlob).toHaveBeenCalledWith('guide-sha');
  });
});

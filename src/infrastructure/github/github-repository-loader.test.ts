import { describe, expect, it, vi } from 'vitest';
import { downloadGitHubRepositoryFiles, readGitHubRepositoryManifest } from './github-repository-loader';
import type { GitHubClient } from './github-client';

function base64(value: string | Uint8Array): string {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function client(snapshot: unknown, blobs: Record<string, { contentBase64: string; size: number }>): GitHubClient {
  return {
    getRepositorySnapshot: vi.fn().mockResolvedValue(snapshot),
    getBlobBase64: vi.fn(async (sha: string) => {
      const blob = blobs[sha];
      if (!blob) throw new Error(`Unexpected blob: ${sha}`);
      return blob;
    }),
  } as unknown as GitHubClient;
}

describe('downloadGitHubRepositoryFiles', () => {
  it('decodes Markdown as UTF-8 and preserves non-Markdown files as typed binary Blobs', async () => {
    const markdown = '# Нотатка 🇺🇦';
    const binary = new Uint8Array([0, 1, 2, 255]);
    const api = client({
      headSha: 'head-sha',
      files: [
        { path: 'Notes/readme.md', sha: 'markdown-sha', size: new TextEncoder().encode(markdown).length, mode: '100644' },
        { path: 'assets/image.png', sha: 'image-sha', size: binary.length, mode: '100644' },
      ],
    }, {
      'markdown-sha': { contentBase64: base64(markdown), size: new TextEncoder().encode(markdown).length },
      'image-sha': { contentBase64: base64(binary), size: binary.length },
    });

    const result = await downloadGitHubRepositoryFiles(api, 'main');

    expect(result.headSha).toBe('head-sha');
    expect(result.tree).toMatchObject({
      headSha: 'head-sha',
      files: [{ path: 'Notes/readme.md', sha: 'markdown-sha' }, { path: 'assets/image.png', sha: 'image-sha' }],
    });
    expect(api.getRepositorySnapshot).toHaveBeenCalledWith('main');
    expect(api.getBlobBase64).toHaveBeenNthCalledWith(1, 'markdown-sha');
    expect(api.getBlobBase64).toHaveBeenNthCalledWith(2, 'image-sha');
    expect(api.getBlobBase64).toHaveBeenCalledTimes(2);
    expect(result.files[0]).toMatchObject({ path: 'Notes/readme.md', sha: 'markdown-sha', kind: 'note', content: markdown });
    const image = result.files[1];
    expect(image).toMatchObject({ path: 'assets/image.png', sha: 'image-sha', kind: 'binary', mediaType: 'image/png' });
    if (image.kind !== 'binary') throw new Error('Expected binary file.');
    expect(image.content.size).toBe(binary.length);
    expect(image.content.type).toBe('image/png');
  });

  it('imports Markdown aliases as notes and preserves HTML aliases and unknown files as binary Blobs', async () => {
    const markdown = '# Remote Markdown alias';
    const html = '<h1>Legacy HTML</h1>';
    const unknown = new Uint8Array([7, 8, 9]);
    const api = client({
      headSha: 'head-sha',
      files: [
        { path: 'Notes/readme.markdown', sha: 'markdown-sha', size: new TextEncoder().encode(markdown).length, mode: '100644' },
        { path: 'legacy/page.htm', sha: 'html-sha', size: new TextEncoder().encode(html).length, mode: '100644' },
        { path: 'misc/custom.unknownext', sha: 'unknown-sha', size: unknown.length, mode: '100644' },
      ],
    }, {
      'markdown-sha': { contentBase64: base64(markdown), size: new TextEncoder().encode(markdown).length },
      'html-sha': { contentBase64: base64(html), size: new TextEncoder().encode(html).length },
      'unknown-sha': { contentBase64: base64(unknown), size: unknown.length },
    });

    const result = await downloadGitHubRepositoryFiles(api, 'main');

    expect(result.files[0]).toMatchObject({ path: 'Notes/readme.markdown', kind: 'note', content: markdown });
    expect(result.files[1]).toMatchObject({ path: 'legacy/page.htm', kind: 'binary', mediaType: 'text/html' });
    expect(result.files[2]).toMatchObject({ path: 'misc/custom.unknownext', kind: 'binary', mediaType: 'application/octet-stream' });
    for (const file of result.files.slice(1)) {
      if (file.kind !== 'binary') throw new Error('Expected binary file.');
      expect(file.content.size).toBeGreaterThan(0);
    }
  });

  it('materializes .gitignore and config files as text/plain binary documents', async () => {
    const gitignore = 'node_modules/\ndist/';
    const config = '{"name":"gitnotes"}';
    const api = client({
      headSha: 'head-sha',
      files: [
        { path: '.gitignore', sha: 'ignore-sha', size: gitignore.length, mode: '100644' },
        { path: 'config.json', sha: 'config-sha', size: config.length, mode: '100644' },
      ],
    }, {
      'ignore-sha': { contentBase64: base64(gitignore), size: gitignore.length },
      'config-sha': { contentBase64: base64(config), size: config.length },
    });

    const result = await downloadGitHubRepositoryFiles(api, 'main');
    expect(result.files[0]).toMatchObject({ path: '.gitignore', kind: 'binary', mediaType: 'text/plain' });
    expect(result.files[1]).toMatchObject({ path: 'config.json', kind: 'binary', mediaType: 'text/plain' });
  });

  it('stops the download when a Markdown blob is not valid UTF-8', async () => {
    const api = client({
      headSha: 'head-sha',
      files: [{ path: 'broken.md', sha: 'broken-sha', size: 1, mode: '100644' }],
    }, { 'broken-sha': { contentBase64: base64(new Uint8Array([255])), size: 1 } });

    await expect(downloadGitHubRepositoryFiles(api, 'main')).rejects.toThrow('Markdown file "broken.md" is not valid UTF-8');
  });

  it('rejects a blob whose size does not match the repository tree', async () => {
    const api = client({
      headSha: 'head-sha',
      files: [{ path: 'file.bin', sha: 'blob-sha', size: 4, mode: '100644' }],
    }, { 'blob-sha': { contentBase64: base64(new Uint8Array([1, 2])), size: 2 } });

    await expect(downloadGitHubRepositoryFiles(api, 'main')).rejects.toThrow('unexpected size for "file.bin"');
  });

  it('rejects symbolic links instead of importing their target text as a regular file', async () => {
    const api = client({
      headSha: 'head-sha',
      files: [{ path: 'shortcut', sha: 'link-sha', size: 8, mode: '120000' }],
    }, { 'link-sha': { contentBase64: base64('target.md'), size: 8 } });
    await expect(downloadGitHubRepositoryFiles(api, 'main')).rejects.toThrow('Unsupported Git file mode');
  });
});

describe('readGitHubRepositoryManifest', () => {
  it('reads the branch tree metadata without downloading any blob bodies', async () => {
    const api = client({
      headSha: 'manifest-head',
      files: [
        { path: 'README.md', sha: 'readme-sha', size: 42, mode: '100644' },
        { path: 'assets/logo.png', sha: 'logo-sha', size: 2048, mode: '100755' },
      ],
    }, {});

    const manifest = await readGitHubRepositoryManifest(api, 'github:owner/repo#main', 'main');

    expect(manifest).toMatchObject({
      repositoryId: 'github:owner/repo#main',
      branch: 'main',
      headSha: 'manifest-head',
      files: [
        { path: 'README.md', sha: 'readme-sha', size: 42, mode: '100644', kind: 'note' },
        { path: 'assets/logo.png', sha: 'logo-sha', size: 2048, mode: '100755', kind: 'binary' },
      ],
    });
    expect(api.getRepositorySnapshot).toHaveBeenCalledOnce();
    expect(api.getBlobBase64).not.toHaveBeenCalled();
  });
});

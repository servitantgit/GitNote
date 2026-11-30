import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GitHubClient,
  GitHubConflictError,
  GitHubApiError,
  base64ToBytes,
  blobToBase64,
  utf8ToBase64,
} from './github-client';

function response(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
}

afterEach(() => vi.unstubAllGlobals());

describe('GitHubClient', () => {
  it('invokes the native fetch implementation with its global receiver', async () => {
    const fetcher = vi.fn(function (this: unknown) {
      expect(this).toBe(globalThis);
      return Promise.resolve(response({ login: 'owner', name: 'Owner', avatar_url: '' }));
    });
    vi.stubGlobal('fetch', fetcher);
    const client = new GitHubClient('token');

    await expect(client.getAuthenticatedUser()).resolves.toMatchObject({ login: 'owner' });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('lists repositories with bounded pagination and GitHub-supported headers', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response(Array.from({ length: 100 }, (_, id) => ({ id }))))
      .mockResolvedValueOnce(response([{ id: 100 }]));
    const client = new GitHubClient('token', undefined, undefined, fetcher);

    const repositories = await client.listUserRepositories();

    expect(repositories).toHaveLength(101);
    expect(fetcher).toHaveBeenCalledTimes(2);
    const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(new URL(url).searchParams.get('affiliation')).toBe('owner,collaborator,organization_member');
    expect(options.headers).toMatchObject({
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer token',
      'X-GitHub-Api-Version': '2022-11-28',
    });
  });

  it('loads the recursive file tree from the branch commit tree', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response({ object: { sha: 'head-sha' } }))
      .mockResolvedValueOnce(response({ tree: { sha: 'base-tree' } }))
      .mockResolvedValueOnce(response({ tree: [
        { path: 'Notes/a.md', type: 'blob', sha: 'blob-a', size: 12, mode: '100644' },
        { path: 'Notes', type: 'tree', sha: 'tree-a' },
      ] }));
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);

    await expect(client.getTree('main')).resolves.toEqual([
      { path: 'Notes/a.md', sha: 'blob-a', size: 12, mode: '100644' },
    ]);
    expect(String(fetcher.mock.calls[2][0])).toContain('recursive=1');
  });

  it('returns the exact branch head alongside its recursive tree snapshot', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response({ object: { sha: 'snapshot-head' } }))
      .mockResolvedValueOnce(response({ tree: { sha: 'snapshot-tree' } }))
      .mockResolvedValueOnce(response({ tree: [
        { path: 'README.md', type: 'blob', sha: 'readme-blob', size: 7, mode: '100644' },
      ] }));
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);
    await expect(client.getRepositorySnapshot('main')).resolves.toEqual({
      headSha: 'snapshot-head',
      files: [{ path: 'README.md', sha: 'readme-blob', size: 7, mode: '100644' }],
    });
  });

  it('rejects submodules and symbolic links rather than silently omitting them', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response({ object: { sha: 'head' } }))
      .mockResolvedValueOnce(response({ tree: { sha: 'base' } }))
      .mockResolvedValueOnce(response({ tree: [{ path: 'linked', type: 'blob', mode: '120000', sha: 'link' }] }));
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);
    await expect(client.getRepositorySnapshot('main')).rejects.toThrow('symbolic link');
  });

  it('rejects a truncated GitHub tree rather than silently loading an incomplete workspace', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response({ object: { sha: 'head' } }))
      .mockResolvedValueOnce(response({ tree: { sha: 'base' } }))
      .mockResolvedValueOnce(response({ truncated: true, tree: [] }));
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);
    await expect(client.getTree('main')).rejects.toThrow('too large to load completely');
  });

  it('preserves binary blobs as base64 bytes', async () => {
    const fetcher = vi.fn().mockResolvedValue(response({
      encoding: 'base64',
      content: 'AAEC/w==\n',
      size: 4,
    }));
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);
    const blob = await client.getBlobBase64('blob-sha');
    expect(base64ToBytes(blob.contentBase64)).toEqual(new Uint8Array([0, 1, 2, 255]));
  });

  it('loads read-only commit history for the selected branch with bounded pagination', async () => {
    const fetcher = vi.fn().mockResolvedValue(response([{
      sha: 'commit-sha',
      html_url: 'https://github.com/owner/notes/commit/commit-sha',
      commit: {
        message: 'Add a note',
        author: { name: 'Author', date: '2026-11-30T12:00:00Z' },
        committer: { name: 'Committer', date: '2026-11-30T12:01:00Z' },
      },
      author: { login: 'owner' },
    }]));
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);

    await expect(client.listRepositoryCommits('feature/notes', 2)).resolves.toEqual([{
      sha: 'commit-sha',
      htmlUrl: 'https://github.com/owner/notes/commit/commit-sha',
      message: 'Add a note',
      authorName: 'Author',
      authorLogin: 'owner',
      authoredAt: '2026-11-30T12:00:00Z',
    }]);
    expect(String(fetcher.mock.calls[0][0])).toContain('/repos/owner/notes/commits?sha=feature%2Fnotes&per_page=30&page=2');
    expect((fetcher.mock.calls[0][1] as RequestInit).method).toBeUndefined();
  });

  it('rejects invalid commit-history pagination before making a request', async () => {
    const fetcher = vi.fn();
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);
    await expect(client.listRepositoryCommits('main', 0)).rejects.toThrow('between 1 and 100');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('creates one multi-file commit and refuses to update a branch that moved during preparation', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response({ object: { sha: 'head-1' } }))
      .mockResolvedValueOnce(response({ tree: { sha: 'base-tree' } }))
      .mockResolvedValueOnce(response({ sha: 'blob-a' }))
      .mockResolvedValueOnce(response({ sha: 'blob-b' }))
      .mockResolvedValueOnce(response({ sha: 'new-tree' }))
      .mockResolvedValueOnce(response({ sha: 'new-commit', html_url: 'https://github.com/owner/notes/commit/new-commit' }))
      .mockResolvedValueOnce(response({ object: { sha: 'head-2' } }));
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);

    await expect(client.commitChanges('main', 'Save batch', [
      { path: 'Notes/a.md', action: 'write', contentBase64: 'YQ==' },
      { path: 'Docs/report.pdf', action: 'write', contentBase64: 'AAEC/w==' },
    ], 'head-1')).rejects.toBeInstanceOf(GitHubConflictError);

    expect(fetcher.mock.calls.filter(call => String(call[0]).endsWith('/git/ref/heads/main'))).toHaveLength(2);
    expect(fetcher.mock.calls.some(call => String(call[0]).endsWith('/git/refs/heads/main') && (call[1] as RequestInit)?.method === 'PATCH')).toBe(false);
  });

  it('commits deletes and blob moves in one Git tree', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response({ object: { sha: 'head' } }))
      .mockResolvedValueOnce(response({ tree: { sha: 'base-tree' } }))
      .mockResolvedValueOnce(response({ sha: 'new-tree' }))
      .mockResolvedValueOnce(response({ sha: 'new-commit' }))
      .mockResolvedValueOnce(response({ object: { sha: 'head' } }))
      .mockResolvedValueOnce(response({ object: { sha: 'new-commit' } }));
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);

    const result = await client.commitChanges('main', 'Move and remove', [
      { path: 'Archive/renamed.pdf', action: 'reuse', blobSha: 'existing-blob' },
      { path: 'Docs/old.pdf', action: 'delete' },
    ]);

    expect(result.files).toEqual([
      { path: 'Archive/renamed.pdf', sha: 'existing-blob' },
      { path: 'Docs/old.pdf', sha: null },
    ]);
    const treeCall = fetcher.mock.calls.find(call => String(call[0]).endsWith('/git/trees'));
    expect(JSON.parse((treeCall?.[1] as RequestInit).body as string)).toMatchObject({
      base_tree: 'base-tree',
      tree: [
        { path: 'Archive/renamed.pdf', sha: 'existing-blob', type: 'blob' },
        { path: 'Docs/old.pdf', sha: null, type: 'blob' },
      ],
    });
    const updateCall = fetcher.mock.calls.find(call => (call[1] as RequestInit)?.method === 'PATCH');
    expect(updateCall).toBeDefined();
    expect((updateCall?.[1] as RequestInit).headers).toMatchObject({ 'Content-Type': 'application/json' });
    expect(JSON.parse((updateCall?.[1] as RequestInit).body as string)).toEqual({ sha: 'new-commit', force: false });
  });

  it('validates the entire batch before making any network request', async () => {
    const fetcher = vi.fn();
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);
    await expect(client.commitChanges('main', 'Bad paths', [
      { path: '../escape.md', action: 'delete' },
    ])).rejects.toThrow('safe repository-relative path');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects NUL bytes in paths before making any network request', async () => {
    const fetcher = vi.fn();
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);
    await expect(client.commitChanges('main', 'Invalid path', [
      { path: `bad${String.fromCharCode(0)}name.md`, action: 'delete' },
    ])).rejects.toThrow('safe repository-relative path');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects duplicate paths before making any network request', async () => {
    const fetcher = vi.fn();
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);
    await expect(client.commitChanges('main', 'Duplicate', [
      { path: 'a.md', action: 'delete' },
      { path: 'a.md', action: 'delete' },
    ])).rejects.toThrow('duplicate path');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('surfaces GitHub status and endpoint for API failures', async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ message: 'Bad credentials' }, 401));
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);
    await expect(client.getRepository()).rejects.toMatchObject({
      name: 'GitHubApiError',
      status: 401,
      endpoint: '/repos/owner/notes',
    } satisfies Partial<GitHubApiError>);
  });
});

describe('GitHub byte helpers', () => {
  it('round-trips Unicode text through UTF-8 base64', () => {
    const source = 'Нотатка українською 🇺🇦';
    expect(new TextDecoder().decode(base64ToBytes(utf8ToBase64(source)))).toBe(source);
  });

  it('encodes binary Blobs without text conversion', async () => {
    const bytes = new Uint8Array([0, 1, 2, 255]);
    const blob = { arrayBuffer: async () => bytes.slice().buffer } as Blob;
    expect(await blobToBase64(blob)).toBe('AAEC/w==');
  });
  it('lists repository branches with bounded pagination', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response(Array.from({ length: 100 }, (_, index) => ({ name: `branch-${index}`, commit: { sha: `sha-${index}` } }))))
      .mockResolvedValueOnce(response([{ name: 'develop', commit: { sha: 'develop-sha' } }]));
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);
    const branches = await client.listRepositoryBranches();
    expect(branches).toHaveLength(101);
    expect(branches.at(-1)).toEqual({ name: 'develop', commit: { sha: 'develop-sha' } });
    expect(String(fetcher.mock.calls[0][0])).toContain('/repos/owner/notes/branches?per_page=100&page=1');
  });

  it('rejects malformed branch data', async () => {
    const client = new GitHubClient('token', 'owner', 'notes', vi.fn().mockResolvedValue(response([{ name: 'main' }])));
    await expect(client.listRepositoryBranches()).rejects.toThrow('invalid branch list');
  });

});

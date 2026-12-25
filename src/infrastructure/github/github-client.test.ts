import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GitHubClient,
  GitHubConflictError,
  GitHubApiError,
  GitHubRateLimitError,
  base64ToBytes,
  blobToBase64,
  utf8ToBase64,
  validateGitHubRepositoryName,
} from './github-client';

function createTestLockManager() {
  const tails = new Map<string, Promise<void>>();
  return {
    request: async <T>(name: string, _options: unknown, callback: () => Promise<T>): Promise<T> => {
      const previous = tails.get(name) ?? Promise.resolve();
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const tail = previous.then(() => gate);
      tails.set(name, tail);
      await previous;
      try {
        return await callback();
      } finally {
        release();
        if (tails.get(name) === tail) tails.delete(name);
      }
    },
  };
}

function response(payload: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

beforeEach(() => {
  vi.stubGlobal('navigator', { locks: createTestLockManager() });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  try {
    localStorage.removeItem('gitnotes:github-mutation-last-at');
    localStorage.removeItem('gitnotes:github-rate-limit-until');
  } catch {
    // Storage may be unavailable in the test environment.
  }
});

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
    expect(options.cache).toBe('no-store');
    expect(options.headers).toMatchObject({
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer token',
      'X-GitHub-Api-Version': '2022-11-28',
    });
  });

  it('creates only a private auto-initialized repository', async () => {
    const fetcher = vi.fn().mockResolvedValue(response({
      id: 9, name: 'moi-notatky', full_name: 'owner/moi-notatky', private: true,
      description: 'GitNotes workspace', default_branch: 'main', pushed_at: null,
      owner: { login: 'owner' },
    }, 201));
    const client = new GitHubClient('token', undefined, undefined, fetcher);
    await expect(client.createPrivateRepository(' moi-notatky ')).resolves.toMatchObject({ private: true });
    const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.github.com/user/repos');
    expect(options.method).toBe('POST');
    expect(JSON.parse(String(options.body))).toEqual({
      name: 'moi-notatky', private: true, auto_init: true, description: 'GitNotes workspace',
    });
  });

  it('validates repository names before calling GitHub', () => {
    expect(validateGitHubRepositoryName('notes_2026.test')).toBe('notes_2026.test');
    expect(() => validateGitHubRepositoryName('мої нотатки')).toThrow('латинські');
    expect(() => validateGitHubRepositoryName('notes.git')).toThrow('.git');
    expect(() => validateGitHubRepositoryName('')).toThrow('Введіть');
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

  it('falls back to complete non-recursive tree traversal when the recursive tree is truncated', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response({ object: { sha: 'head' } }))
      .mockResolvedValueOnce(response({ tree: { sha: 'root-tree' } }))
      .mockResolvedValueOnce(response({ truncated: true, tree: [] }))
      .mockResolvedValueOnce(response({ tree: [
        { path: 'README.md', type: 'blob', sha: 'readme', size: 7, mode: '100644' },
        { path: 'docs', type: 'tree', sha: 'docs-tree', mode: '040000' },
      ] }))
      .mockResolvedValueOnce(response({ tree: [
        { path: 'guide.md', type: 'blob', sha: 'guide', size: 5, mode: '100644' },
      ] }));
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);

    await expect(client.getRepositorySnapshot('main')).resolves.toEqual({
      headSha: 'head',
      files: [
        { path: 'README.md', sha: 'readme', size: 7, mode: '100644' },
        { path: 'docs/guide.md', sha: 'guide', size: 5, mode: '100644' },
      ],
    });
    expect(fetcher).toHaveBeenCalledTimes(5);
    expect(String(fetcher.mock.calls[2][0])).toContain('recursive=1');
    expect(String(fetcher.mock.calls[3][0]).endsWith('/git/trees/root-tree')).toBe(true);
    expect(String(fetcher.mock.calls[4][0]).endsWith('/git/trees/docs-tree')).toBe(true);
  });

  it('rejects a truncated directory tree instead of returning an incomplete manifest', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response({ object: { sha: 'head' } }))
      .mockResolvedValueOnce(response({ tree: { sha: 'root-tree' } }))
      .mockResolvedValueOnce(response({ truncated: true, tree: [] }))
      .mockResolvedValueOnce(response({ truncated: true, tree: [] }));
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);
    await expect(client.getRepositorySnapshot('main')).rejects.toThrow('truncated directory tree');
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

  it('dedupes blob fetches across client instances by repository and SHA', async () => {
    const fetcher = vi.fn().mockImplementation(async () => response({
      encoding: 'base64',
      content: 'aGVsbG8=',
      size: 5,
    }));
    // Warmup and file materialization construct separate clients.
    const warmupClient = new GitHubClient('token', 'owner', 'notes', fetcher);
    const openClient = new GitHubClient('token', 'owner', 'notes', fetcher);
    const [a, b] = await Promise.all([
      warmupClient.getBlobBase64('shared-blob-sha'),
      openClient.getBlobBase64('shared-blob-sha'),
    ]);
    expect(a).toEqual(b);
    // Completed small blobs stay cached for a later open.
    await openClient.getBlobBase64('shared-blob-sha');
    expect(fetcher).toHaveBeenCalledTimes(1);
    // Manual force refresh bypasses the cache.
    await openClient.getBlobBase64('shared-blob-sha', { force: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('does not cache failed blob fetches for foreground retries', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response({ message: 'boom' }, 500))
      .mockResolvedValueOnce(response({ encoding: 'base64', content: 'aGVsbG8=', size: 5 }));
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);
    await expect(client.getBlobBase64('flaky-blob-sha')).rejects.toThrow('boom');
    await expect(client.getBlobBase64('flaky-blob-sha')).resolves.toEqual({ contentBase64: 'aGVsbG8=', size: 5 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('does not let background warmup immediately retry a blob that just failed in the foreground', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response({ message: 'boom' }, 500))
      .mockResolvedValueOnce(response({ encoding: 'base64', content: 'aGVsbG8=', size: 5 }));
    const foregroundClient = new GitHubClient('token', 'owner', 'notes', fetcher);
    const warmupClient = new GitHubClient('token', 'owner', 'notes', fetcher);

    await expect(foregroundClient.getBlobBase64('foreground-failed-blob-sha')).rejects.toThrow('boom');
    await expect(warmupClient.getBlobBase64('foreground-failed-blob-sha', { background: true })).rejects.toThrow('boom');
    expect(fetcher).toHaveBeenCalledTimes(1);

    // The user-facing retry is not blocked by the background suppression.
    await expect(foregroundClient.getBlobBase64('foreground-failed-blob-sha')).resolves.toEqual({ contentBase64: 'aGVsbG8=', size: 5 });
    expect(fetcher).toHaveBeenCalledTimes(2);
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
    expect((fetcher.mock.calls[0][1] as RequestInit).cache).toBe('no-store');
  });

  it('loads commit details and per-file patches', async () => {
    const fetcher = vi.fn().mockResolvedValue(response({
      sha: 'abcdef1234567890',
      commit: { message: 'Update README', author: { name: 'Author', date: '2026-12-13T10:00:00Z' } },
      stats: { total: 3, additions: 2, deletions: 1 },
      files: [
        { filename: 'README.md', status: 'modified', additions: 2, deletions: 1, changes: 3, patch: '@@ -1 +1,2 @@\n-old\n+new\n+line' },
        { filename: 'image.png', status: 'added', additions: 0, deletions: 0, changes: 0 },
      ],
    }));
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);
    await expect(client.getRepositoryCommit('abcdef1234567890')).resolves.toMatchObject({
      sha: 'abcdef1234567890',
      message: 'Update README',
      stats: { total: 3, additions: 2, deletions: 1 },
      files: [
        { filename: 'README.md', status: 'modified', additions: 2, deletions: 1, patch: '@@ -1 +1,2 @@\n-old\n+new\n+line' },
        { filename: 'image.png', status: 'added', patch: null },
      ],
    });
    expect(String(fetcher.mock.calls[0][0])).toBe('https://api.github.com/repos/owner/notes/commits/abcdef1234567890');
    expect((fetcher.mock.calls[0][1] as RequestInit).method).toBeUndefined();
  });

  it('rejects an invalid commit SHA before making a request', async () => {
    const fetcher = vi.fn();
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);
    await expect(client.getRepositoryCommit('../bad')).rejects.toThrow('valid commit SHA');
    expect(fetcher).not.toHaveBeenCalled();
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

  it('spaces GitHub mutation requests by at least one second', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T00:00:00Z'));
    const mutationTimes: number[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      if (method !== 'GET') mutationTimes.push(Date.now());
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/git/ref/heads/main')) return response({ object: { sha: 'head-1' } });
      if (path.endsWith('/git/commits/head-1')) return response({ tree: { sha: 'base-tree' } });
      if (path.endsWith('/git/blobs')) return response({ sha: 'blob-1' });
      if (path.endsWith('/git/trees')) return response({ sha: 'tree-1' });
      if (path.endsWith('/git/commits')) return response({ sha: 'commit-1' });
      if (path.endsWith('/git/refs/heads/main')) return response({});
      throw new Error(`Unexpected request: ${method} ${path}`);
    });
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);
    const commit = client.commitChanges('main', 'Rate limited batch', [
      { path: 'one.md', action: 'write', contentBase64: 'MQ==' },
    ], 'head-1');

    await vi.runAllTimersAsync();
    await expect(commit).resolves.toMatchObject({ sha: 'commit-1' });
    expect(mutationTimes).toHaveLength(4);
    expect(mutationTimes.slice(1).every((time, index) => time - mutationTimes[index] >= 1000)).toBe(true);
  });

  it('blocks further mutations until the GitHub rate-limit cooldown expires', async () => {
    const limitedFetcher = vi.fn()
      .mockResolvedValueOnce(response({ object: { sha: 'head-1' } }))
      .mockResolvedValueOnce(response({ tree: { sha: 'base-tree' } }))
      .mockResolvedValueOnce(response({ message: 'You have exceeded a secondary rate limit.' }, 429, { 'retry-after': '5' }));
    const limited = new GitHubClient('token', 'owner', 'notes', limitedFetcher);
    await expect(limited.commitChanges('main', 'Limited batch', [
      { path: 'one.md', action: 'write', contentBase64: 'MQ==' },
    ], 'head-1')).rejects.toBeInstanceOf(GitHubRateLimitError);

    const blockedFetcher = vi.fn();
    const blocked = new GitHubClient('token', 'owner', 'notes', blockedFetcher);
    await expect(blocked.commitChanges('main', 'Retry too early', [
      { path: 'two.md', action: 'write', contentBase64: 'Mg==' },
    ], 'head-1')).rejects.toBeInstanceOf(GitHubRateLimitError);
    expect(blockedFetcher).not.toHaveBeenCalled();
  });

  it('reports primary and secondary GitHub rate limits with a retry delay', async () => {
    const primary = new GitHubClient('token', 'owner', 'notes', vi.fn().mockResolvedValue(
      response({ message: 'API rate limit exceeded' }, 403, {
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': String(Math.ceil((Date.now() + 5000) / 1000)),
      }),
    ));
    await expect(primary.getRepository()).rejects.toMatchObject({
      name: 'GitHubRateLimitError',
      status: 403,
      retryAfterMs: expect.any(Number),
    } satisfies Partial<GitHubRateLimitError>);
    localStorage.removeItem('gitnotes:github-rate-limit-until');

    const secondary = new GitHubClient('token', 'owner', 'notes', vi.fn().mockResolvedValue(
      response({ message: 'You have exceeded a secondary rate limit.' }, 429, { 'retry-after': '3' }),
    ));
    await expect(secondary.getRepository()).rejects.toMatchObject({
      name: 'GitHubRateLimitError',
      status: 429,
      retryAfterMs: 3000,
    });
  });

  it('serializes commits for the same repository branch and rejects the queued stale commit', async () => {
    let head = 'head-1';
    let blobCount = 0;
    let treeCount = 0;
    let commitCount = 0;
    const calls: Array<{ path: string; method: string }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const method = init.method ?? 'GET';
      calls.push({ path: url.pathname, method });
      if (url.pathname.endsWith('/git/ref/heads/main')) return response({ object: { sha: head } });
      if (url.pathname.endsWith('/git/commits/head-1') && method === 'GET') return response({ tree: { sha: 'base-tree' } });
      if (url.pathname.endsWith('/git/blobs') && method === 'POST') return response({ sha: `blob-${++blobCount}` });
      if (url.pathname.endsWith('/git/trees') && method === 'POST') return response({ sha: `tree-${++treeCount}` });
      if (url.pathname.endsWith('/git/commits') && method === 'POST') return response({ sha: `commit-${++commitCount}` });
      if (url.pathname.endsWith('/git/refs/heads/main') && method === 'PATCH') {
        head = (JSON.parse(String(init.body)) as { sha: string }).sha;
        return response({});
      }
      throw new Error(`Unexpected GitHub request: ${method} ${url.pathname}`);
    });
    const first = new GitHubClient('token', 'owner', 'notes', fetcher);
    const second = new GitHubClient('token', 'owner', 'notes', fetcher);
    const changes = [{ path: 'one.md', action: 'write' as const, contentBase64: 'MQ==' }];

    const results = await Promise.allSettled([
      first.commitChanges('main', 'First', changes, 'head-1'),
      second.commitChanges('main', 'Second', [{ path: 'two.md', action: 'write', contentBase64: 'Mg==' }], 'head-1'),
    ]);

    expect(results[0].status).toBe('fulfilled');
    expect(results[1].status).toBe('rejected');
    if (results[1].status === 'rejected') expect(results[1].reason).toBeInstanceOf(GitHubConflictError);
    expect(calls.filter(call => call.method === 'PATCH' && call.path.endsWith('/git/refs/heads/main'))).toHaveLength(1);
    expect(calls.filter(call => call.method === 'POST' && call.path.endsWith('/git/commits'))).toHaveLength(1);
  });

  it('uses separate repository-branch locks and one origin-wide mutation pacing lock', async () => {
    vi.useFakeTimers();
    const lockNames: string[] = [];
    const lockManager = createTestLockManager();
    vi.stubGlobal('navigator', {
      locks: {
        request: async <T>(name: string, options: unknown, callback: () => Promise<T>) => {
          lockNames.push(name);
          return lockManager.request(name, options, callback);
        },
      },
    });
    const fetcher = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const method = init.method ?? 'GET';
      if (url.pathname.endsWith('/git/ref/heads/main')) return response({ object: { sha: 'head-main' } });
      if (url.pathname.endsWith('/git/ref/heads/feature')) return response({ object: { sha: 'head-feature' } });
      if (url.pathname.endsWith('/git/commits/head-main')) return response({ tree: { sha: 'base-main' } });
      if (url.pathname.endsWith('/git/commits/head-feature')) return response({ tree: { sha: 'base-feature' } });
      if (url.pathname.endsWith('/git/blobs') && method === 'POST') return response({ sha: 'blob' });
      if (url.pathname.endsWith('/git/trees') && method === 'POST') return response({ sha: 'tree' });
      if (url.pathname.endsWith('/git/commits') && method === 'POST') return response({ sha: 'commit' });
      if (url.pathname.endsWith('/git/refs/heads/main') && method === 'PATCH') return response({});
      if (url.pathname.endsWith('/git/refs/heads/feature') && method === 'PATCH') return response({});
      throw new Error(`Unexpected GitHub request: ${method} ${url.pathname}`);
    });
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);
    const mainCommit = client.commitChanges('main', 'Main update', [
      { path: 'main.md', action: 'write', contentBase64: 'TQ==' },
    ], 'head-main');
    const featureCommit = client.commitChanges('feature', 'Feature update', [
      { path: 'feature.md', action: 'write', contentBase64: 'Rg==' },
    ], 'head-feature');

    await vi.runAllTimersAsync();
    await Promise.all([mainCommit, featureCommit]);

    expect(lockNames).toContain('gitnotes:github-commit:/repos/owner/notes:main');
    expect(lockNames).toContain('gitnotes:github-commit:/repos/owner/notes:feature');
    expect(lockNames.filter(name => name === 'gitnotes:github-rate-limit-pacing')).toHaveLength(8);
  });

  it('converts a non-fast-forward branch update into a conflict instead of overwriting remote changes', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response({ object: { sha: 'head-1' } }))
      .mockResolvedValueOnce(response({ tree: { sha: 'base-tree' } }))
      .mockResolvedValueOnce(response({ sha: 'new-blob' }))
      .mockResolvedValueOnce(response({ sha: 'new-tree' }))
      .mockResolvedValueOnce(response({ sha: 'new-commit' }))
      .mockResolvedValueOnce(response({ object: { sha: 'head-1' } }))
      .mockResolvedValueOnce(response({ message: 'Update is not a fast forward' }, 422))
      .mockResolvedValueOnce(response({ object: { sha: 'remote-new-head' } }));
    const client = new GitHubClient('token', 'owner', 'notes', fetcher);

    await expect(client.commitChanges('main', 'Save batch', [
      { path: 'Notes/a.md', action: 'write', contentBase64: 'YQ==' },
    ], 'head-1')).rejects.toMatchObject({
      name: 'GitHubConflictError',
      branch: 'main',
      expectedSha: 'head-1',
      actualSha: 'remote-new-head',
    });
    expect(fetcher.mock.calls.some(call => (call[1] as RequestInit)?.method === 'PATCH')).toBe(true);
    expect(fetcher.mock.calls.filter(call => String(call[0]).endsWith('/git/refs/heads/main'))).toHaveLength(1);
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

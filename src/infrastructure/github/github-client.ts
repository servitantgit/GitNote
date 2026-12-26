import { withCrossTabLock } from './github-mutation-lock';
import { database } from '../storage/database';
import { notifyGitHubTokenInvalid } from './github-session';

export interface GitHubUser {
  login: string;
  name: string | null;
  avatar_url: string;
}

export interface GitHubBranch {
  name: string;
  commit: { sha: string };
}

export interface GitHubRepository {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  description: string | null;
  default_branch: string;
  pushed_at: string | null;
  archived?: boolean;
  permissions?: {
    admin?: boolean;
    maintain?: boolean;
    push?: boolean;
    triage?: boolean;
    pull?: boolean;
  };
  owner: { login: string };
}

export interface GitHubTreeEntry {
  path: string;
  mode: string;
  type: 'blob' | 'tree' | 'commit';
  sha: string;
  size?: number;
}

export interface GitHubFile {
  path: string;
  sha: string;
  size: number;
  mode: string;
}

export type GitHubTreeChange =
  | { path: string; action: 'write'; contentBase64: string; mode?: '100644' | '100755' }
  | { path: string; action: 'reuse'; blobSha: string; mode?: '100644' | '100755' }
  | { path: string; action: 'delete' };

export interface GitHubCommitSummary {
  sha: string;
  htmlUrl: string;
  message: string;
  authorName: string;
  authorLogin: string | null;
  authoredAt: string | null;
}

export interface GitHubCommitDetail {
  sha: string;
  message: string;
  authorName: string;
  authoredAt: string | null;
  stats: { total: number; additions: number; deletions: number };
  files: Array<{ filename: string; previousFilename: string | null; status: string; additions: number; deletions: number; changes: number; patch: string | null }>;
}

export interface GitHubCommitResult {
  sha: string;
  url: string;
  files: Array<{ path: string; sha: string | null }>;
}

export class GitHubApiError extends Error {
  constructor(message: string, readonly status: number, readonly endpoint: string) {
    super(message);
    this.name = 'GitHubApiError';
  }
}

export class GitHubRateLimitError extends GitHubApiError {
  constructor(message: string, status: number, endpoint: string, readonly retryAfterMs: number) {
    super(message, status, endpoint);
    this.name = 'GitHubRateLimitError';
  }
}

const GITHUB_MUTATION_LOCK = 'gitnotes:github-commit';
const GITHUB_RATE_LIMIT_LOCK = 'gitnotes:github-rate-limit-pacing';
const MUTATION_LAST_AT_KEY = 'gitnotes:github-mutation-last-at';
const RATE_LIMIT_UNTIL_KEY = 'gitnotes:github-rate-limit-until';
const MIN_MUTATION_INTERVAL_MS = 1000;

function readSharedTimestamp(key: string): number {
  try {
    const value = Number(globalThis.localStorage?.getItem(key));
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

function writeSharedTimestamp(key: string, value: number): void {
  try {
    globalThis.localStorage?.setItem(key, String(value));
  } catch {
    // The Web Lock or IndexedDB lease still serializes cross-tab mutations.
  }
}

async function waitForMutationSlot(): Promise<void> {
  const lastMutationAt = readSharedTimestamp(MUTATION_LAST_AT_KEY);
  const waitMs = Math.max(0, MIN_MUTATION_INTERVAL_MS - (Date.now() - lastMutationAt));
  if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs));
  writeSharedTimestamp(MUTATION_LAST_AT_KEY, Date.now());
}

function recordRateLimitCooldown(retryAfterMs: number): void {
  const until = Math.max(readSharedTimestamp(RATE_LIMIT_UNTIL_KEY), Date.now() + retryAfterMs);
  writeSharedTimestamp(RATE_LIMIT_UNTIL_KEY, until);
}

function activeRateLimitCooldown(): number {
  return Math.max(0, readSharedTimestamp(RATE_LIMIT_UNTIL_KEY) - Date.now());
}

function rateLimitDelay(response: Response, message: string): number | null {
  const limited = response.status === 429 || (response.status === 403 && (
    response.headers.get('x-ratelimit-remaining') === '0'
    || /rate limit|abuse detection/i.test(message)
  ));
  if (!limited) return null;

  const retryAfter = response.headers.get('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.max(1000, seconds * 1000);
    const dateDelay = Date.parse(retryAfter) - Date.now();
    if (Number.isFinite(dateDelay) && dateDelay > 0) return dateDelay;
  }

  const reset = Number(response.headers.get('x-ratelimit-reset'));
  if (Number.isFinite(reset) && reset > 0) return Math.max(1000, reset * 1000 - Date.now());
  return 60_000;
}

export class GitHubConflictError extends Error {
  constructor(readonly branch: string, readonly expectedSha: string, readonly actualSha: string) {
    super(`Branch "${branch}" changed on GitHub. Review the remote changes before committing again.`);
    this.name = 'GitHubConflictError';
  }
}

const API_BASE = 'https://api.github.com';
const API_VERSION = '2022-11-28';

// Blob content is immutable for a given SHA. Search warmup and file
// materialization create separate GitHubClient instances, so the in-flight /
// recently-completed cache must be shared across instances or both download
// the same blob. Keyed by token+repository+SHA so a different account never
// receives another account's cached private content. Bounded and size-capped:
// only blobs up to the remote-search limit stay cached after completion;
// larger blobs are deduped only while in flight. Failures are evicted for
// foreground retries, but a background warmup must not immediately repeat a
// blob fetch that just failed for a user-facing operation: the delayed
// warmup timer can otherwise race a foreground link scan and download the
// same failing blob twice. Explicit/foreground calls still retry at once.
type BlobResult = { contentBase64: string; size: number };
const blobRequests = new Map<string, Promise<BlobResult>>();
const recentBlobFailures = new Map<string, { error: unknown; failedAt: number }>();
const MAX_CACHED_BLOBS = 32;
const MAX_CACHED_BLOB_BYTES = 2 * 1024 * 1024;
const BACKGROUND_BLOB_FAILURE_SUPPRESSION_MS = 30_000;

export class GitHubClient {
  private readonly fetcher: typeof fetch;

  constructor(
    private readonly token: string,
    private readonly owner?: string,
    private readonly repository?: string,
    fetcher: typeof fetch = fetch,
  ) {
    this.fetcher = fetcher.bind(globalThis);
    if (!token.trim()) throw new Error('A GitHub access token is required.');
    if (owner !== undefined && !owner.trim()) throw new Error('A repository owner cannot be empty.');
    if (repository !== undefined && !repository.trim()) throw new Error('A repository name cannot be empty.');
  }

  private repositoryPath(): string {
    if (!this.owner || !this.repository) throw new Error('A repository must be selected for this operation.');
    return `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repository)}`;
  }

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    database.assertSessionOpen();
    const method = (init.method ?? 'GET').toUpperCase();
    const isMutation = method === 'POST' || method === 'PATCH' || method === 'PUT' || method === 'DELETE';
    const executeRequest = async (): Promise<Response> => {
      const cooldownMs = activeRateLimitCooldown();
      if (cooldownMs > 0) {
        throw new GitHubRateLimitError('GitHub rate limit is still active.', 429, path, cooldownMs);
      }
      if (isMutation) await waitForMutationSlot();

      const response = await this.fetcher(`${API_BASE}${path}`, {
        ...init,
        // GitHub may cache authenticated GET responses briefly. Branch refs and
        // commit history must always reflect the latest successful commit.
        cache: 'no-store',
        headers: {
          Accept: 'application/vnd.github+json',
          ...(typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
          Authorization: `Bearer ${this.token}`,
          'X-GitHub-Api-Version': API_VERSION,
          ...(init.headers ?? {}),
        },
      });
      if (!response.ok) {
        let message = `GitHub API request failed (HTTP ${response.status}).`;
        try {
          const payload = await response.json() as {
            message?: string;
            errors?: Array<{ message?: string; code?: string; field?: string }>;
          };
          if (typeof payload.message === 'string' && payload.message) message = payload.message;
          const details = (payload.errors ?? [])
            .map(error => error.message || error.code)
            .filter((value): value is string => Boolean(value));
          if (details.length) message = `${message}: ${details.join('; ')}`;
        } catch {
          // Keep the status-based message for non-JSON responses.
        }
        const retryAfterMs = rateLimitDelay(response, message);
        if (retryAfterMs !== null) {
          recordRateLimitCooldown(retryAfterMs);
          throw new GitHubRateLimitError(message, response.status, path, retryAfterMs);
        }
        if (response.status === 401) notifyGitHubTokenInvalid(this.token);
        throw new GitHubApiError(message, response.status, path);
      }
      return response;
    };

    return isMutation
      ? withCrossTabLock(GITHUB_RATE_LIMIT_LOCK, executeRequest)
      : executeRequest();
  }

  async getAuthenticatedUser(): Promise<GitHubUser> {
    return await (await this.request('/user')).json() as GitHubUser;
  }

  async listUserRepositories(maxPages = 3): Promise<GitHubRepository[]> {
    if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 10) {
      throw new Error('maxPages must be an integer between 1 and 10.');
    }
    const repositories: GitHubRepository[] = [];
    for (let page = 1; page <= maxPages; page += 1) {
      const query = new URLSearchParams({
        per_page: '100',
        page: String(page),
        sort: 'updated',
        affiliation: 'owner,collaborator,organization_member',
      });
      const batch = await (await this.request(`/user/repos?${query}`)).json() as GitHubRepository[];
      if (!Array.isArray(batch)) throw new Error('GitHub returned an invalid repository list.');
      repositories.push(...batch);
      if (batch.length < 100) break;
    }
    return repositories;
  }

  async createPrivateRepository(name: string): Promise<GitHubRepository> {
    const normalized = validateGitHubRepositoryName(name);
    const repository = await (await this.request('/user/repos', {
      method: 'POST',
      body: JSON.stringify({
        name: normalized,
        private: true,
        auto_init: true,
        description: 'GitNotes workspace',
      }),
    })).json() as GitHubRepository;
    if (!repository || typeof repository.name !== 'string' || typeof repository.full_name !== 'string'
      || typeof repository.default_branch !== 'string' || typeof repository.owner?.login !== 'string') {
      throw new Error('GitHub створив репозиторій, але повернув неповні дані. Оновіть список репозиторіїв.');
    }
    if (!repository.private) {
      throw new Error('GitHub повернув публічний репозиторій замість приватного. GitNotes не відкриватиме його автоматично.');
    }
    return repository;
  }

  async listRepositoryBranches(maxPages = 3): Promise<GitHubBranch[]> {
    if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 10) throw new Error('maxPages must be an integer between 1 and 10.');
    const branches: GitHubBranch[] = [];
    for (let page = 1; page <= maxPages; page += 1) {
      const query = new URLSearchParams({ per_page: '100', page: String(page) });
      const batch = await (await this.request(`${this.repositoryPath()}/branches?${query}`)).json() as GitHubBranch[];
      if (!Array.isArray(batch) || batch.some(branch => typeof branch.name !== 'string' || typeof branch.commit?.sha !== 'string')) throw new Error('GitHub returned an invalid branch list.');
      branches.push(...batch);
      if (batch.length < 100) break;
    }
    return branches;
  }

  async getRepository(): Promise<GitHubRepository> {
    return await (await this.request(this.repositoryPath())).json() as GitHubRepository;
  }

  async getBranchHead(branch: string): Promise<string> {
    const ref = `/git/ref/heads/${encodeBranch(branch)}`;
    const payload = await (await this.request(`${this.repositoryPath()}${ref}`)).json() as { object?: { sha?: string } };
    if (!payload.object?.sha) throw new Error('GitHub returned a branch reference without a commit SHA.');
    return payload.object.sha;
  }

  async getRepositorySnapshot(branch: string): Promise<{ headSha: string; files: GitHubFile[] }> {
    const headSha = await this.getBranchHead(branch);
    const commit = await (await this.request(`${this.repositoryPath()}/git/commits/${encodeURIComponent(headSha)}`))
      .json() as { tree?: { sha?: string } };
    if (!commit.tree?.sha) throw new Error('GitHub returned a commit without a tree SHA.');
    const query = new URLSearchParams({ recursive: '1', cache: crypto.randomUUID() });
    const recursiveTree = await (await this.request(
      `${this.repositoryPath()}/git/trees/${encodeURIComponent(commit.tree.sha)}?${query}`,
    )).json() as { truncated?: boolean; tree?: GitHubTreeEntry[] };

    let entries: GitHubTreeEntry[];
    if (recursiveTree.truncated) {
      entries = await this.loadTreeWithoutRecursion(commit.tree.sha);
    } else {
      if (!Array.isArray(recursiveTree.tree)) throw new Error('GitHub returned an invalid repository tree.');
      entries = recursiveTree.tree;
    }

    const unsupportedEntry = entries.find(entry => entry.type === 'commit' || entry.mode === '120000');
    if (unsupportedEntry) throw new Error(`Repository entry "${unsupportedEntry.path}" is a submodule or symbolic link and cannot be imported as a regular file.`);
    return {
      headSha,
      files: entries
        .filter((entry): entry is GitHubTreeEntry & { type: 'blob' } => entry.type === 'blob')
        .map(entry => ({ path: entry.path, sha: entry.sha, size: entry.size ?? 0, mode: entry.mode })),
    };
  }

  private async loadTreeWithoutRecursion(rootTreeSha: string): Promise<GitHubTreeEntry[]> {
    const entries: GitHubTreeEntry[] = [];
    const pending: Array<{ sha: string; prefix: string }> = [{ sha: rootTreeSha, prefix: '' }];

    while (pending.length) {
      const current = pending.pop()!;
      const response = await (await this.request(
        `${this.repositoryPath()}/git/trees/${encodeURIComponent(current.sha)}`,
      )).json() as { truncated?: boolean; tree?: GitHubTreeEntry[] };
      if (response.truncated) {
        throw new Error(`GitHub returned a truncated directory tree at "${current.prefix || '/'}". The repository tree cannot be loaded completely.`);
      }
      if (!Array.isArray(response.tree)) {
        throw new Error(`GitHub returned an invalid directory tree at "${current.prefix || '/'}".`);
      }

      for (const entry of response.tree) {
        const path = current.prefix ? `${current.prefix}/${entry.path}` : entry.path;
        const normalized = { ...entry, path };
        entries.push(normalized);
        if (entry.type === 'tree') pending.push({ sha: entry.sha, prefix: path });
      }
    }

    return entries;
  }

  async getTree(branch: string): Promise<GitHubFile[]> {
    return (await this.getRepositorySnapshot(branch)).files;
  }

  async getBlobBase64(
    sha: string,
    options: { force?: boolean; background?: boolean } = {},
  ): Promise<BlobResult> {
    const repositoryPath = this.repositoryPath();
    const key = [this.token, repositoryPath, sha].join('\u0000');
    if (!options.force) {
      const existing = blobRequests.get(key);
      if (existing) {
        // Refresh LRU position.
        blobRequests.delete(key);
        blobRequests.set(key, existing);
        return existing;
      }
      if (options.background) {
        const recentFailure = recentBlobFailures.get(key);
        if (recentFailure && Date.now() - recentFailure.failedAt < BACKGROUND_BLOB_FAILURE_SUPPRESSION_MS) {
          throw recentFailure.error;
        }
        if (recentFailure) recentBlobFailures.delete(key);
      }
    }
    const request = (async (): Promise<BlobResult> => {
      const blob = await (await this.request(
        `${repositoryPath}/git/blobs/${encodeURIComponent(sha)}`,
      )).json() as { content?: string; encoding?: string; size?: number };
      if (blob.encoding !== 'base64' || typeof blob.content !== 'string') {
        throw new Error('GitHub returned a blob that is not base64 encoded.');
      }
      return { contentBase64: blob.content.replace(/\s/g, ''), size: blob.size ?? 0 };
    })();
    blobRequests.set(key, request);
    while (blobRequests.size > MAX_CACHED_BLOBS) {
      const oldest = blobRequests.keys().next().value;
      if (oldest === undefined || oldest === key) break;
      blobRequests.delete(oldest);
    }
    request.then(result => {
      recentBlobFailures.delete(key);
      if (result.size > MAX_CACHED_BLOB_BYTES && blobRequests.get(key) === request) {
        blobRequests.delete(key);
      }
    }, error => {
      if (blobRequests.get(key) === request) blobRequests.delete(key);
      recentBlobFailures.delete(key);
      recentBlobFailures.set(key, { error, failedAt: Date.now() });
      while (recentBlobFailures.size > MAX_CACHED_BLOBS) {
        const oldest = recentBlobFailures.keys().next().value;
        if (oldest === undefined || oldest === key) break;
        recentBlobFailures.delete(oldest);
      }
    });
    return request;
  }

  async listRepositoryCommits(branch: string, page = 1): Promise<GitHubCommitSummary[]> {
    if (!branch.trim()) throw new Error('A branch is required to load commit history.');
    if (!Number.isInteger(page) || page < 1 || page > 100) throw new Error('Commit history page must be an integer between 1 and 100.');
    const query = new URLSearchParams({ sha: branch, per_page: '30', page: String(page) });
    const payload = await (await this.request(`${this.repositoryPath()}/commits?${query}`)).json() as Array<{
      sha?: string;
      html_url?: string;
      commit?: {
        message?: string;
        author?: { name?: string | null; date?: string | null } | null;
        committer?: { name?: string | null; date?: string | null } | null;
      };
      author?: { login?: string | null } | null;
    }>;
    if (!Array.isArray(payload)) throw new Error('GitHub returned an invalid commit history.');
    return payload.map(item => {
      if (typeof item.sha !== 'string' || !item.sha || typeof item.commit?.message !== 'string') {
        throw new Error('GitHub returned an incomplete commit history entry.');
      }
      return {
        sha: item.sha,
        htmlUrl: typeof item.html_url === 'string' ? item.html_url : '',
        message: item.commit.message,
        authorName: item.commit.author?.name || item.commit.committer?.name || item.author?.login || 'GitHub',
        authorLogin: item.author?.login ?? null,
        authoredAt: item.commit.author?.date ?? item.commit.committer?.date ?? null,
      };
    });
  }

  async getRepositoryCommit(sha: string): Promise<GitHubCommitDetail> {
    if (!/^[0-9a-f]{7,64}$/i.test(sha)) throw new Error('A valid commit SHA is required.');
    const payload = await (await this.request(`${this.repositoryPath()}/commits/${encodeURIComponent(sha)}`)).json() as {
      sha?: string;
      commit?: { message?: string; author?: { name?: string | null; date?: string | null } | null };
      stats?: { total?: number; additions?: number; deletions?: number };
      files?: Array<{ filename?: string; previous_filename?: string; status?: string; additions?: number; deletions?: number; changes?: number; patch?: string }>;
    };
    if (typeof payload.sha !== 'string' || !Array.isArray(payload.files)) throw new Error('GitHub returned an invalid commit detail.');
    return {
      sha: payload.sha,
      message: payload.commit?.message ?? '',
      authorName: payload.commit?.author?.name ?? 'GitHub',
      authoredAt: payload.commit?.author?.date ?? null,
      stats: { total: payload.stats?.total ?? 0, additions: payload.stats?.additions ?? 0, deletions: payload.stats?.deletions ?? 0 },
      files: payload.files.map(file => {
        if (typeof file.filename !== 'string' || !file.filename) throw new Error('GitHub returned a commit file without a path.');
        return {
          filename: file.filename,
          previousFilename: file.previous_filename ?? null,
          status: file.status ?? 'modified',
          additions: file.additions ?? 0,
          deletions: file.deletions ?? 0,
          changes: file.changes ?? 0,
          patch: typeof file.patch === 'string' ? file.patch : null,
        };
      }),
    };
  }

  private async createBlob(contentBase64: string): Promise<string> {
    const result = await (await this.request(`${this.repositoryPath()}/git/blobs`, {
      method: 'POST',
      body: JSON.stringify({ content: contentBase64, encoding: 'base64' }),
    })).json() as { sha?: string };
    if (!result.sha) throw new Error('GitHub did not return the new blob SHA.');
    return result.sha;
  }

  private async createTree(baseTreeSha: string, changes: Array<{ path: string; mode: '100644' | '100755'; sha: string | null }>): Promise<string> {
    const result = await (await this.request(`${this.repositoryPath()}/git/trees`, {
      method: 'POST',
      body: JSON.stringify({
        base_tree: baseTreeSha,
        tree: changes.map(change => ({ ...change, type: 'blob' })),
      }),
    })).json() as { sha?: string };
    if (!result.sha) throw new Error('GitHub did not return the new tree SHA.');
    return result.sha;
  }

  private async createCommit(message: string, treeSha: string, parentSha: string): Promise<{ sha: string; url: string }> {
    const result = await (await this.request(`${this.repositoryPath()}/git/commits`, {
      method: 'POST',
      body: JSON.stringify({ message, tree: treeSha, parents: [parentSha] }),
    })).json() as { sha?: string; html_url?: string };
    if (!result.sha) throw new Error('GitHub did not return the new commit SHA.');
    return { sha: result.sha, url: result.html_url ?? '' };
  }

  private async updateBranch(branch: string, sha: string): Promise<void> {
    await this.request(`${this.repositoryPath()}/git/refs/heads/${encodeBranch(branch)}`, {
      method: 'PATCH',
      body: JSON.stringify({ sha, force: false }),
    });
  }

  /** Serializes one complete commit pipeline per repository branch. */
  async commitChanges(
    branch: string,
    message: string,
    changes: GitHubTreeChange[],
    expectedHead?: string,
  ): Promise<GitHubCommitResult> {
    validateCommitBatch(branch, message, changes);
    const lockName = `${GITHUB_MUTATION_LOCK}:${this.repositoryPath().toLowerCase()}:${encodeURIComponent(branch)}`;
    return withCrossTabLock(lockName, () => this.commitChangesUnlocked(branch, message, changes, expectedHead));
  }

  private async commitChangesUnlocked(
    branch: string,
    message: string,
    changes: GitHubTreeChange[],
    expectedHead?: string,
  ): Promise<GitHubCommitResult> {
    const parentSha = await this.getBranchHead(branch);
    if (expectedHead && parentSha !== expectedHead) throw new GitHubConflictError(branch, expectedHead, parentSha);

    const parentCommit = await (await this.request(
      `${this.repositoryPath()}/git/commits/${encodeURIComponent(parentSha)}`,
    )).json() as { tree?: { sha?: string } };
    if (!parentCommit.tree?.sha) throw new Error('GitHub returned a commit without a tree SHA.');

    const entries: Array<{ path: string; mode: '100644' | '100755'; sha: string | null }> = [];
    for (const change of changes) {
      if (change.action === 'write') {
        entries.push({ path: change.path, mode: change.mode ?? '100644', sha: await this.createBlob(change.contentBase64) });
      } else if (change.action === 'reuse') {
        entries.push({ path: change.path, mode: change.mode ?? '100644', sha: change.blobSha });
      } else {
        entries.push({ path: change.path, mode: '100644', sha: null });
      }
    }

    const treeSha = await this.createTree(parentCommit.tree.sha, entries);
    const commit = await this.createCommit(message, treeSha, parentSha);
    const latestHead = await this.getBranchHead(branch);
    if (latestHead !== parentSha) throw new GitHubConflictError(branch, parentSha, latestHead);
    try {
      await this.updateBranch(branch, commit.sha);
    } catch (error) {
      if (error instanceof GitHubApiError && (error.status === 409 || error.status === 422)) {
        try {
          const actualHead = await this.getBranchHead(branch);
          if (actualHead !== parentSha) throw new GitHubConflictError(branch, parentSha, actualHead);
        } catch (headError) {
          if (headError instanceof GitHubConflictError) throw headError;
        }
      }
      throw error;
    }
    return { ...commit, files: entries.map(entry => ({ path: entry.path, sha: entry.sha })) };
  }
}

function encodeBranch(branch: string): string {
  return branch.split('/').map(segment => encodeURIComponent(segment)).join('/');
}

function validateCommitBatch(branch: string, message: string, changes: GitHubTreeChange[]): void {
  if (!branch.trim() || branch.startsWith('/') || branch.endsWith('/') || branch.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('A valid branch name is required.');
  }
  if (!message.trim()) throw new Error('A commit message is required.');
  if (!Array.isArray(changes) || changes.length === 0) throw new Error('At least one file change is required.');
  const paths = new Set<string>();
  for (const change of changes) {
    if (!change || typeof change.path !== 'string' || !change.path.trim()
      || change.path.startsWith('/') || change.path.endsWith('/')
      || change.path.includes('\\') || change.path.includes(String.fromCharCode(0))
      || change.path.split('/').some(part => !part || part === '.' || part === '..')) {
      throw new Error('Every changed file must have a safe repository-relative path.');
    }
    if (paths.has(change.path)) throw new Error(`The commit batch contains duplicate path "${change.path}".`);
    paths.add(change.path);
    if (change.action === 'write' && typeof change.contentBase64 !== 'string') {
      throw new Error(`Missing file content for "${change.path}".`);
    }
    if (change.action === 'reuse' && (typeof change.blobSha !== 'string' || !change.blobSha.trim())) {
      throw new Error(`Missing blob SHA for "${change.path}".`);
    }
    if (!['write', 'reuse', 'delete'].includes(change.action)) {
      throw new Error(`Unsupported change action for "${change.path}".`);
    }
  }
}

/** UTF-8 text to base64 without corrupting Cyrillic, emoji or large documents. */
export function utf8ToBase64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

/** Base64 to bytes; use this for binary files rather than decoding as text. */
export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value.replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** Blob to base64, preserving the original binary bytes. */
export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}


/** GitHub repository names are deliberately narrower than workspace file names. */
export function validateGitHubRepositoryName(name: string): string {
  const normalized = name.trim();
  if (!normalized) throw new Error('Введіть назву репозиторію.');
  if (normalized.length > 100) throw new Error('Назва репозиторію може мати щонайбільше 100 символів.');
  if (normalized === '.' || normalized === '..' || normalized.toLowerCase().endsWith('.git')) {
    throw new Error('Таку назву GitHub не прийме. Приберіть крапки на початку або .git у кінці.');
  }
  if (!/^[A-Za-z0-9._-]+$/.test(normalized)) {
    throw new Error('Назва може містити лише латинські літери, цифри, крапку, дефіс і підкреслення.');
  }
  return normalized;
}

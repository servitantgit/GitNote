import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceRepository } from '../../core/domain/workspace';
import type { GitHubClient } from '../../infrastructure/github/github-client';
import { executeWorkingTreeCommit } from './execute-working-tree-commit';

const repository: WorkspaceRepository = {
  id: 'github:owner/repo#feature',
  owner: 'owner',
  name: 'repo',
  defaultBranch: 'main',
  selectedBranch: 'feature',
  lastKnownHead: 'head-sha',
};

function dependencies() {
  const events: string[] = [];
  const client = {} as GitHubClient;
  const result: Awaited<ReturnType<typeof import('../../infrastructure/github/commit-working-tree').commitWorkingTree>> = {
    commit: { sha: 'new-head-sha', url: 'https://github.com/owner/repo/commit/new-head-sha', files: [] },
    changeCount: 1,
    documents: [],
  };
  const flushPendingNoteSaves = vi.fn(async () => { events.push('flush'); });
  const readAccessToken = vi.fn((): string | null => { events.push('token'); return 'access-token'; });
  const createClient = vi.fn(() => { events.push('client'); return client; });
  const commit = vi.fn(async () => { events.push('commit'); return result; });
  return { events, client, result, flushPendingNoteSaves, readAccessToken, createClient, commit };
}

describe('executeWorkingTreeCommit', () => {
  it('flushes pending notes before committing the selected branch with the expected head', async () => {
    const deps = dependencies();
    const result = await executeWorkingTreeCommit(repository, 'expected-head', '  Update files  ', deps);
    expect(result).toBe(deps.result);
    expect(deps.events).toEqual(['flush', 'token', 'client', 'commit']);
    expect(deps.createClient).toHaveBeenCalledWith('access-token', 'owner', 'repo');
    expect(deps.commit).toHaveBeenCalledWith(deps.client, repository.id, 'feature', 'expected-head', 'Update files');
  });

  it('uses the default branch when no branch is selected', async () => {
    const deps = dependencies();
    const { selectedBranch: _selectedBranch, ...defaultBranchRepository } = repository;
    await executeWorkingTreeCommit(defaultBranchRepository, 'expected-head', 'Commit', deps);
    expect(deps.commit).toHaveBeenCalledWith(deps.client, repository.id, 'main', 'expected-head', 'Commit');
  });

  it('does not attempt a GitHub commit when authentication is missing', async () => {
    const deps = dependencies();
    deps.readAccessToken.mockReturnValue(null);
    await expect(executeWorkingTreeCommit(repository, 'expected-head', 'Commit', deps)).rejects.toThrow('Авторизація GitHub відсутня');
    expect(deps.readAccessToken).toHaveBeenCalledOnce();
    expect(deps.events).toEqual(['flush']);
    expect(deps.createClient).not.toHaveBeenCalled();
    expect(deps.commit).not.toHaveBeenCalled();
  });

  it('does not proceed when pending local note saves fail', async () => {
    const deps = dependencies();
    deps.flushPendingNoteSaves.mockRejectedValue(new Error('Local save failed'));
    await expect(executeWorkingTreeCommit(repository, 'expected-head', 'Commit', deps)).rejects.toThrow('Local save failed');
    expect(deps.readAccessToken).not.toHaveBeenCalled();
    expect(deps.createClient).not.toHaveBeenCalled();
    expect(deps.commit).not.toHaveBeenCalled();
  });

  it('preserves GitHub commit errors for Working Tree conflict handling', async () => {
    const deps = dependencies();
    deps.commit.mockRejectedValue(new Error('Branch changed on GitHub'));
    await expect(executeWorkingTreeCommit(repository, 'expected-head', 'Commit', deps)).rejects.toThrow('Branch changed on GitHub');
  });
});

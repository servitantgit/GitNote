import type { WorkspaceRepository } from '../../core/domain/workspace';
import { commitWorkingTree } from '../../infrastructure/github/commit-working-tree';
import { GitHubClient } from '../../infrastructure/github/github-client';
import { readGitHubAccessToken } from '../../infrastructure/github/github-session';

type CommitResult = Awaited<ReturnType<typeof commitWorkingTree>>;

export interface ExecuteWorkingTreeCommitDependencies {
  flushPendingNoteSaves(): Promise<void>;
  readAccessToken(): string | null;
  createClient(token: string, owner: string, repository: string): GitHubClient;
  commit: typeof commitWorkingTree;
}

const defaultDependencies: ExecuteWorkingTreeCommitDependencies = {
  flushPendingNoteSaves: async () => undefined,
  readAccessToken: readGitHubAccessToken,
  createClient: (token, owner, repository) => new GitHubClient(token, owner, repository),
  commit: commitWorkingTree,
};

export async function executeWorkingTreeCommit(
  repository: WorkspaceRepository,
  expectedHead: string,
  message: string,
  overrides: Partial<ExecuteWorkingTreeCommitDependencies> = {},
): Promise<CommitResult> {
  const dependencies = { ...defaultDependencies, ...overrides };
  await dependencies.flushPendingNoteSaves();

  const token = dependencies.readAccessToken();
  if (!token) throw new Error('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');

  const branch = repository.selectedBranch ?? repository.defaultBranch;
  const client = dependencies.createClient(token, repository.owner, repository.name);
  return dependencies.commit(client, repository.id, branch, expectedHead, message.trim());
}

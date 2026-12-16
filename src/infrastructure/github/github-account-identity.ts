import { GitHubClient, type GitHubUser } from './github-client';

export interface VerifiedGitHubAccount extends GitHubUser {
  id: number;
}

export interface GitHubIdentityClient {
  getAuthenticatedUser(): Promise<GitHubUser>;
}

export type GitHubIdentityClientFactory = (token: string) => GitHubIdentityClient;

/**
 * Resolve the stable account identity from GitHub before mounting the workspace.
 * The token is only a credential; its owner must be verified by /user.
 */
export async function resolveGitHubAccountIdentity(
  token: string | null,
  createClient: GitHubIdentityClientFactory = value => new GitHubClient(value),
): Promise<VerifiedGitHubAccount> {
  if (typeof token !== 'string' || !token.trim()) {
    throw new Error('GitHub authorization is required to resolve an account.');
  }

  const user = await createClient(token).getAuthenticatedUser() as GitHubUser & { id?: unknown };
  if (!user || typeof user !== 'object'
    || !Number.isSafeInteger(user.id) || (user.id as number) <= 0
    || typeof user.login !== 'string' || !user.login.trim()
    || !(user.name === null || typeof user.name === 'string')
    || typeof user.avatar_url !== 'string') {
    throw new Error('GitHub returned an invalid account identity. The workspace was not opened.');
  }

  return { ...user, id: user.id as number };
}

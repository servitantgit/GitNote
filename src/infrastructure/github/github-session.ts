export const GITHUB_TOKEN_STORAGE_KEY = 'gitnotes.github.access-token';

export function readGitHubAccessToken(): string | null {
  try {
    return window.sessionStorage.getItem(GITHUB_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

import { database } from './database';

async function clearAppCaches(): Promise<void> {
  if (typeof caches === 'undefined') return;
  const cacheNames = await caches.keys();
  await Promise.all(
    cacheNames
      .filter(name => name.startsWith('gitnotes-'))
      .map(name => caches.delete(name)),
  );
}

/**
 * Remove every GitNotes-controlled working-data record while retaining device-level
 * preferences. This is deliberately local-only: it never calls GitHub or changes a
 * remote repository.
 */
export async function clearGitNotesBrowserData(): Promise<void> {
  await database.clearWorkspaceData();
  await clearAppCaches();
}

/** Sign out of GitHub, remove its browser cache, and keep the local workspace. */
export async function clearGitHubBrowserData(localRepositoryId = 'local-workspace'): Promise<void> {
  await database.clearGitHubWorkspaceData(localRepositoryId);
  await clearAppCaches();
}

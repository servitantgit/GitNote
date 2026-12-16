import { database } from './database';

/**
 * Remove every GitNotes-controlled working-data record while retaining device-level
 * preferences. This is deliberately local-only: it never calls GitHub or changes a
 * remote repository.
 */
export async function clearGitNotesBrowserData(): Promise<void> {
  await database.clearWorkspaceData();

  // GitNotes currently does not register a service worker or create Cache Storage
  // entries. Keep the cleanup scoped to the app-owned cache namespace for future use.
  if (typeof caches !== 'undefined') {
    const cacheNames = await caches.keys();
    await Promise.all(
      cacheNames
        .filter(name => name.startsWith('gitnotes-'))
        .map(name => caches.delete(name)),
    );
  }
}
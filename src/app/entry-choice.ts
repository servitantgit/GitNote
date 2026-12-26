export const LOCAL_WORKSPACE_SESSION_KEY = 'gitnotes.local-workspace-chosen';

type SessionStorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function browserSessionStorage(): SessionStorageLike | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * The explicit signed-out local choice lives only in sessionStorage.
 * Reloads and in-session navigation keep it; a genuinely new browser/PWA
 * session does not inherit it and therefore returns to the GitHub-first gate.
 * Browsers may restore sessionStorage with a restored tab/PWA session, which
 * is intentionally treated as the same session rather than a cold launch.
 */
export function hasChosenLocalWorkspace(storage: SessionStorageLike | null = browserSessionStorage()): boolean {
  try {
    return storage?.getItem(LOCAL_WORKSPACE_SESSION_KEY) === 'true';
  } catch {
    return false;
  }
}

export function chooseLocalWorkspace(storage: SessionStorageLike | null = browserSessionStorage()): void {
  try {
    storage?.setItem(LOCAL_WORKSPACE_SESSION_KEY, 'true');
  } catch {
    // The in-memory entry state can still open local for this page load.
  }
}

export function clearLocalWorkspaceChoice(storage: SessionStorageLike | null = browserSessionStorage()): void {
  try {
    storage?.removeItem(LOCAL_WORKSPACE_SESSION_KEY);
  } catch {
    // A blocked storage area cannot retain the choice across a cold launch.
  }
}

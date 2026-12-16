export const GITHUB_TOKEN_STORAGE_KEY = 'gitnotes.github.access-token';
export const GITHUB_REPOSITORY_PICKER_PENDING_KEY = 'gitnotes.github.repository-picker-pending';
export const GITHUB_ACCOUNT_ID_STORAGE_KEY = 'gitnotes.github.account-id';
export const GITHUB_SESSION_GENERATION_STORAGE_KEY = 'gitnotes.github.session-generation';

const LOGOUT_CHANNEL_NAME = 'gitnotes-session-lifecycle';
const LOGOUT_STORAGE_SIGNAL_KEY = 'gitnotes:session-logout';

type SessionLifecycleMessage = { type: 'logout' };

let logoutChannel: BroadcastChannel | null | undefined;

function getLogoutChannel(): BroadcastChannel | null {
  if (logoutChannel !== undefined) return logoutChannel;
  if (typeof BroadcastChannel === 'undefined') {
    logoutChannel = null;
    return logoutChannel;
  }
  try {
    logoutChannel = new BroadcastChannel(LOGOUT_CHANNEL_NAME);
  } catch {
    logoutChannel = null;
  }
  return logoutChannel;
}

export function readGitHubAccessToken(): string | null {
  try {
    return window.sessionStorage.getItem(GITHUB_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function clearGitHubAccessToken(): void {
  try {
    window.sessionStorage.removeItem(GITHUB_TOKEN_STORAGE_KEY);
    window.sessionStorage.removeItem(GITHUB_REPOSITORY_PICKER_PENDING_KEY);
    window.sessionStorage.removeItem(GITHUB_ACCOUNT_ID_STORAGE_KEY);
    window.sessionStorage.removeItem(GITHUB_SESSION_GENERATION_STORAGE_KEY);
  } catch {
    // The browser may deny storage access; logout still clears the persisted workspace.
  }
}

/** Notify every open GitNotes tab before clearing the shared IndexedDB workspace. */
export function announceGitNotesLogout(): void {
  const message: SessionLifecycleMessage = { type: 'logout' };
  getLogoutChannel()?.postMessage(message);

  // Storage events provide a fallback for browsers without BroadcastChannel.
  try {
    window.localStorage.setItem(LOGOUT_STORAGE_SIGNAL_KEY, String(Date.now()) + '-' + Math.random());
    window.localStorage.removeItem(LOGOUT_STORAGE_SIGNAL_KEY);
  } catch {
    // BroadcastChannel remains the primary cross-tab notification mechanism.
  }
}

export function subscribeToGitNotesLogout(onLogout: () => void): () => void {
  const channel = getLogoutChannel();
  const onMessage = (event: MessageEvent<unknown>) => {
    if (event.data && typeof event.data === 'object' && 'type' in event.data
      && (event.data as SessionLifecycleMessage).type === 'logout') {
      onLogout();
    }
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === LOGOUT_STORAGE_SIGNAL_KEY && event.newValue !== null) onLogout();
  };

  channel?.addEventListener('message', onMessage);
  window.addEventListener('storage', onStorage);
  return () => {
    channel?.removeEventListener('message', onMessage);
    window.removeEventListener('storage', onStorage);
  };
}

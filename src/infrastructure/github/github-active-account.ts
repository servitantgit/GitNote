import { database } from '../storage/database';
import { withCrossTabLock } from './github-mutation-lock';

const ACTIVE_ACCOUNT_STORAGE_KEY = 'gitnotes.github.active-account-id';
const ACTIVE_ACCOUNT_LOCK = 'gitnotes:active-github-account';

/**
 * Claim the single shared workspace for a verified GitHub identity.
 * The lock makes the read/compare/write sequence atomic across tabs.
 */
export async function claimActiveGitHubAccount(accountId: number): Promise<boolean> {
  if (!Number.isSafeInteger(accountId) || accountId <= 0) {
    throw new Error('A verified GitHub account ID is required.');
  }

  let claimed = false;
  await withCrossTabLock(ACTIVE_ACCOUNT_LOCK, async () => {
    database.assertSessionOpen();
    let activeAccountId: string | null;
    try {
      activeAccountId = window.localStorage.getItem(ACTIVE_ACCOUNT_STORAGE_KEY);
    } catch {
      throw new Error('GitNotes could not verify the active GitHub account in browser storage.');
    }

    const requestedAccountId = String(accountId);
    if (activeAccountId && activeAccountId !== requestedAccountId) return;

    try {
      window.localStorage.setItem(ACTIVE_ACCOUNT_STORAGE_KEY, requestedAccountId);
    } catch {
      throw new Error('GitNotes could not reserve the shared workspace for this GitHub account.');
    }
    database.assertSessionOpen();
    claimed = true;
  });
  return claimed;
}

/** Release the workspace owner only after logout has successfully cleared its data. */
export function releaseActiveGitHubAccount(): void {
  try {
    window.localStorage.removeItem(ACTIVE_ACCOUNT_STORAGE_KEY);
  } catch {
    throw new Error('GitNotes could not release the active GitHub account after logout.');
  }
}

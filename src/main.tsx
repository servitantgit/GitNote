import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './app/App';
import { isWorkspaceRoute, shouldRenderAuthenticatedWorkspace, shouldRenderEntryGate, shouldRenderWorkspace } from './app/route-access';
import { chooseLocalWorkspace, clearLocalWorkspaceChoice, hasChosenLocalWorkspace } from './app/entry-choice';
import { EntryGate } from './modules/entry/EntryGate';
import { LandingPage } from './modules/landing/LandingPage';
import './shared/styles/global.css';
import { clearGitHubAccessToken, GITHUB_ACCOUNT_ID_STORAGE_KEY, GITHUB_REPOSITORY_PICKER_PENDING_KEY, GITHUB_SESSION_GENERATION_STORAGE_KEY, GITHUB_TOKEN_STORAGE_KEY, readGitHubAccessToken, subscribeToGitHubTokenInvalid, subscribeToGitNotesLogout } from './infrastructure/github/github-session';
import { isInvalidGitHubTokenError, resolveGitHubAccountIdentity } from './infrastructure/github/github-account-identity';
import { claimActiveGitHubAccount } from './infrastructure/github/github-active-account';
import { database } from './infrastructure/storage/database';
import { reloadOnceOnServiceWorkerUpdate } from './shared/service-worker-update';
import {
  allowUnloadOnce,
  flushUnsavedWork,
  hasUnsavedWork,
  notifyServiceWorkerUpdateDeferred,
  notifySessionFlushFailed,
  SESSION_ENDED_NOTICE_KEY,
} from './shared/unsaved-work';

function markSessionEnded(): void {
  try { window.sessionStorage.setItem(SESSION_ENDED_NOTICE_KEY, 'true'); } catch { /* notice only */ }
}

function readCurrentTabSessionGeneration(): number | null {
  const generation = database.getSessionGeneration();
  if (generation === null || !database.isSessionCurrent(generation)) return null;
  try {
    const stored = window.sessionStorage.getItem(GITHUB_SESSION_GENERATION_STORAGE_KEY);
    if (stored === null) {
      // Existing sessions from before the generation fence are accepted only
      // before the first logout has invalidated the origin-wide generation.
      if (generation !== 0) return null;
      window.sessionStorage.setItem(GITHUB_SESSION_GENERATION_STORAGE_KEY, String(generation));
      return generation;
    }
    const parsed = Number(stored);
    return Number.isSafeInteger(parsed) && parsed === generation ? parsed : null;
  } catch {
    return null;
  }
}

async function consumeGitHubOAuthCallback(): Promise<boolean> {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const handle = params.get('gh_handoff');
  if (handle) {
    // Remove the handle from browser history before exchanging it.
    window.history.replaceState(null, '', '/');
    try {
      const response = await fetch('/auth/handoff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handle }),
      });
      if (!response.ok) throw new Error('Handoff redemption failed.');
      const data = await response.json() as { access_token?: unknown };
      if (typeof data.access_token !== 'string' || !data.access_token) {
        throw new Error('Handoff returned no token.');
      }
      const generation = database.getSessionGeneration();
      if (generation === null || !database.isSessionCurrent(generation)) {
        throw new Error('The previous GitNotes session is no longer valid.');
      }
      window.sessionStorage.setItem(GITHUB_TOKEN_STORAGE_KEY, data.access_token);
      window.sessionStorage.setItem(GITHUB_REPOSITORY_PICKER_PENDING_KEY, 'true');
      window.sessionStorage.setItem(GITHUB_SESSION_GENERATION_STORAGE_KEY, String(generation));
      clearLocalWorkspaceChoice();
    } catch {
      clearGitHubAccessToken();
      clearLocalWorkspaceChoice();
      return false;
    }
    return true;
  }

  if (!readGitHubAccessToken()) return false;
  if (readCurrentTabSessionGeneration() === null) {
    clearGitHubAccessToken();
    clearLocalWorkspaceChoice();
    return false;
  }
  return true;
}

let githubAuthorized = false;

type AccountIdentityState =
  | { token: string; status: 'loading' }
  | { token: string; status: 'verified'; accountId: number }
  | { token: string; status: 'error'; message: string };

function AppEntry() {
  const [pathname, setPathname] = useState(window.location.pathname);
  const [identity, setIdentity] = useState<AccountIdentityState | null>(null);
  const [localWorkspaceChosen, setLocalWorkspaceChosen] = useState(hasChosenLocalWorkspace);
  const [sessionEnded] = useState(() => {
    try {
      return window.sessionStorage.getItem(SESSION_ENDED_NOTICE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!sessionEnded) return;
    try { window.sessionStorage.removeItem(SESSION_ENDED_NOTICE_KEY); } catch { /* notice only */ }
  }, [sessionEnded]);

  useEffect(() => {
    let handled = false;
    return subscribeToGitNotesLogout(() => {
      if (handled) return;
      handled = true;
      database.lockWrites();
      clearGitHubAccessToken();
      clearLocalWorkspaceChoice();
      database.close();
      allowUnloadOnce();
      window.location.replace('/app');
    });
  }, []);

  useEffect(() => {
    let handling = false;
    return subscribeToGitHubTokenInvalid(token => {
      // Token died mid-session (another device login, expiry, revocation).
      // Flush in-memory work to IndexedDB first: unpublished changes and
      // dirty binary viewers must survive the redirect to sign-in. If the
      // flush fails, stay in the workspace instead of claiming they saved.
      if (handling || readGitHubAccessToken() !== token) return;
      handling = true;
      void flushUnsavedWork()
        .then(() => {
          clearGitHubAccessToken();
          clearLocalWorkspaceChoice();
          markSessionEnded();
          allowUnloadOnce();
          window.location.replace('/app');
        })
        .catch(() => {
          clearGitHubAccessToken();
          notifySessionFlushFailed();
        });
    });
  }, []);

  useEffect(() => {
    const updatePath = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', updatePath);
    return () => window.removeEventListener('popstate', updatePath);
  }, []);

  const workspaceRoute = isWorkspaceRoute(pathname);
  const token = workspaceRoute ? readGitHubAccessToken() : null;
  const hasAuthenticatedWorkspaceAccess = shouldRenderAuthenticatedWorkspace(pathname, token);

  useEffect(() => {
    if (!workspaceRoute || !token) {
      setIdentity(null);
      return;
    }

    let cancelled = false;
    setIdentity({ token, status: 'loading' });
    void resolveGitHubAccountIdentity(token)
      .then(account => {
        if (cancelled) return;
        if (readCurrentTabSessionGeneration() === null) {
          clearGitHubAccessToken();
          setIdentity({
            token,
            status: 'error',
            message: 'Сесію GitNotes завершено в іншій вкладці. Увійдіть знову.',
          });
          return;
        }
        try {
          window.sessionStorage.setItem(GITHUB_ACCOUNT_ID_STORAGE_KEY, String(account.id));
        } catch {
          setIdentity({
            token,
            status: 'error',
            message: 'Не вдалося зберегти перевірений ID GitHub-акаунта в сесії браузера.',
          });
          return;
        }
        void claimActiveGitHubAccount(account.id).then(claimed => {
          if (cancelled) return;
          if (!claimed) {
            window.sessionStorage.removeItem(GITHUB_ACCOUNT_ID_STORAGE_KEY);
            setIdentity({
              token,
              status: 'error',
              message: 'В іншій вкладці вже активний інший GitHub-акаунт. Спочатку вийдіть із нього, потім увійдіть у потрібний акаунт.',
            });
            return;
          }
          if (readCurrentTabSessionGeneration() === null) {
            clearGitHubAccessToken();
            setIdentity({
              token,
              status: 'error',
              message: 'Сесію GitNotes завершено в іншій вкладці. Увійдіть знову.',
            });
            return;
          }
          setIdentity({ token, status: 'verified', accountId: account.id });
        }).catch(error => {
          if (!cancelled) setIdentity({
            token,
            status: 'error',
            message: error instanceof Error ? error.message : 'Не вдалося закріпити активний GitHub-акаунт.',
          });
        });
      })
      .catch(error => {
        if (cancelled) return;
        if (isInvalidGitHubTokenError(error)) {
          clearGitHubAccessToken();
          clearLocalWorkspaceChoice();
          markSessionEnded();
          window.location.replace('/app');
          return;
        }
        setIdentity({
          token,
          status: 'error',
          message: error instanceof Error ? error.message : 'Не вдалося перевірити GitHub-акаунт.',
        });
      });

    return () => {
      cancelled = true;
    };
  }, [workspaceRoute, token]);

  if (hasAuthenticatedWorkspaceAccess) {
    // A token is only a credential. Never mount App (and therefore never start
    // workspace hydration) until GitHub has verified its stable numeric user ID.
    if (!identity || identity.token !== token || identity.status === 'loading') {
      return <main className="account-identity-gate" role="status">Перевірка GitHub-акаунта…</main>;
    }
    if (identity.status === 'error') {
      return (
        <main className="account-identity-gate" role="alert">
          <h1>Не вдалося перевірити GitHub-акаунт</h1>
          <p>{identity.message}</p>
          <button type="button" onClick={() => window.location.reload()}>Повторити</button>
          <button type="button" onClick={() => { clearGitHubAccessToken(); chooseLocalWorkspace(); window.location.replace('/app'); }}>Працювати локально</button>
        </main>
      );
    }
  }

  if (shouldRenderEntryGate(pathname, token, localWorkspaceChosen)) {
    return (
      <EntryGate
        sessionEnded={sessionEnded}
        onOpenLocal={() => {
          chooseLocalWorkspace();
          setLocalWorkspaceChosen(true);
        }}
      />
    );
  }

  return shouldRenderWorkspace(pathname, token, localWorkspaceChosen)
    ? <App />
    : <LandingPage githubAuthorized={githubAuthorized && Boolean(token)} />;
}

void consumeGitHubOAuthCallback().then(authorized => {
  githubAuthorized = authorized;
  if (githubAuthorized && window.location.pathname === '/') {
    window.history.replaceState(null, '', '/app');
  }
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <AppEntry />
    </React.StrictMode>,
  );
});

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => undefined);
  });
  reloadOnceOnServiceWorkerUpdate(navigator.serviceWorker, () => window.location.reload(), {
    hasUnsaved: hasUnsavedWork,
    onDeferred: notifyServiceWorkerUpdateDeferred,
  });
}

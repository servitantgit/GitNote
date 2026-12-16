import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './app/App';
import { shouldRenderAuthenticatedWorkspace } from './app/route-access';
import { LandingPage } from './modules/landing/LandingPage';
import './shared/styles/global.css';
import { clearGitHubAccessToken, GITHUB_ACCOUNT_ID_STORAGE_KEY, GITHUB_REPOSITORY_PICKER_PENDING_KEY, GITHUB_SESSION_GENERATION_STORAGE_KEY, GITHUB_TOKEN_STORAGE_KEY, readGitHubAccessToken, subscribeToGitNotesLogout } from './infrastructure/github/github-session';
import { resolveGitHubAccountIdentity } from './infrastructure/github/github-account-identity';
import { claimActiveGitHubAccount } from './infrastructure/github/github-active-account';
import { database } from './infrastructure/storage/database';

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

function consumeGitHubOAuthCallback(): boolean {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const token = params.get('gh_token');
  if (token) {
    try {
      const generation = database.getSessionGeneration();
      if (generation === null || !database.isSessionCurrent(generation)) {
        throw new Error('The previous GitNotes session is no longer valid.');
      }
      window.sessionStorage.setItem(GITHUB_TOKEN_STORAGE_KEY, token);
      window.sessionStorage.setItem(GITHUB_REPOSITORY_PICKER_PENDING_KEY, 'true');
      window.sessionStorage.setItem(GITHUB_SESSION_GENERATION_STORAGE_KEY, String(generation));
    } catch {
      clearGitHubAccessToken();
      window.history.replaceState(null, '', '/');
      return false;
    }
    window.history.replaceState(null, '', '/');
    return true;
  }

  if (!readGitHubAccessToken()) return false;
  if (readCurrentTabSessionGeneration() === null) {
    clearGitHubAccessToken();
    return false;
  }
  return true;
}

const githubAuthorized = consumeGitHubOAuthCallback();
if (githubAuthorized && window.location.pathname === '/') {
  window.history.replaceState(null, '', '/app');
}

type AccountIdentityState =
  | { token: string; status: 'loading' }
  | { token: string; status: 'verified'; accountId: number }
  | { token: string; status: 'error'; message: string };

function AppEntry() {
  const [pathname, setPathname] = useState(window.location.pathname);
  const [identity, setIdentity] = useState<AccountIdentityState | null>(null);

  useEffect(() => {
    let handled = false;
    return subscribeToGitNotesLogout(() => {
      if (handled) return;
      handled = true;
      database.lockWrites();
      clearGitHubAccessToken();
      database.close();
      window.location.replace('/');
    });
  }, []);

  useEffect(() => {
    const updatePath = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', updatePath);
    return () => window.removeEventListener('popstate', updatePath);
  }, []);

  const isWorkspaceRoute = pathname === '/app' || pathname === '/app/';
  const token = isWorkspaceRoute ? readGitHubAccessToken() : null;
  const hasAuthenticatedWorkspaceAccess = shouldRenderAuthenticatedWorkspace(pathname, token);

  useEffect(() => {
    if (!isWorkspaceRoute || !token) {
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
        if (!cancelled) setIdentity({
          token,
          status: 'error',
          message: error instanceof Error ? error.message : 'Не вдалося перевірити GitHub-акаунт.',
        });
      });

    return () => {
      cancelled = true;
    };
  }, [isWorkspaceRoute, token]);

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
          <button type="button" onClick={() => { clearGitHubAccessToken(); window.location.replace('/'); }}>Повернутися до входу</button>
        </main>
      );
    }
  }

  return hasAuthenticatedWorkspaceAccess
    ? <App />
    : <LandingPage githubAuthorized={githubAuthorized && Boolean(token)} />;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppEntry />
  </React.StrictMode>,
);

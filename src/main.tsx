import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './app/App';
import { LandingPage } from './modules/landing/LandingPage';
import './shared/styles/global.css';
import { clearGitHubAccessToken, GITHUB_ACCOUNT_ID_STORAGE_KEY, GITHUB_REPOSITORY_PICKER_PENDING_KEY, GITHUB_TOKEN_STORAGE_KEY, readGitHubAccessToken, subscribeToGitNotesLogout } from './infrastructure/github/github-session';
import { resolveGitHubAccountIdentity } from './infrastructure/github/github-account-identity';
import { database } from './infrastructure/storage/database';

function consumeGitHubOAuthCallback(): boolean {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const token = params.get('gh_token');
  if (token) {
    try {
      window.sessionStorage.setItem(GITHUB_TOKEN_STORAGE_KEY, token);
      window.sessionStorage.setItem(GITHUB_REPOSITORY_PICKER_PENDING_KEY, 'true');
    } catch {
      // Keep the landing page usable if browser storage is unavailable.
    }
    window.history.replaceState(null, '', '/');
    return true;
  }
  try {
    return Boolean(window.sessionStorage.getItem(GITHUB_TOKEN_STORAGE_KEY));
  } catch {
    return false;
  }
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

  useEffect(() => {
    if (!isWorkspaceRoute || !token) {
      setIdentity(null);
      return;
    }

    let cancelled = false;
    setIdentity({ token, status: 'loading' });
    void resolveGitHubAccountIdentity(token)
      .then(account => {
        if (!cancelled) setIdentity({ token, status: 'verified', accountId: account.id });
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

  if (isWorkspaceRoute && token) {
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
    // Keep the verified account ID in this tab's session. Stage 3.2 will use it
    // to select the account-specific persistence partition.
    try {
      window.sessionStorage.setItem(GITHUB_ACCOUNT_ID_STORAGE_KEY, String(identity.accountId));
    } catch {
      // The verified in-memory identity still gates this mount; persistence setup
      // will fail closed if the session cannot retain its account scope.
    }
  }

  return isWorkspaceRoute
    ? <App />
    : <LandingPage githubAuthorized={githubAuthorized} />;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppEntry />
  </React.StrictMode>,
);

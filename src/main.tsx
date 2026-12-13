import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './app/App';
import { LandingPage } from './modules/landing/LandingPage';
import './shared/styles/global.css';
import { clearGitHubAccessToken, GITHUB_REPOSITORY_PICKER_PENDING_KEY, GITHUB_TOKEN_STORAGE_KEY, subscribeToGitNotesLogout } from './infrastructure/github/github-session';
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

function AppEntry() {
  const [pathname, setPathname] = useState(window.location.pathname);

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

  return (pathname === '/app' || pathname === '/app/')
    ? <App />
    : <LandingPage githubAuthorized={githubAuthorized} />;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppEntry />
  </React.StrictMode>,
);

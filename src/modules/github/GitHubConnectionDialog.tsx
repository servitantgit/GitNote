import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { Github, X } from 'lucide-react';
import { useModalDialog } from '../../shared/ui/use-modal-dialog';
import { GitHubClient, type GitHubBranch, type GitHubRepository } from '../../infrastructure/github/github-client';
import { readGitHubAccessToken } from '../../infrastructure/github/github-session';
import { type WorkspaceRepository } from '../../core/domain/workspace';
import './github-connection-dialog.css';

export interface GitHubRepositorySelection {
  repository: GitHubRepository;
  branch: string;
}

interface Props {
  connectedRepositories: WorkspaceRepository[];
  onConnect: (selection: GitHubRepositorySelection) => Promise<void>;
  onClose: () => void;
}

export function GitHubConnectionDialog({ connectedRepositories, onConnect, onClose }: Props) {
  const dialogRef = useModalDialog<HTMLElement>();
  const [token] = useState(() => readGitHubAccessToken());
  const [repositories, setRepositories] = useState<GitHubRepository[]>([]);
  const [search, setSearch] = useState('');
  const [branchRepository, setBranchRepository] = useState('');
  const [branches, setBranches] = useState<GitHubBranch[]>([]);
  const [loadingRepositories, setLoadingRepositories] = useState(Boolean(token));
  const [loadingBranches, setLoadingBranches] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connectingBranch, setConnectingBranch] = useState<string | null>(null);
  const client = useMemo(() => token ? new GitHubClient(token) : null, [token]);
  const filteredRepositories = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return query ? repositories.filter(repository =>
      repository.full_name.toLocaleLowerCase().includes(query)
      || (repository.description ?? '').toLocaleLowerCase().includes(query),
    ) : repositories;
  }, [repositories, search]);

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    setLoadingRepositories(true);
    void client.listUserRepositories()
      .then(items => {
        if (cancelled) return;
        setRepositories(items);
        setError(null);
      })
      .catch(cause => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'Не вдалося завантажити репозиторії GitHub.');
      })
      .finally(() => { if (!cancelled) setLoadingRepositories(false); });
    return () => { cancelled = true; };
  }, [client]);

  const closeOnBackdrop = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) onClose();
  };

  const openRepository = async (repository: GitHubRepository, branch = 'main') => {
    if (connectingBranch) return;
    setConnectingBranch(branch);
    setError(null);
    try {
      await onConnect({ repository, branch });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не вдалося відкрити репозиторій GitHub.');
      setConnectingBranch(null);
    }
  };

  const showOtherBranches = async (repository: GitHubRepository) => {
    if (!token || loadingBranches || connectingBranch) return;
    if (branchRepository === repository.full_name) {
      setBranchRepository('');
      setBranches([]);
      return;
    }
    setBranchRepository(repository.full_name);
    setBranches([]);
    setError(null);
    setLoadingBranches(true);
    try {
      const branchClient = new GitHubClient(token, repository.owner.login, repository.name);
      const items = await branchClient.listRepositoryBranches();
      setBranches(items.filter(branch => branch.name !== 'main'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не вдалося завантажити гілки репозиторію.');
    } finally {
      setLoadingBranches(false);
    }
  };

  return (
    <div className="github-connection-backdrop" onMouseDown={closeOnBackdrop}>
      <section ref={dialogRef} className="github-connection-dialog" role="dialog" aria-modal="true" aria-labelledby="github-connection-title" tabIndex={-1}>
        <header className="github-connection-header">
          <div><Github size={19} /><h2 id="github-connection-title">Репозиторії GitHub</h2></div>
          <button type="button" className="icon-button" aria-label="Закрити репозиторії GitHub" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="github-connection-body">
          {!token ? (
            <div className="github-connection-empty">
              <p>Спочатку потрібно авторизувати GitHub.</p>
              <a className="github-connection-primary" href="/auth/login">Увійти через GitHub</a>
            </div>
          ) : (
            <>
              <input
                className="github-repository-search"
                type="search"
                aria-label="Пошук репозиторіїв"
                placeholder="Пошук репозиторію…"
                value={search}
                onChange={event => setSearch(event.target.value)}
              />
              {loadingRepositories ? <p role="status">Завантаження репозиторіїв…</p> : (
                <div className="github-repository-list" role="list" aria-label="Доступні репозиторії">
                  {filteredRepositories.map(repository => {
                    const branchPickerOpen = branchRepository === repository.full_name;
                    const importedBranches = connectedRepositories
                      .filter(item => item.owner === repository.owner.login && item.name === repository.name)
                      .map(item => item.selectedBranch ?? item.defaultBranch);
                    return (
                      <div className="github-repository-item" key={repository.id} role="listitem">
                        <div className="github-repository-row">
                          <button
                            type="button"
                            className="github-repository-option"
                            aria-label={`Відкрити ${repository.full_name}`}
                            onClick={() => void openRepository(repository, 'main')}
                            disabled={Boolean(connectingBranch)}
                          >
                            <span className="github-repository-name">{repository.full_name}</span>
                            {repository.private && <span className="github-repository-private">Приватний</span>}
                            {connectingBranch === 'main' && <span className="github-repository-status">Відкриття…</span>}
                          </button>
                          <button
                            type="button"
                            className="github-repository-branch-button"
                            aria-label={`Інша гілка для ${repository.full_name}`}
                            aria-expanded={branchPickerOpen}
                            onClick={() => void showOtherBranches(repository)}
                            disabled={Boolean(connectingBranch) || loadingBranches}
                          >
                            Інша гілка
                          </button>
                        </div>
                        {branchPickerOpen && (
                          <div className="github-branch-picker">
                            {loadingBranches ? <p role="status">Завантаження гілок…</p> : (
                              <select
                                aria-label={`Гілка репозиторію ${repository.full_name}`}
                                defaultValue=""
                                onChange={event => {
                                  if (event.target.value) void openRepository(repository, event.target.value);
                                }}
                                disabled={Boolean(connectingBranch) || branches.length === 0}
                              >
                                <option value="" disabled>{branches.length ? 'Оберіть гілку…' : 'Інших гілок немає'}</option>
                                {branches.map(branch => (
                                  <option key={branch.name} value={branch.name}>
                                    {branch.name}{importedBranches.includes(branch.name) ? ' · Додано' : ''}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {!filteredRepositories.length && <p className="github-connection-muted">{repositories.length ? 'Нічого не знайдено.' : 'Для цього GitHub-акаунта репозиторіїв не знайдено.'}</p>}
                </div>
              )}
              {error && <p className="github-connection-error" role="alert">{error}</p>}
            </>
          )}
          {connectedRepositories.length > 0 && (
            <section className="github-connected-list" aria-label="Додані репозиторії">
              <h3>Додані до GitNotes</h3>
              {connectedRepositories.map(repository => <div key={repository.id}><strong>{repository.owner}/{repository.name}</strong><span>{repository.selectedBranch ?? repository.defaultBranch}</span></div>)}
              <p>Зміни зберігаються локально. Коміти та перегляд/розв’язання конфліктів доступні на вкладці «Git».</p>
            </section>
          )}
        </div>
      </section>
    </div>
  );
}

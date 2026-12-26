import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { GitBranch, Github, LockKeyhole, Plus, X } from 'lucide-react';
import { useModalDialog } from '../../shared/ui/use-modal-dialog';
import { GitHubApiError, GitHubClient, validateGitHubRepositoryName, type GitHubRepository } from '../../infrastructure/github/github-client';
import { readGitHubAccessToken } from '../../infrastructure/github/github-session';
import { githubRepositoryCanPush } from '../../core/domain/workspace';
import './github-connection-dialog.css';

export interface GitHubRepositorySelection {
  repository: GitHubRepository;
  branch: string;
}

interface Props {
  onConnect: (selection: GitHubRepositorySelection) => Promise<void>;
  onSelectLocal: () => Promise<void>;
  onClose: () => void;
}

export function GitHubConnectionDialog({ onConnect, onSelectLocal, onClose }: Props) {
  const dialogRef = useModalDialog<HTMLElement>();
  const [token] = useState(() => readGitHubAccessToken());
  const [repositories, setRepositories] = useState<GitHubRepository[]>([]);
  const [search, setSearch] = useState('');
  const [loadingRepositories, setLoadingRepositories] = useState(Boolean(token));
  const [error, setError] = useState<string | null>(null);
  const [connectingRepositoryId, setConnectingRepositoryId] = useState<number | null>(null);
  const [selectingLocal, setSelectingLocal] = useState(false);
  const [creatingOpen, setCreatingOpen] = useState(false);
  const [newRepositoryName, setNewRepositoryName] = useState('');
  const [creatingRepository, setCreatingRepository] = useState(false);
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

  const openRepository = async (repository: GitHubRepository) => {
    if (connectingRepositoryId) return;
    setConnectingRepositoryId(repository.id);
    setError(null);
    try {
      await onConnect({ repository, branch: repository.default_branch });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не вдалося відкрити репозиторій GitHub.');
      setConnectingRepositoryId(null);
    }
  };

  const createRepository = async () => {
    if (!client || creatingRepository || connectingRepositoryId) return;
    let name: string;
    try {
      name = validateGitHubRepositoryName(newRepositoryName);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Перевірте назву репозиторію.');
      return;
    }
    setCreatingRepository(true);
    setError(null);
    let repository: GitHubRepository;
    try {
      repository = await client.createPrivateRepository(name);
    } catch (cause) {
      if (cause instanceof GitHubApiError && cause.status === 422) {
        setError('GitHub не створив репозиторій: така назва вже зайнята у вашому акаунті або назва недопустима. Виберіть іншу назву.');
      } else if (cause instanceof GitHubApiError && cause.status === 403) {
        setError('GitHub заборонив створення репозиторію для цього акаунта або сесії. Перевірте обмеження акаунта/організації та увійдіть знову.');
      } else {
        setError(cause instanceof Error ? cause.message : 'Не вдалося створити репозиторій GitHub.');
      }
      setCreatingRepository(false);
      return;
    }
    setRepositories(current => [repository, ...current.filter(item => item.id !== repository.id)]);
    setCreatingRepository(false);
    try {
      await onConnect({ repository, branch: repository.default_branch });
    } catch (cause) {
      setError(`Приватний репозиторій ${repository.full_name} створено, але відкрити його не вдалося: ${cause instanceof Error ? cause.message : 'невідома помилка'}. Він уже є у списку вище.`);
    }
  };

  const selectLocalWorkspace = async () => {
    if (selectingLocal || connectingRepositoryId) return;
    setSelectingLocal(true);
    setError(null);
    try {
      await onSelectLocal();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не вдалося відкрити локальний робочий простір.');
      setSelectingLocal(false);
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
              <div className="github-create-repository">
                {!creatingOpen ? (
                  <button type="button" className="github-create-repository-toggle" onClick={() => setCreatingOpen(true)} disabled={Boolean(connectingRepositoryId)}>
                    <Plus size={15} />Створити новий приватний репозиторій
                  </button>
                ) : (
                  <form onSubmit={event => { event.preventDefault(); void createRepository(); }}>
                    <label htmlFor="github-new-repository-name">Назва нового репозиторію</label>
                    <div>
                      <input
                        id="github-new-repository-name"
                        value={newRepositoryName}
                        onChange={event => setNewRepositoryName(event.target.value)}
                        placeholder="moi-notatky"
                        autoComplete="off"
                        disabled={creatingRepository}
                      />
                      <button type="submit" className="github-connection-primary" disabled={creatingRepository || Boolean(connectingRepositoryId)}>
                        {creatingRepository ? 'Створення…' : 'Створити й відкрити'}
                      </button>
                    </div>
                    <p><LockKeyhole size={13} /> Репозиторій буде приватним. GitHub створить початковий README і гілку за замовчуванням.</p>
                  </form>
                )}
              </div>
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
                  {filteredRepositories.map(repository => (
                      <div className="github-repository-item" key={repository.id} role="listitem">
                        <div className="github-repository-row">
                          <button
                            type="button"
                            className="github-repository-option"
                            aria-label={`Відкрити ${repository.full_name}`}
                            onClick={() => void openRepository(repository)}
                            disabled={Boolean(connectingRepositoryId)}
                          >
                            <span className="github-repository-name">{repository.full_name}</span>
                            <span className="github-repository-private">{repository.private ? 'Приватний' : 'Публічний'}</span>
                            <span className="github-repository-branch"><GitBranch size={12} aria-hidden="true" />{repository.default_branch}</span>
                            {githubRepositoryCanPush(repository) === false && (
                              <span className="github-repository-readonly">{repository.archived ? 'Архів · лише читання' : 'Лише читання'}</span>
                            )}
                            {connectingRepositoryId === repository.id && <span className="github-repository-status">Відкриття…</span>}
                          </button>

                        </div>

                      </div>
                  ))}
                  {!filteredRepositories.length && <p className="github-connection-muted">{repositories.length ? 'Нічого не знайдено.' : 'Для цього GitHub-акаунта репозиторіїв не знайдено.'}</p>}
                </div>
              )}
            </>
          )}
          <button
            type="button"
            className="github-local-workspace-option"
            aria-label="Відкрити локальний робочий простір"
            onClick={() => void selectLocalWorkspace()}
            disabled={selectingLocal || Boolean(connectingRepositoryId)}
          >
            <span>Локальний робочий простір (додатково)<small>Тільки якщо свідомо переходите сюди; файли лише в цьому браузері на цьому пристрої</small></span>
            {selectingLocal && <span role="status">Відкриття…</span>}
          </button>
          {error && <p className="github-connection-error" role="alert">{error}</p>}
        </div>
      </section>
    </div>
  );
}

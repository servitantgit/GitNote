import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { Github, GitBranch, X } from 'lucide-react';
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
  const [selectedRepository, setSelectedRepository] = useState('');
  const [branches, setBranches] = useState<GitHubBranch[]>([]);
  const [loadingRepositories, setLoadingRepositories] = useState(Boolean(token));
  const [loadingBranches, setLoadingBranches] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connectingBranch, setConnectingBranch] = useState<string | null>(null);
  const client = useMemo(() => token ? new GitHubClient(token) : null, [token]);
  const selected = repositories.find(repository => repository.full_name === selectedRepository) ?? null;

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

  useEffect(() => {
    if (!token || !selected) {
      setBranches([]);
      return;
    }
    let cancelled = false;
    const branchClient = new GitHubClient(token, selected.owner.login, selected.name);
    setLoadingBranches(true);
    setBranches([]);
    setError(null);
    void branchClient.listRepositoryBranches()
      .then(items => {
        if (!cancelled) setBranches(items);
      })
      .catch(cause => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'Не вдалося завантажити гілки репозиторію.');
      })
      .finally(() => { if (!cancelled) setLoadingBranches(false); });
    return () => { cancelled = true; };
  }, [token, selectedRepository, selected?.default_branch]);

  const closeOnBackdrop = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) onClose();
  };

  const openBranch = async (branch: string) => {
    if (!selected || connectingBranch) return;
    setConnectingBranch(branch);
    setError(null);
    try {
      await onConnect({ repository: selected, branch });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не вдалося відкрити репозиторій GitHub.');
      setConnectingBranch(null);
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
              <p className="github-connection-description">Оберіть репозиторій, а потім гілку, щоб відкрити її робочий простір.</p>
              {loadingRepositories ? <p role="status">Завантаження репозиторіїв…</p> : (
                <div className="github-repository-list" role="list" aria-label="Доступні репозиторії">
                  {repositories.map(repository => {
                    const expanded = selectedRepository === repository.full_name;
                    const importedBranches = connectedRepositories
                      .filter(item => item.owner === repository.owner.login && item.name === repository.name)
                      .map(item => item.selectedBranch ?? item.defaultBranch);
                    return (
                      <div className={`github-repository-item${expanded ? ' is-expanded' : ''}`} key={repository.id} role="listitem">
                        <button type="button" className="github-repository-option" onClick={() => void openBranch(repository.default_branch)} disabled={Boolean(connectingBranch)}>
                          <span className="github-repository-option-main"><strong>{repository.full_name}</strong>{repository.private && <span className="github-repository-private">Приватний</span>}</span>
                          <span className="github-repository-option-meta">{repository.default_branch}</span>
                        </button>
                        <button type="button" className="github-repository-branches-toggle" aria-label={`Показати гілки ${repository.full_name}`} aria-expanded={expanded} onClick={() => setSelectedRepository(expanded ? '' : repository.full_name)} disabled={Boolean(connectingBranch)}>Гілки</button>
                        {expanded && (
                          <div className="github-repository-branches" aria-label={`Гілки ${repository.full_name}`}>
                            {loadingBranches ? <p role="status">Завантаження гілок…</p> : branches.length > 0 ? branches.map(branch => (
                              <button type="button" key={branch.name} className="github-branch-option" onClick={() => void openBranch(branch.name)} disabled={Boolean(connectingBranch)}>
                                <GitBranch size={14} />
                                <span>{branch.name}</span>
                                {connectingBranch === branch.name ? <span className="github-branch-status">Відкриття…</span> : importedBranches.includes(branch.name) ? <span className="github-branch-status">Додано</span> : null}
                              </button>
                            )) : !error && <p className="github-connection-muted">У репозиторії не знайдено доступних гілок.</p>}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {!repositories.length && !error && <p className="github-connection-muted">Для цього GitHub-акаунта репозиторіїв не знайдено.</p>}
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

import { useEffect, useMemo, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Github, GitBranch, X } from 'lucide-react';
import { useModalDialog } from '../../shared/ui/use-modal-dialog';
import { GitHubClient, type GitHubBranch, type GitHubRepository } from '../../infrastructure/github/github-client';
import { readGitHubAccessToken } from '../../infrastructure/github/github-session';
import { githubBranchWorkspaceId, type WorkspaceRepository } from '../../core/domain/workspace';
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
  const [selectedBranch, setSelectedBranch] = useState('');
  const [loadingRepositories, setLoadingRepositories] = useState(Boolean(token));
  const [loadingBranches, setLoadingBranches] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const client = useMemo(() => token ? new GitHubClient(token) : null, [token]);
  const selected = repositories.find(repository => repository.full_name === selectedRepository) ?? null;
  const selectedWorkspaceId = selected && selectedBranch ? githubBranchWorkspaceId(selected.owner.login, selected.name, selectedBranch) : '';
  const alreadyImported = connectedRepositories.some(repository => repository.id === selectedWorkspaceId && Boolean(repository.lastKnownHead));

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    setLoadingRepositories(true);
    void client.listUserRepositories()
      .then(items => {
        if (cancelled) return;
        setRepositories(items);
        setSelectedRepository(items[0]?.full_name ?? '');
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
      setSelectedBranch('');
      return;
    }
    let cancelled = false;
    const branchClient = new GitHubClient(token, selected.owner.login, selected.name);
    setLoadingBranches(true);
    setBranches([]);
    setSelectedBranch('');
    void branchClient.listRepositoryBranches()
      .then(items => {
        if (cancelled) return;
        setBranches(items);
        const defaultBranch = items.find(branch => branch.name === selected.default_branch);
        setSelectedBranch(defaultBranch?.name ?? items[0]?.name ?? '');
        setError(null);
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
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') onClose();
  };
  const connect = async () => {
    if (!selected || !selectedBranch || connecting) return;
    setConnecting(true);
    setError(null);
    try { await onConnect({ repository: selected, branch: selectedBranch }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Не вдалося завантажити репозиторій GitHub.'); }
    finally { setConnecting(false); }
  };

  return (
    <div className="github-connection-backdrop" onMouseDown={closeOnBackdrop} onKeyDown={handleKeyDown}>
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
              <p className="github-connection-description">Оберіть репозиторій і гілку. Спочатку завантажується дерево файлів; вміст кожного файла отримується під час його відкриття.</p>
              {loadingRepositories ? <p role="status">Завантаження репозиторіїв…</p> : (
                <>
                  <label htmlFor="github-repository-select">Репозиторій</label>
                  <select id="github-repository-select" value={selectedRepository} onChange={event => setSelectedRepository(event.target.value)} disabled={repositories.length === 0 || connecting}>
                    {repositories.map(repository => <option key={repository.id} value={repository.full_name}>{repository.full_name}{repository.private ? ' · приватний' : ''}</option>)}
                  </select>
                  <label htmlFor="github-branch-select">Гілка</label>
                  <div className="github-branch-select"><GitBranch size={15} /><select id="github-branch-select" value={selectedBranch} onChange={event => setSelectedBranch(event.target.value)} disabled={loadingBranches || branches.length === 0 || connecting}>
                    {branches.map(branch => <option key={branch.name} value={branch.name}>{branch.name}</option>)}
                  </select></div>
                  {loadingBranches && <p role="status">Завантаження гілок…</p>}
                  {!loadingBranches && selected && branches.length === 0 && !error && <p className="github-connection-muted">У репозиторії не знайдено доступних гілок.</p>}
                  {repositories.length === 0 && !error && <p className="github-connection-muted">Для цього GitHub-акаунта репозиторіїв не знайдено.</p>}
                </>
              )}
              {error && <p className="github-connection-error" role="alert">{error}</p>}
              <footer className="github-connection-footer">
                <button type="button" className="github-connection-secondary" onClick={onClose}>Закрити</button>
                <button type="button" className="github-connection-primary" onClick={connect} disabled={!selected || !selectedBranch || loadingRepositories || loadingBranches || connecting}>{connecting ? 'Завантаження дерева…' : alreadyImported ? 'Відкрити репозиторій' : 'Підключити'}</button>
              </footer>
            </>
          )}
          {connectedRepositories.length > 0 && (
            <section className="github-connected-list" aria-label="Додані репозиторії">
              <h3>Додані до GitNotes</h3>
              {connectedRepositories.map(repository => <div key={repository.id}><strong>{repository.owner}/{repository.name}</strong><span>{repository.selectedBranch ?? repository.defaultBranch}</span></div>)}
              <p>Зміни зберігаються локально. Коміти та перегляд/розв’язання конфліктів доступні в панелі «Зміни Git».</p>
            </section>
          )}
        </div>
      </section>
    </div>
  );
}

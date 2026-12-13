import { useEffect, useMemo, useState, type MouseEvent, type KeyboardEvent } from 'react';
import { ExternalLink, GitCommit, X } from 'lucide-react';
import { GitHubClient, type GitHubCommitSummary } from '../../infrastructure/github/github-client';
import { useModalDialog } from '../../shared/ui/use-modal-dialog';

interface Props {
  owner: string;
  repository: string;
  branch: string;
  token: string;
  onClose: () => void;
  inline?: boolean;
}

const PAGE_SIZE = 30;

export function CommitHistoryDialog({ owner, repository, branch, token, onClose, inline = false }: Props) {
  const dialogRef = useModalDialog<HTMLElement>(!inline);
  const client = useMemo(() => token ? new GitHubClient(token, owner, repository) : null, [token, owner, repository]);
  const [commits, setCommits] = useState<GitHubCommitSummary[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    if (!client) {
      setError('Авторизація GitHub відсутня. Увійдіть через GitHub ще раз.');
      setLoading(false);
      return () => { cancelled = true; };
    }
    void client.listRepositoryCommits(branch, 1)
      .then(items => {
        if (cancelled) return;
        setCommits(items);
        setPage(1);
        setHasMore(items.length === PAGE_SIZE);
      })
      .catch(cause => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'Не вдалося завантажити історію комітів.');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [client, branch]);

  const loadMore = async () => {
    if (loadingMore || !hasMore || !client) return;
    setLoadingMore(true);
    setError(null);
    try {
      const nextPage = page + 1;
      const items = await client.listRepositoryCommits(branch, nextPage);
      setCommits(current => [...current, ...items]);
      setPage(nextPage);
      setHasMore(items.length === PAGE_SIZE);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не вдалося завантажити наступну сторінку історії.');
    } finally {
      setLoadingMore(false);
    }
  };

  const closeOnBackdrop = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) onClose();
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') onClose();
  };

  const surface = (
    <section ref={dialogRef} className={`commit-history-dialog${inline ? ' commit-history-inline-surface' : ''}`}
      role={inline ? 'region' : 'dialog'} aria-modal={inline ? undefined : true}
      aria-labelledby="commit-history-title" tabIndex={-1}>
      <header className="commit-history-header">
        <div><strong id="commit-history-title">Історія комітів</strong><span>{owner}/{repository} · {branch}</span></div>
        {!inline && <button type="button" className="icon-button" aria-label="Закрити історію комітів" onClick={onClose}><X size={18} /></button>}
      </header>
      <div className="commit-history-content">
        <p className="commit-history-notice">Історія доступна лише для перегляду. Відкриття коміту не змінює локальні файли або GitHub.</p>
        {loading ? <p role="status">Завантаження історії…</p>
          : commits.length === 0 && !error ? <p className="commit-history-muted">У цій гілці ще немає комітів.</p>
            : <ol className="commit-history-list">
              {commits.map(commit => (
                <li key={commit.sha}>
                  <GitCommit size={15} aria-hidden="true" />
                  <div className="commit-history-entry">
                    <strong>{commit.message.split('\n')[0]}</strong>
                    <span>{commit.authorName}{commit.authoredAt ? ` · ${new Date(commit.authoredAt).toLocaleString('uk-UA')}` : ''}</span>
                    <code>{commit.sha.slice(0, 7)}</code>
                  </div>
                  {commit.htmlUrl && <a href={commit.htmlUrl} target="_blank" rel="noreferrer" aria-label={`Відкрити коміт ${commit.sha.slice(0, 7)} на GitHub`}><ExternalLink size={14} /></a>}
                </li>
              ))}
            </ol>}
        {error && <p className="commit-history-error" role="alert">{error}</p>}
        {hasMore && <button type="button" className="commit-history-more" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? 'Завантаження…' : 'Завантажити ще'}</button>}
      </div>
      {!inline && <footer className="commit-history-footer"><button type="button" onClick={onClose}>Закрити</button></footer>}
    </section>
  );
  return inline
    ? <div className="commit-history-inline">{surface}</div>
    : <div className="commit-history-backdrop" onMouseDown={closeOnBackdrop} onKeyDown={handleKeyDown}>{surface}</div>;
}

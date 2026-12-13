import { useEffect, useMemo, useRef, useState, type MouseEvent, type KeyboardEvent } from 'react';
import { GitCommit, X } from 'lucide-react';
import { GitHubClient, type GitHubCommitDetail, type GitHubCommitSummary } from '../../infrastructure/github/github-client';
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
  const [selectedCommitSha, setSelectedCommitSha] = useState<string | null>(null);
  const [commitDetail, setCommitDetail] = useState<GitHubCommitDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const detailRequestRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    detailRequestRef.current += 1;
    setSelectedCommitSha(null);
    setCommitDetail(null);
    setDetailLoading(false);
    setDetailError(null);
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

  const loadCommitDetail = async (commit: GitHubCommitSummary) => {
    if (!client) return;
    const requestId = ++detailRequestRef.current;
    setSelectedCommitSha(commit.sha);
    setCommitDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const detail = await client.getRepositoryCommit(commit.sha);
      if (detailRequestRef.current === requestId) setCommitDetail(detail);
    } catch (cause) {
      if (detailRequestRef.current === requestId) setDetailError(cause instanceof Error ? cause.message : 'Не вдалося завантажити зміни коміту.');
    } finally {
      if (detailRequestRef.current === requestId) setDetailLoading(false);
    }
  };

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
                  <button type="button" className="commit-history-select" aria-expanded={selectedCommitSha === commit.sha}
                    onClick={() => void loadCommitDetail(commit)}>
                    <span className="commit-history-entry">
                      <strong>{commit.message.split('\n')[0]}</strong>
                      <span>{commit.authorName}{commit.authoredAt ? ` · ${new Date(commit.authoredAt).toLocaleString('uk-UA')}` : ''}</span>
                      <code>{commit.sha.slice(0, 7)}</code>
                    </span>
                    <span className="commit-history-open-label">{selectedCommitSha === commit.sha ? 'Вибрано' : 'Показати зміни'}</span>
                  </button>
                </li>
              ))}
            </ol>}
        {error && <p className="commit-history-error" role="alert">{error}</p>}
        {selectedCommitSha && <section className="commit-history-detail" aria-label={`Зміни коміту ${selectedCommitSha.slice(0, 7)}`}>
          {detailLoading ? <p role="status">Завантаження змін коміту…</p>
            : detailError ? <p className="commit-history-error" role="alert">{detailError}</p>
              : commitDetail && <>
                <header className="commit-history-detail-header">
                  <strong>{commitDetail.message.split('\n')[0] || 'Коміт без повідомлення'}</strong>
                  <span>{commitDetail.stats.total} файлів · <span className="commit-history-added">+{commitDetail.stats.additions}</span> / <span className="commit-history-removed">−{commitDetail.stats.deletions}</span></span>
                </header>
                {commitDetail.files.map(file => <article className="commit-history-file" key={file.filename}>
                  <div className="commit-history-file-header">
                    <strong>{file.status === 'added' ? 'A' : file.status === 'removed' ? 'D' : file.status === 'renamed' ? 'R' : 'M'}</strong>
                    <span>{file.previousFilename ? `${file.previousFilename} → ${file.filename}` : file.filename}</span>
                    <small><span className="commit-history-added">+{file.additions}</span> / <span className="commit-history-removed">−{file.deletions}</span></small>
                  </div>
                  {file.patch ? <pre className="commit-history-patch">{file.patch.split('\n').map((line, index) => <span key={index} className={line.startsWith('+') && !line.startsWith('+++') ? 'added' : line.startsWith('-') && !line.startsWith('---') ? 'removed' : line.startsWith('@@') ? 'hunk' : ''}>{line}{'\n'}</span>)}</pre>
                    : <p className="commit-history-no-patch">Текстовий diff недоступний для цього файлу (бінарний файл або обмеження GitHub).</p>}
                </article>)}
              </>}
        </section>}
        {hasMore && <button type="button" className="commit-history-more" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? 'Завантаження…' : 'Завантажити ще'}</button>}
      </div>
      {!inline && <footer className="commit-history-footer"><button type="button" onClick={onClose}>Закрити</button></footer>}
    </section>
  );
  return inline
    ? <div className="commit-history-inline">{surface}</div>
    : <div className="commit-history-backdrop" onMouseDown={closeOnBackdrop} onKeyDown={handleKeyDown}>{surface}</div>;
}

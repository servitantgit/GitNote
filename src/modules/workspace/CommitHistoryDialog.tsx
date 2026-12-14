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
  refreshKey?: number;
}

const PAGE_SIZE = 30;

interface NumberedPatchLine {
  text: string;
  oldLine: number | null;
  newLine: number | null;
  kind: 'added' | 'removed' | 'context' | 'hunk' | 'meta';
}

function numberPatchLines(patch: string): NumberedPatchLine[] {
  let oldLine = 0;
  let newLine = 0;
  return patch.split('\n').map(text => {
    const hunk = text.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      return { text, oldLine: null, newLine: null, kind: 'hunk' };
    }
    if (text.startsWith('+++') || text.startsWith('---') || text.startsWith('\\')) {
      return { text, oldLine: null, newLine: null, kind: 'meta' };
    }
    if (text.startsWith('+')) return { text, oldLine: null, newLine: newLine++, kind: 'added' };
    if (text.startsWith('-')) return { text, oldLine: oldLine++, newLine: null, kind: 'removed' };
    if (oldLine > 0 || newLine > 0) return { text, oldLine: oldLine++, newLine: newLine++, kind: 'context' };
    return { text, oldLine: null, newLine: null, kind: 'meta' };
  });
}

export function CommitHistoryDialog({ owner, repository, branch, token, onClose, inline = false, refreshKey = 0 }: Props) {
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
  const detailDialogRef = useModalDialog<HTMLElement>(Boolean(selectedCommitSha));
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
  }, [client, branch, refreshKey]);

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

  const closeCommitDetail = () => {
    detailRequestRef.current += 1;
    setSelectedCommitSha(null);
    setCommitDetail(null);
    setDetailLoading(false);
    setDetailError(null);
  };

  const closeDetailOnBackdrop = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) closeCommitDetail();
  };
  const handleDetailKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      closeCommitDetail();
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
                      <span>{commit.authorName}{commit.authoredAt ? ` · ${new Date(commit.authoredAt).toLocaleString('uk-UA')}` : ''} · <code>{commit.sha.slice(0, 7)}</code></span>
                    </span>
                    <span className="commit-history-open-label">Зміни ›</span>
                  </button>
                </li>
              ))}
            </ol>}
        {error && <p className="commit-history-error" role="alert">{error}</p>}
        {hasMore && <button type="button" className="commit-history-more" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? 'Завантаження…' : 'Завантажити ще'}</button>}
      </div>
      {!inline && <footer className="commit-history-footer"><button type="button" onClick={onClose}>Закрити</button></footer>}
    </section>
  );
  const detailDialog = selectedCommitSha ? (
    <div className="commit-history-detail-backdrop" onMouseDown={closeDetailOnBackdrop} onKeyDown={handleDetailKeyDown}>
      <section ref={detailDialogRef} className="commit-history-detail-dialog" role="dialog" aria-modal="true"
        aria-labelledby="commit-history-detail-title" tabIndex={-1}>
        <header className="commit-history-detail-toolbar">
          <div>
            <strong id="commit-history-detail-title">Зміни коміту {selectedCommitSha.slice(0, 7)}</strong>
            <span>{commitDetail ? commitDetail.authorName : selectedCommitSha}</span>
          </div>
          <button type="button" className="icon-button" aria-label="Закрити перегляд змін" onClick={closeCommitDetail}><X size={18} /></button>
        </header>
        <div className="commit-history-detail-content">
          {detailLoading ? <p role="status">Завантаження змін коміту…</p>
            : detailError ? <p className="commit-history-error" role="alert">{detailError}</p>
              : commitDetail && <>
                <div className="commit-history-detail-summary">
                  <strong>{commitDetail.message.split('\n')[0] || 'Коміт без повідомлення'}</strong>
                  <span>{commitDetail.stats.total} файлів · <span className="commit-history-added">+{commitDetail.stats.additions}</span> / <span className="commit-history-removed">−{commitDetail.stats.deletions}</span></span>
                </div>
                {commitDetail.files.map(file => <article className="commit-history-file" key={file.filename}>
                  <div className="commit-history-file-header">
                    <strong>{file.status === 'added' ? 'A' : file.status === 'removed' ? 'D' : file.status === 'renamed' ? 'R' : 'M'}</strong>
                    <span>{file.previousFilename ? `${file.previousFilename} → ${file.filename}` : file.filename}</span>
                    <small><span className="commit-history-added">+{file.additions}</span> / <span className="commit-history-removed">−{file.deletions}</span></small>
                  </div>
                  {file.patch ? <div className="commit-history-patch" role="region" aria-label={`Diff файлу ${file.filename}`}>
                    {numberPatchLines(file.patch).map((line, index) => <div key={index} className={`commit-history-diff-line ${line.kind}`}>
                      <span className="commit-history-line-number">{line.oldLine ?? ''}</span>
                      <span className="commit-history-line-number">{line.newLine ?? ''}</span>
                      <code>{line.text || ' '}</code>
                    </div>)}
                  </div> : <p className="commit-history-no-patch">Текстовий diff недоступний для цього файлу (бінарний файл або обмеження GitHub).</p>}
                </article>)}
              </>}
        </div>
        <footer className="commit-history-detail-footer">
          <button type="button" onClick={closeCommitDetail}>Закрити</button>
        </footer>
      </section>
    </div>
  ) : null;

  return inline
    ? <><div className="commit-history-inline">{surface}</div>{detailDialog}</>
    : <><div className="commit-history-backdrop" onMouseDown={closeOnBackdrop} onKeyDown={handleKeyDown}>{surface}</div>{detailDialog}</>;
}

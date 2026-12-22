import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Search, X, FileText, RefreshCw } from 'lucide-react';
import type { DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceFileNode } from '../../core/domain/workspace-file-system';
import { searchWorkspaceDocuments, type RemoteSearchSource, type WorkspaceSearchReport, type WorkspaceSearchResult } from './search-service';
import { humanizeUserErrorMessage } from '../../shared/user-error';
import './search.css';

interface Props {
  repositoryId: string;
  notes: DocumentRecord[];
  fileNodes?: WorkspaceFileNode[];
  loadRemoteSource?: () => Promise<RemoteSearchSource | null>;
  onClose: () => void;
  onOpenResult: (result: WorkspaceSearchResult) => void;
}

export function SearchDialog({ repositoryId, notes, fileNodes = [], loadRemoteSource, onClose, onOpenResult }: Props) {
  const [query, setQuery] = useState('');
  const [report, setReport] = useState<WorkspaceSearchReport | null>(null);
  const [searching, setSearching] = useState(false);
  const [progress, setProgress] = useState({ completed: 0, total: 0, currentTitle: '' });
  const [error, setError] = useState<string | null>(null);

  const searchSequenceRef = useRef(0);

  const runSearchTerm = async (term: string, forceRemoteRefresh = false) => {
    const sequence = ++searchSequenceRef.current;
    setSearching(true);
    setError(null);
    setProgress({ completed: 0, total: 0, currentTitle: '' });
    try {
      const remote = loadRemoteSource ? await loadRemoteSource().catch(() => null) : null;
      const next = await searchWorkspaceDocuments(repositoryId, notes, term, progressUpdate => {
        if (searchSequenceRef.current === sequence) setProgress(progressUpdate);
      }, fileNodes, remote, { forceRemoteRefresh });
      if (searchSequenceRef.current === sequence) setReport(next);
    } catch (cause) {
      if (searchSequenceRef.current === sequence) {
        setError(humanizeUserErrorMessage(cause instanceof Error ? cause.message : String(cause)));
      }
    } finally {
      if (searchSequenceRef.current === sequence) setSearching(false);
    }
  };

  // Live search: people expect results while typing, not after Enter.
  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      searchSequenceRef.current += 1;
      setSearching(false);
      if (!term) setReport(null);
      return;
    }
    const timer = window.setTimeout(() => { void runSearchTerm(term); }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const runSearch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const term = query.trim();
    if (!term) return;
    await runSearchTerm(term);
  };

  return (
    <div className="workspace-search-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }} onKeyDown={event => { if (event.key === 'Escape') onClose(); }}>
      <section className="workspace-search-dialog" role="dialog" aria-modal="true" aria-labelledby="workspace-search-title">
        <header className="workspace-search-header">
          <div><Search size={18} /><h2 id="workspace-search-title">Пошук у робочому просторі</h2></div>
          <button type="button" className="icon-button" aria-label="Закрити пошук" onClick={onClose}><X size={18} /></button>
        </header>
        <form className="workspace-search-form" onSubmit={runSearch}>
          <input
            autoFocus
            type="search"
            aria-label="Пошуковий запит"
            placeholder="Почніть вводити — пошук працює одразу…"
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
          <button type="submit" disabled={!query.trim() || searching}>
            <Search size={15} />Знайти
          </button>
          {loadRemoteSource && (
            <button type="button" disabled={searching}
              title="Перечитати файли з GitHub і перебудувати пошуковий індекс"
              onClick={() => { const term = query.trim(); if (term) void runSearchTerm(term, true); }}>
              <RefreshCw size={15} />Оновити індекс
            </button>
          )}
        </form>
        <div className="workspace-search-body" aria-live="polite">
          {searching && (
            <div className="workspace-search-status" role="status">
              <span className="workspace-search-spinner" />
              <span>Перевірено {progress.completed} із {progress.total || '…'} документів{progress.currentTitle ? ': ' + progress.currentTitle : ''}</span>
            </div>
          )}
          {error && <p className="workspace-search-error" role="alert">{error}</p>}
          {report && (
            <>
              <div className="workspace-search-summary">Знайдено: {report.results.length} {report.results.length === 1 ? 'документ' : 'документів'}</div>
              {report.results.length > 0 && (
                <ul className="workspace-search-results">
                  {report.results.map(result => (
                    <li key={result.documentType + ':' + result.documentId}>
                      <button type="button" onClick={() => onOpenResult(result)}>
                        <span className="workspace-search-result-icon"><FileText size={17} /></span>
                        <span className="workspace-search-result-main">
                          <strong>{result.title}</strong>
                          {result.path && <small>{result.path}</small>}
                          <span>{result.snippet}</span>
                        </span>
                        {result.matchKind === 'similar'
                          ? <span className="workspace-search-match-kind">Схожий збіг</span>
                          : <span className="workspace-search-match-count">{result.matchCount}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {report.results.length === 0 && <p className="workspace-search-empty">Збігів не знайдено.</p>}
              {report.results.some(result => result.matchKind === 'similar') && <p className="workspace-search-note">Точних збігів не знайдено. Показано результати за префіксом або близьким написанням слів.</p>}
              {report.skippedPdfCount > 0 && <p className="workspace-search-note">PDF-файли пропущено ({report.skippedPdfCount}): поточний браузерний переглядач не надає текст документа для індексації. OCR не виконується.</p>}
              {report.errors.length > 0 && <p className="workspace-search-note">Не вдалося прочитати {report.errors.length} документів. {report.errors.slice(0, 3).join('; ')}</p>}
              <p className="workspace-search-note">Пошук охоплює документи лише поточного робочого простору. Незбережені зміни Office-файлів не включаються.</p>
            </>
          )}
          {!searching && !report && !error && <p className="workspace-search-empty">Почніть вводити назву або текст — результати з’являться самі.</p>}
        </div>
      </section>
    </div>
  );
}

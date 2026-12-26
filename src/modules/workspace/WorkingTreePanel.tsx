import { useEffect, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { ArrowRightLeft, FilePlus2, Pencil, Trash2, X } from 'lucide-react';
import type { WorkingTreeChange } from '../../core/domain/working-tree';
import type { RemoteConflictResolution, RemoteRepositoryChange } from '../../core/domain/remote-repository';
import { useModalDialog } from '../../shared/ui/use-modal-dialog';
import { unifiedDiff } from './text-diff';
import { classifySensitiveWorkspacePath } from '../../core/domain/sensitive-path';
import { isWorkspaceSystemFile } from '../../core/domain/workspace-file-system';
import './working-tree.css';

interface Props {
  changes: WorkingTreeChange[];
  /** Open documents with viewer edits not yet saved locally; not in changes yet. */
  unsavedDocuments?: Array<{ id: string; path: string }>;
  onSaveUnsavedDocument?: (documentId: string) => void;
  /** Badge count including unsaved documents not already counted in changes. */
  changeCount?: number;
  loading?: boolean;
  error?: string | null;
  notice?: string | null;
  committing?: boolean;
  onCommit?: () => void;
  onShowHistory?: () => void;
  remoteChanges?: RemoteRepositoryChange[];
  remoteHeadChanged?: boolean;
  remoteChecked?: boolean;
  remoteChecking?: boolean;
  remoteError?: string | null;
  onCheckRemote?: () => void;
  onRefreshRemote?: () => void;
  onResolveRemoteChange?: (change: RemoteRepositoryChange, resolution: RemoteConflictResolution) => void;
  resolvingRemoteChangeId?: string | null;
  onLoadDiff?: (change: WorkingTreeChange) => Promise<{ before: string; after: string } | { binary: true }>;
  onLoadConflictDiff?: (change: RemoteRepositoryChange) => Promise<{ local: string; remote: string } | { binary: true }>;
  onDiscardChange?: (change: WorkingTreeChange) => void;
  discardingChangeId?: string | null;
}

function changeLabel(change: WorkingTreeChange): string {
  if (change.kind === 'added') return 'Додано';
  if (change.kind === 'modified') return 'Змінено';
  if (change.kind === 'deleted') return 'Видалено';
  return change.modifiedAfterRename ? 'Переміщено та змінено' : 'Перейменовано';
}

interface CommitPreviewProps {
  changes: WorkingTreeChange[];
  onClose: () => void;
}

function CommitPreviewDialog({ changes, onClose }: CommitPreviewProps) {
  const dialogRef = useModalDialog<HTMLElement>();
  const closeOnBackdrop = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) onClose();
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') onClose();
  };

  return (
    <div className="commit-preview-backdrop" onMouseDown={closeOnBackdrop} onKeyDown={handleKeyDown}>
      <section ref={dialogRef} className="commit-preview-dialog" role="dialog" aria-modal="true"
        aria-labelledby="commit-preview-title" tabIndex={-1}>
        <header className="commit-preview-header">
          <div>
            <strong id="commit-preview-title">Попередній перегляд коміту</strong>
            <span>{changes.length} {changes.length === 1 ? 'зміна' : 'змін'}</span>
          </div>
          <button type="button" className="icon-button" aria-label="Закрити вікно" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="commit-preview-content">
          <p className="commit-preview-notice">Ці операції увійдуть до одного коміту. Це лише перегляд: GitHub і віддалений репозиторій не змінюються.</p>
          <ul className="commit-preview-list">
            {changes.map(change => (
              <li key={change.id} className={`commit-preview-item ${change.kind}`}>
                <span className="commit-preview-status">
                  {change.kind === 'added' ? <FilePlus2 size={15} />
                    : change.kind === 'modified' ? <Pencil size={15} />
                      : change.kind === 'deleted' ? <Trash2 size={15} />
                        : <ArrowRightLeft size={15} />}
                </span>
                <span className="commit-preview-entry">
                  <strong>{change.kind === 'added' ? 'Додати'
                    : change.kind === 'modified' ? 'Оновити'
                      : change.kind === 'deleted' ? 'Видалити' : 'Перемістити'}</strong>
                  {change.kind === 'renamed' && change.previousPath ? (
                    <span className="commit-preview-move">
                      <span title={change.previousPath}>{change.previousPath}</span>
                      <span aria-hidden="true">→</span>
                      <span title={change.path}>{change.path}</span>
                    </span>
                  ) : <span className="commit-preview-path" title={change.path}>{change.path}</span>}
                  {change.kind === 'renamed' && (
                    <span className="commit-preview-detail">
                      {change.modifiedAfterRename ? 'Новий вміст буде записано за новим шляхом' : 'Буде використано наявний Git blob'}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <footer className="commit-preview-footer">
          <button type="button" className="secondary" onClick={onClose}>Закрити</button>
        </footer>
      </section>
    </div>
  );
}

function ChangeDiffDialog({ change, onLoadDiff, onClose }: { change: WorkingTreeChange; onLoadDiff: NonNullable<Props['onLoadDiff']>; onClose: () => void }) {
  const dialogRef = useModalDialog<HTMLElement>();
  const [state, setState] = useState<'loading' | 'binary' | 'error' | { before: string; after: string }>('loading');
  useEffect(() => { let live = true; onLoadDiff(change).then(r => { if (live) setState('binary' in r ? 'binary' : r); }).catch(() => { if (live) setState('error'); }); return () => { live = false; }; }, [change, onLoadDiff]);
  return (
    <div className="commit-preview-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={e => { if (e.key === 'Escape') onClose(); }}>
      <section ref={dialogRef} className="commit-preview-dialog" role="dialog" aria-modal="true" aria-label={`Diff файлу ${change.path}`} tabIndex={-1}>
        <header className="commit-preview-header">
          <div><strong>{change.path}</strong><span>{changeLabel(change)} · diff до коміту</span></div>
          <button type="button" className="icon-button" aria-label="Закрити вікно" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="commit-preview-content">
          {state === 'loading' ? <p className="commit-preview-notice">Завантаження diff…</p>
            : state === 'binary' ? <p className="commit-preview-notice">Бінарний файл: текстовий diff недоступний.</p>
            : state === 'error' ? <p className="commit-preview-notice">Не вдалося завантажити базову версію з GitHub.</p>
            : state.before === state.after ? <p className="commit-preview-notice">Вміст не змінився (тільки шлях).</p>
            : <div className="commit-history-patch" role="region" aria-label={`Diff файлу ${change.path}`}>
                {unifiedDiff(state.before, state.after).map((line, index) => (
                  <div key={index} className={`commit-history-diff-line ${line.kind}`}>
                    <span>{line.oldLine ?? ''}</span><span>{line.newLine ?? ''}</span><code>{line.text}</code>
                  </div>))}
              </div>}
        </div>
        <footer className="commit-preview-footer"><button type="button" className="secondary" onClick={onClose}>Закрити</button></footer>
      </section>
    </div>
  );
}


function ConflictDiffDialog({ change, onLoadConflictDiff, onResolve, onClose }: {
  change: RemoteRepositoryChange;
  onLoadConflictDiff: NonNullable<Props['onLoadConflictDiff']>;
  onResolve?: Props['onResolveRemoteChange'];
  onClose: () => void;
}) {
  const dialogRef = useModalDialog<HTMLElement>();
  const [state, setState] = useState<'loading' | 'binary' | 'error' | { local: string; remote: string }>('loading');
  useEffect(() => { let live = true; onLoadConflictDiff(change).then(r => { if (live) setState('binary' in r ? 'binary' : r); }).catch(() => { if (live) setState('error'); }); return () => { live = false; }; }, [change, onLoadConflictDiff]);
  const resolve = (resolution: RemoteConflictResolution) => { onClose(); onResolve?.(change, resolution); };
  return (
    <div className="commit-preview-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
      onKeyDown={e => { if (e.key === 'Escape') onClose(); }}>
      <section ref={dialogRef} className="commit-preview-dialog" role="dialog" aria-modal="true" aria-label={`Конфлікт файлу ${change.path}`} tabIndex={-1}>
        <header className="commit-preview-header">
          <div><strong>{change.path}</strong><span>Конфлікт: ваша версія проти версії на GitHub</span></div>
          <button type="button" className="icon-button" aria-label="Закрити вікно" onClick={onClose}><X size={18} /></button>
        </header>
        <div className="commit-preview-content">
          <p className="commit-preview-notice">Файл змінено і у вас, і на GitHub. Червоні рядки є тільки у <strong>версії на GitHub</strong>, зелені — тільки у <strong>вашій версії</strong>.</p>
          {state === 'loading' ? <p className="commit-preview-notice">Завантаження обох версій…</p>
            : state === 'binary' ? <p className="commit-preview-notice">Бінарний файл: текстовий diff недоступний. Оберіть версію за назвою й часом змін.</p>
            : state === 'error' ? <p className="commit-preview-notice">Не вдалося завантажити версію з GitHub. Перевірте з’єднання і спробуйте ще раз.</p>
            : state.local === state.remote ? <p className="commit-preview-notice">Вміст обох версій однаковий.</p>
            : <div className="commit-history-patch" role="region" aria-label={`Diff конфлікту ${change.path}`}>
                <div className="commit-history-diff-line hunk"><span /><span /><code>--- Версія на GitHub</code></div>
                <div className="commit-history-diff-line hunk"><span /><span /><code>+++ Ваша версія</code></div>
                {unifiedDiff(state.remote, state.local).map((line, index) => (
                  <div key={index} className={`commit-history-diff-line ${line.kind}`}>
                    <span>{line.oldLine ?? ''}</span><span>{line.newLine ?? ''}</span><code>{line.text}</code>
                  </div>))}
              </div>}
          <p className="commit-preview-notice"><strong>Залишити вашу версію</strong> — зміни з GitHub для цього файлу буде відкинуто, ваш текст лишиться і його можна буде зберегти на GitHub. <strong>Прийняти версію GitHub</strong> — ваш текст цього файлу буде замінено і втрачено назавжди.</p>
        </div>
        <footer className="commit-preview-footer">
          <button type="button" className="secondary" onClick={onClose}>Скасувати</button>
          {onResolve && <>
            <button type="button" className="secondary" onClick={() => resolve('keep-local')}>Залишити вашу версію</button>
            <button type="button" className="secondary" onClick={() => resolve('take-remote')}>{change.kind === 'deleted' ? 'Видалити вашу версію' : 'Прийняти версію GitHub'}</button>
          </>}
        </footer>
      </section>
    </div>
  );
}

export function WorkingTreePanel({ changes, unsavedDocuments = [], onSaveUnsavedDocument, changeCount, loading = false, error = null, notice = null, committing = false, onCommit, onShowHistory, remoteChanges = [], remoteHeadChanged = false, remoteChecked = false, remoteChecking = false, remoteError = null, onCheckRemote, onRefreshRemote, onResolveRemoteChange, resolvingRemoteChangeId = null, onLoadDiff, onLoadConflictDiff, onDiscardChange, discardingChangeId = null }: Props) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [diffChange, setDiffChange] = useState<WorkingTreeChange | null>(null);
  const [conflictChange, setConflictChange] = useState<RemoteRepositoryChange | null>(null);
  const added = changes.filter(change => change.kind === 'added').length;
  const modified = changes.filter(change => change.kind === 'modified' || (change.kind === 'renamed' && change.modifiedAfterRename)).length;
  const deleted = changes.filter(change => change.kind === 'deleted').length;
  const renamed = changes.filter(change => change.kind === 'renamed').length;
  const totalCount = changeCount ?? changes.length;

  return (
    <>
      <section className="working-tree-panel" aria-label="Git Working Tree" data-testid="working-tree-panel">
        <div className="working-tree-heading">
          <strong>Зміни, ще не збережені на GitHub</strong>
          <div className="working-tree-actions">
            {onShowHistory && <button type="button" className="working-tree-preview-button" disabled={committing} onClick={onShowHistory}>Історія</button>}
            {onCheckRemote && <button type="button" className="working-tree-preview-button" disabled={remoteChecking || committing} onClick={onCheckRemote}>{remoteChecking ? 'Перевірка…' : 'Перевірити GitHub'}</button>}
            {onRefreshRemote && (remoteChanges.some(change => !change.conflictsWithLocal) || (remoteHeadChanged && remoteChanges.length === 0)) && <button type="button" className="working-tree-preview-button" disabled={remoteChecking || committing} onClick={onRefreshRemote}>{remoteChecking ? 'Оновлення…' : 'Оновити без конфліктів'}</button>}
            <span className={totalCount ? 'working-tree-count has-changes' : 'working-tree-count'} aria-label={`Кількість змін: ${totalCount}`}>{totalCount}</span>
            {changes.length > 0 && <>
              <button type="button" className="working-tree-preview-button" onClick={() => setPreviewOpen(true)}>Попередній перегляд коміту</button>
              <button type="button" className="working-tree-commit-button" disabled={committing || loading || !onCommit}
                onClick={onCommit}>{committing ? 'Збереження на GitHub…' : 'Зберегти всі зміни на GitHub'}</button>
            </>}
          </div>
        </div>
        {changes.length > 0 && <p className="working-tree-message">Ці зміни ще НЕ на GitHub. Вони зберігаються лише в цьому браузері, доки ви не натиснете «Зберегти всі зміни на GitHub».</p>}
        {unsavedDocuments.length > 0 && (
          <ul className="working-tree-list" aria-label="Незбережені відкриті документи">
            {unsavedDocuments.map(document => (
              <li key={document.id} className="working-tree-item modified">
                <span className="working-tree-entry">
                  <span className="working-tree-label">Відкритий документ має незбережені зміни</span>
                  <span className="working-tree-path" title={document.path}>{document.path}</span>
                  {onSaveUnsavedDocument && (
                    <button type="button" className="working-tree-discard-button"
                      aria-label={`Зберегти на GitHub ${document.path}`}
                      title="Зберегти цей документ локально й окремим комітом на GitHub; інші зміни ще не будуть збережені"
                      disabled={committing}
                      onClick={() => onSaveUnsavedDocument(document.id)}>
                      Зберегти на GitHub
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        {notice && <p className="working-tree-message" role="status">{notice}</p>}
        {error ? <p className="working-tree-message error" role="status">{error}</p>
          : loading ? <p className="working-tree-message" role="status">Оновлення списку…</p>
            : changes.length === 0 && unsavedDocuments.length === 0 ? <p className="working-tree-message">Усе збережено на GitHub</p>
              : changes.length === 0 ? null : <>
                <div className="working-tree-summary" aria-label="Підсумок змін">
                  {added > 0 && <span className="added">+{added}</span>}
                  {modified > 0 && <span className="modified">~{modified}</span>}
                  {renamed > 0 && <span className="renamed">↔{renamed}</span>}
                  {deleted > 0 && <span className="deleted">−{deleted}</span>}
                </div>
                <ul className="working-tree-list">
                  {changes.map(change => (
                    <li key={change.id} className={`working-tree-item ${change.kind}`}>
                      <span className="working-tree-icon" aria-hidden="true">
                        {change.kind === 'added' ? <FilePlus2 size={13} />
                          : change.kind === 'modified' ? <Pencil size={13} />
                            : change.kind === 'deleted' ? <Trash2 size={13} />
                              : <ArrowRightLeft size={13} />}
                      </span>
                      <span className="working-tree-entry">
                        {onLoadDiff ? (
                          <button type="button" className="working-tree-diff-button"
                            aria-label={`Показати diff до коміту ${change.path}`}
                            title="Показати diff до коміту"
                            onClick={() => setDiffChange(change)}>
                            <span className="working-tree-label">{changeLabel(change)}</span>
                            {change.kind === 'renamed' && change.previousPath && <span className="working-tree-old-path" title={change.previousPath}>{change.previousPath} →</span>}
                            <span className="working-tree-path" title={change.path}>{change.path}</span>
                          </button>
                        ) : <>
                          <span className="working-tree-label">{changeLabel(change)}</span>
                          {change.kind === 'renamed' && change.previousPath && <span className="working-tree-old-path" title={change.previousPath}>{change.previousPath} →</span>}
                          <span className="working-tree-path" title={change.path}>{change.path}</span>
                        </>}
                        {isWorkspaceSystemFile(change.path) && (
                          <span className="remote-conflict-label">службовий файл порожньої папки</span>
                        )}
                        {change.kind !== 'deleted' && (classifySensitiveWorkspacePath(change.path)
                          || (change.previousPath ? classifySensitiveWorkspacePath(change.previousPath) : null)) && (
                          <span className="remote-conflict-label">Схоже на секрети</span>
                        )}
                        {onDiscardChange && <button type="button" className="working-tree-discard-button"
                          aria-label={`Скасувати зміну ${change.path}`}
                          disabled={committing || Boolean(discardingChangeId)}
                          onClick={() => onDiscardChange(change)}>
                          {discardingChangeId === change.id ? 'Скасування…' : 'Скасувати зміну'}
                        </button>}
                      </span>
                    </li>
                  ))}
                </ul>
              </>}
        {remoteError && <p className="working-tree-message error" role="alert">{remoteError}</p>}
        {remoteChecked && (
          <section className="remote-changes" aria-label="Зміни на GitHub" data-testid="remote-changes">
            <div className="remote-changes-heading">
              <strong>Віддалені зміни</strong>
              <span className={remoteChanges.length ? 'working-tree-count has-changes' : 'working-tree-count'}>{remoteChanges.length}</span>
            </div>
            <p className="working-tree-message">Перевірка лише читає GitHub. Локальні файли не перезаписуються.</p>
            {remoteHeadChanged && remoteChanges.length === 0 && <p className="working-tree-message">Гілка має новий коміт, але склад файлів не змінився.</p>}
            {!remoteHeadChanged && remoteChanges.length === 0 && <p className="working-tree-message">Віддалені файли відповідають останньому імпортованому знімку.</p>}
            {remoteChanges.length > 0 && (
              <ul className="working-tree-list">
                {remoteChanges.map(change => (
                  <li key={change.id} className={`working-tree-item remote-${change.kind}`}>
                    <span className="working-tree-icon" aria-hidden="true">
                      {change.kind === 'added' ? <FilePlus2 size={13} /> : change.kind === 'modified' ? <Pencil size={13} /> : <Trash2 size={13} />}
                    </span>
                    <span className="working-tree-entry">
                      <span className="working-tree-label">{change.kind === 'added' ? 'Додано на GitHub' : change.kind === 'modified' ? 'Змінено на GitHub' : 'Видалено на GitHub'}</span>
                      <span className="working-tree-path" title={change.path}>{change.path}</span>
                      {change.conflictsWithLocal && <>
                        <span className="remote-conflict-label">Конфлікт із локальними змінами</span>
                        {onResolveRemoteChange && <span className="remote-conflict-actions">
                          {onLoadConflictDiff && <button type="button" className="remote-conflict-keep" aria-label={`Порівняти версії ${change.path}`}
                            disabled={remoteChecking || committing || Boolean(resolvingRemoteChangeId)}
                            onClick={() => setConflictChange(change)}>Порівняти версії</button>}
                          <button type="button" className="remote-conflict-keep" aria-label={`Залишити локальну версію ${change.path}`}
                            disabled={remoteChecking || committing || Boolean(resolvingRemoteChangeId)}
                            onClick={() => onResolveRemoteChange(change, 'keep-local')}>
                            {resolvingRemoteChangeId === change.id ? 'Обробка…' : 'Залишити локальну'}
                          </button>
                          <button type="button" className="remote-conflict-take" aria-label={`Прийняти версію GitHub ${change.path}`}
                            disabled={remoteChecking || committing || Boolean(resolvingRemoteChangeId)}
                            onClick={() => onResolveRemoteChange(change, 'take-remote')}>
                            {resolvingRemoteChangeId === change.id ? 'Обробка…' : 'Прийняти GitHub'}
                          </button>
                        </span>}
                      </>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </section>
      {previewOpen && <CommitPreviewDialog changes={changes} onClose={() => setPreviewOpen(false)} />}
      {diffChange && onLoadDiff && <ChangeDiffDialog change={diffChange} onLoadDiff={onLoadDiff} onClose={() => setDiffChange(null)} />}
      {conflictChange && onLoadConflictDiff && <ConflictDiffDialog change={conflictChange} onLoadConflictDiff={onLoadConflictDiff} onResolve={onResolveRemoteChange} onClose={() => setConflictChange(null)} />}
    </>
  );
}

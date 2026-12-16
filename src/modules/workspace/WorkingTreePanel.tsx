import { useState, type KeyboardEvent, type MouseEvent } from 'react';
import { ArrowRightLeft, FilePlus2, Pencil, Trash2, X } from 'lucide-react';
import type { WorkingTreeChange } from '../../core/domain/working-tree';
import type { RemoteConflictResolution, RemoteRepositoryChange } from '../../core/domain/remote-repository';
import { useModalDialog } from '../../shared/ui/use-modal-dialog';
import './working-tree.css';

interface Props {
  changes: WorkingTreeChange[];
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

export function WorkingTreePanel({ changes, loading = false, error = null, notice = null, committing = false, onCommit, onShowHistory, remoteChanges = [], remoteHeadChanged = false, remoteChecked = false, remoteChecking = false, remoteError = null, onCheckRemote, onRefreshRemote, onResolveRemoteChange, resolvingRemoteChangeId = null }: Props) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const added = changes.filter(change => change.kind === 'added').length;
  const modified = changes.filter(change => change.kind === 'modified' || (change.kind === 'renamed' && change.modifiedAfterRename)).length;
  const deleted = changes.filter(change => change.kind === 'deleted').length;
  const renamed = changes.filter(change => change.kind === 'renamed').length;

  return (
    <>
      <section className="working-tree-panel" aria-label="Git Working Tree" data-testid="working-tree-panel">
        <div className="working-tree-heading">
          <strong>Зміни Git</strong>
          <div className="working-tree-actions">
            {onShowHistory && <button type="button" className="working-tree-preview-button" disabled={committing} onClick={onShowHistory}>Історія</button>}
            {onCheckRemote && <button type="button" className="working-tree-preview-button" disabled={remoteChecking || committing} onClick={onCheckRemote}>{remoteChecking ? 'Перевірка…' : 'Перевірити GitHub'}</button>}
            {onRefreshRemote && (remoteChanges.some(change => !change.conflictsWithLocal) || (remoteHeadChanged && remoteChanges.length === 0)) && <button type="button" className="working-tree-preview-button" disabled={remoteChecking || committing} onClick={onRefreshRemote}>{remoteChecking ? 'Оновлення…' : 'Оновити без конфліктів'}</button>}
            <span className={changes.length ? 'working-tree-count has-changes' : 'working-tree-count'} aria-label={`Кількість змін: ${changes.length}`}>{changes.length}</span>
            {changes.length > 0 && <>
              <button type="button" className="working-tree-preview-button" onClick={() => setPreviewOpen(true)}>Попередній перегляд коміту</button>
              <button type="button" className="working-tree-commit-button" disabled={committing || loading || !onCommit}
                onClick={onCommit}>{committing ? 'Створення…' : 'Коміт'}</button>
            </>}
          </div>
        </div>
        {notice && <p className="working-tree-message" role="status">{notice}</p>}
        {error ? <p className="working-tree-message error" role="status">{error}</p>
          : loading ? <p className="working-tree-message" role="status">Оновлення списку…</p>
            : changes.length === 0 ? <p className="working-tree-message">Немає локальних змін</p>
              : <>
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
                        <span className="working-tree-label">{changeLabel(change)}</span>
                        {change.kind === 'renamed' && change.previousPath && <span className="working-tree-old-path" title={change.previousPath}>{change.previousPath} →</span>}
                        <span className="working-tree-path" title={change.path}>{change.path}</span>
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
    </>
  );
}

import { ArrowRightLeft, FilePlus2, Pencil, Trash2 } from 'lucide-react';
import type { WorkingTreeChange } from '../../core/domain/working-tree';
import './working-tree.css';

interface Props {
  changes: WorkingTreeChange[];
  loading?: boolean;
  error?: string | null;
}

function changeLabel(change: WorkingTreeChange): string {
  if (change.kind === 'added') return 'Додано';
  if (change.kind === 'modified') return 'Змінено';
  if (change.kind === 'deleted') return 'Видалено';
  return change.modifiedAfterRename ? 'Переміщено та змінено' : 'Перейменовано';
}

export function WorkingTreePanel({ changes, loading = false, error = null }: Props) {
  const added = changes.filter(change => change.kind === 'added').length;
  const modified = changes.filter(change => change.kind === 'modified' || (change.kind === 'renamed' && change.modifiedAfterRename)).length;
  const deleted = changes.filter(change => change.kind === 'deleted').length;
  const renamed = changes.filter(change => change.kind === 'renamed').length;

  return (
    <section className="working-tree-panel" aria-label="Git Working Tree" data-testid="working-tree-panel">
      <div className="working-tree-heading">
        <strong>Зміни Git</strong>
        <span className={changes.length ? 'working-tree-count has-changes' : 'working-tree-count'} aria-label={`Кількість змін: ${changes.length}`}>{changes.length}</span>
      </div>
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
    </section>
  );
}

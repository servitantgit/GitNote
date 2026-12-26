import { useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { Check, Folder, FolderInput, FolderOpen, Search, X } from 'lucide-react';
import { findWorkspaceNameCollision, workspaceNameCollisionKey, type WorkspaceFileNode } from '../../core/domain/workspace-file-system';
import { useModalDialog } from '../../shared/ui/use-modal-dialog';
import './workspace-move-dialog.css';

export interface MoveDestinationFolder {
  path: string;
  name: string;
  depth: number;
}

interface Props {
  node: WorkspaceFileNode;
  nodes?: WorkspaceFileNode[];
  /** Every workspace node, so occupied destinations can be disabled with a reason. */
  allNodes?: WorkspaceFileNode[];
  folders: MoveDestinationFolder[];
  returnFocusTo: HTMLElement | null;
  onCancel: () => void;
  onConfirm: (targetParentPath: string) => void;
}

interface DestinationOption extends MoveDestinationFolder {
  disabledReason: string | null;
}

export function MoveDestinationDialog({ node, nodes, allNodes, folders, returnFocusTo, onCancel, onConfirm }: Props) {
  const movingNodes = nodes?.length ? nodes : [node];
  const dialogRef = useModalDialog<HTMLElement>(true, returnFocusTo);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [selectedPath, setSelectedPath] = useState<string | null>(null);

  const options = useMemo<DestinationOption[]>(() => {
    const movingIds = new Set(movingNodes.map(item => item.id));
    const duplicateRoot = movingNodes.find((item, index) =>
      movingNodes.some((other, otherIndex) => otherIndex < index
        && workspaceNameCollisionKey(other.name) === workspaceNameCollisionKey(item.name)));
    return [
      { path: '', name: 'Корінь робочого простору', depth: 0 },
      ...folders,
    ].map(option => {
      let disabledReason: string | null = null;
      if (movingNodes.every(item => item.parentPath === option.path)) disabledReason = 'Поточна папка';
      else if (movingNodes.some(item => item.kind === 'folder' && option.path === item.path)) disabledReason = 'Не можна перемістити папку в себе';
      else if (movingNodes.some(item => item.kind === 'folder' && option.path.startsWith(`${item.path}/`))) disabledReason = 'Не можна перемістити папку у власну підпапку';
      else if (duplicateRoot) disabledReason = `Серед вибраних повторюється назва «${duplicateRoot.name}»`;
      else if (allNodes) {
        const occupied = movingNodes
          .map(item => findWorkspaceNameCollision(
            item.name,
            allNodes
              .filter(candidate => candidate.parentPath === option.path && !movingIds.has(candidate.id))
              .map(candidate => candidate.name),
          ))
          .find(Boolean);
        if (occupied) disabledReason = `У цій папці вже є «${occupied}»`;
      }
      return { ...option, disabledReason };
    });
  }, [allNodes, folders, movingNodes]);

  const normalizedQuery = query.trim().toLocaleLowerCase('uk');
  const visibleOptions = normalizedQuery
    ? options.filter(option => option.name.toLocaleLowerCase('uk').includes(normalizedQuery)
      || option.path.toLocaleLowerCase('uk').includes(normalizedQuery))
    : options;
  const enabledVisible = visibleOptions.filter(option => !option.disabledReason);
  const tabbablePath = selectedPath !== null && enabledVisible.some(option => option.path === selectedPath)
    ? selectedPath
    : enabledVisible[0]?.path;
  const finalPath = selectedPath === null ? null : movingNodes.length > 1 ? `${selectedPath || 'Корінь робочого простору'} (${movingNodes.length} елементів)` : selectedPath ? `${selectedPath}/${node.name}` : node.name;

  const focusOption = (path: string) => {
    listRef.current?.querySelector<HTMLElement>(`[data-move-path="${CSS.escape(path)}"]`)?.focus();
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' && enabledVisible[0]) {
      event.preventDefault();
      focusOption(enabledVisible[0].path);
    } else if (event.key === 'Enter' && enabledVisible[0]) {
      event.preventDefault();
      setSelectedPath(enabledVisible[0].path);
    }
  };

  const handleOptionKeyDown = (event: KeyboardEvent<HTMLButtonElement>, option: DestinationOption) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = enabledVisible.findIndex(candidate => candidate.path === option.path);
    const next = event.key === 'Home'
      ? enabledVisible[0]
      : event.key === 'End'
        ? enabledVisible[enabledVisible.length - 1]
        : enabledVisible[index + (event.key === 'ArrowDown' ? 1 : -1)];
    if (next) focusOption(next.path);
  };

  const closeOnBackdrop = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) onCancel();
  };

  return createPortal(
    <div
      className="move-destination-backdrop"
      onMouseDown={closeOnBackdrop}
      onKeyDown={event => { if (event.key === 'Escape') onCancel(); }}
    >
      <section
        ref={dialogRef}
        className="move-destination-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="move-destination-title"
        tabIndex={-1}
      >
        <header className="move-destination-header">
          <div>
            <FolderInput size={18} aria-hidden="true" />
            <div>
              <h2 id="move-destination-title">{movingNodes.length > 1 ? `Перемістити вибрані елементи (${movingNodes.length})` : `Перемістити «${node.name}»`}</h2>
              <p>{movingNodes.length > 1 ? 'Оберіть одну папку для всієї групи.' : <>Поточне розташування: <span>{node.parentPath || 'Корінь робочого простору'}</span></>}</p>
            </div>
          </div>
          <button type="button" className="icon-button" aria-label="Закрити діалог" onClick={onCancel}>
            <X size={18} />
          </button>
        </header>

        <div className="move-destination-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            data-modal-autofocus
            aria-label="Пошук папки призначення"
            placeholder="Пошук папки"
            value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={handleSearchKeyDown}
          />
        </div>

        <div ref={listRef} className="move-destination-list" role="group" aria-label="Папка призначення">
          {visibleOptions.map(option => {
            const selected = selectedPath === option.path;
            return (
              <button
                key={option.path || '__root__'}
                type="button"
                className={`move-destination-option${selected ? ' selected' : ''}`}
                data-move-path={option.path}
                style={{ paddingLeft: 12 + option.depth * 18 }}
                disabled={Boolean(option.disabledReason)}
                aria-pressed={selected}
                aria-label={option.disabledReason ? `${option.name}. ${option.disabledReason}` : option.name}
                title={option.path || 'Корінь робочого простору'}
                tabIndex={tabbablePath === option.path ? 0 : -1}
                onClick={() => setSelectedPath(option.path)}
                onKeyDown={event => handleOptionKeyDown(event, option)}
              >
                {option.path === '' || selected ? <FolderOpen size={16} aria-hidden="true" /> : <Folder size={16} aria-hidden="true" />}
                <span className="move-destination-option-name">{option.name}</span>
                {normalizedQuery && option.path && <span className="move-destination-option-path">{option.path}</span>}
                {option.disabledReason && <span className="move-destination-option-reason">{option.disabledReason}</span>}
                {selected && <Check size={16} aria-hidden="true" />}
              </button>
            );
          })}
          {visibleOptions.length === 0 && <p className="move-destination-empty">Папок за цим запитом немає</p>}
        </div>

        <footer className="move-destination-footer">
          <p aria-live="polite">
            {finalPath ? <>Буде: <code>{finalPath}</code></> : 'Оберіть папку призначення'}
          </p>
          <div>
            <button type="button" className="secondary" onClick={onCancel}>Скасувати</button>
            <button
              type="button"
              className="primary"
              disabled={selectedPath === null}
              onClick={() => { if (selectedPath !== null) onConfirm(selectedPath); }}
            >
              Перемістити
            </button>
          </div>
        </footer>
      </section>
    </div>,
    document.body,
  );
}

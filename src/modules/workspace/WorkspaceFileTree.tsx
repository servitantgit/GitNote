import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent, KeyboardEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronRight, Folder, FolderInput, FolderOpen, Link2, LoaderCircle, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { MoveDestinationDialog, type MoveDestinationFolder } from './MoveDestinationDialog';
import { WorkspaceFileIcon } from './WorkspaceFileIcon';
import { isWorkspaceSystemFile, type WorkspaceFileNode } from '../../core/domain/workspace-file-system';
import { collectExternalDropFiles, type ExternalDropFile } from './external-drop';
import type { FileTreeSort } from '../settings/preferences';
import './remote-file-loading.css';
import './file-tree-selection.css';

interface Props {
  nodes: WorkspaceFileNode[];
  selectedPath: string;
  activeDocumentId: string | null;
  onSelectFolder: (path: string) => void;
  onOpenFile: (node: WorkspaceFileNode) => void;
  onRename: (node: WorkspaceFileNode) => void;
  onMove: (node: WorkspaceFileNode, targetParentPath: string) => void;
  onDelete: (node: WorkspaceFileNode) => void;
  onMoveMany: (nodes: WorkspaceFileNode[], targetParentPath: string) => void;
  onDeleteMany: (nodes: WorkspaceFileNode[]) => void;
  sort: FileTreeSort;
  onSortChange: (sort: FileTreeSort) => void;
  onDropExternalFiles?: (files: ExternalDropFile[], targetFolderPath: string) => void;
  disabled?: boolean;
  loadingPaths?: ReadonlySet<string>;
  changeStatusByPath?: Readonly<Record<string, 'M' | 'A' | 'R'>>;
  remoteWorkspace?: boolean;
}

export function WorkspaceFileTree({
  nodes,
  selectedPath,
  activeDocumentId,
  onSelectFolder,
  onOpenFile,
  onRename,
  onMove,
  onDelete,
  onMoveMany,
  onDeleteMany,
  sort,
  onSortChange,
  onDropExternalFiles,
  disabled = false,
  loadingPaths,
  changeStatusByPath,
  remoteWorkspace = false,
}: Props) {
  const treeRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(['Notes', 'Documents']));
  const [openMenuPath, setOpenMenuPath] = useState<string | null>(null);
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number } | null>(null);
  const [moveNode, setMoveNode] = useState<WorkspaceFileNode | null>(null);
  const [moveReturnFocus, setMoveReturnFocus] = useState<HTMLElement | null>(null);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);

  const visibleNodes = useMemo(() => nodes.filter(node => !(node.kind === 'file' && isWorkspaceSystemFile(node.name))), [nodes]);

  const closeMenu = (restoreFocus = false) => {
    setOpenMenuPath(null);
    setMenuPosition(null);
    if (restoreFocus) menuTriggerRef.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!openMenuPath) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node
        && !treeRef.current?.contains(event.target)
        && !menuRef.current?.contains(event.target)) closeMenu();
    };
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu(true);
    };
    const closeOnScrollOrResize = () => closeMenu();
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    document.addEventListener('keydown', closeOnEscape);
    window.addEventListener('scroll', closeOnScrollOrResize, true);
    window.addEventListener('resize', closeOnScrollOrResize);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer);
      document.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('scroll', closeOnScrollOrResize, true);
      window.removeEventListener('resize', closeOnScrollOrResize);
    };
  }, [openMenuPath]);

  useLayoutEffect(() => {
    if (!openMenuPath) return;
    const trigger = menuTriggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const triggerRect = trigger.getBoundingClientRect();
    const menuWidth = menu.offsetWidth;
    const menuHeight = menu.offsetHeight;
    const left = Math.max(8, Math.min(triggerRect.right - menuWidth, window.innerWidth - menuWidth - 8));
    const belowTop = triggerRect.bottom + 3;
    const top = belowTop + menuHeight <= window.innerHeight - 8
      ? belowTop
      : Math.max(8, triggerRect.top - menuHeight - 3);
    setMenuPosition({ top, left });
    menu.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus({ preventScroll: true });
  }, [openMenuPath]);

  useEffect(() => {
    if (!activeDocumentId) return;
    const activeNode = visibleNodes.find(node => node.kind === 'file' && node.documentId === activeDocumentId);
    if (!activeNode) return;
    const ancestors = new Set<string>();
    let parentPath = activeNode.parentPath;
    while (parentPath) {
      ancestors.add(parentPath);
      const separator = parentPath.lastIndexOf('/');
      parentPath = separator < 0 ? '' : parentPath.slice(0, separator);
    }
    if (ancestors.size === 0) return;
    setExpanded(current => {
      if ([...ancestors].every(path => current.has(path))) return current;
      return new Set([...current, ...ancestors]);
    });
  }, [activeDocumentId, nodes]);

  const childrenByParent = useMemo(() => {
    const groups = new Map<string, WorkspaceFileNode[]>();
    for (const node of visibleNodes) {
      const siblings = groups.get(node.parentPath) ?? [];
      siblings.push(node);
      groups.set(node.parentPath, siblings);
    }
    for (const siblings of groups.values()) {
      const extension = (node: WorkspaceFileNode) => node.kind === 'folder' ? '' : (node.name.split('.').pop() ?? '').toLocaleLowerCase();
      siblings.sort((a, b) => {
        if (sort === 'name') return a.name.localeCompare(b.name, 'uk') || (a.kind === b.kind ? 0 : a.kind === 'folder' ? -1 : 1);
        if (sort === 'type') return extension(a).localeCompare(extension(b)) || a.name.localeCompare(b.name, 'uk');
        return a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'folder' ? -1 : 1;
      });
    }
    return groups;
  }, [visibleNodes, sort]);

  const folderOptions = useMemo<MoveDestinationFolder[]>(() => {
    const folders: MoveDestinationFolder[] = [];
    const collect = (parentPath: string, depth: number) => {
      for (const node of childrenByParent.get(parentPath) ?? []) {
        if (node.kind !== 'folder') continue;
        folders.push({ path: node.path, name: node.name, depth });
        collect(node.path, depth + 1);
      }
    };
    collect('', 1);
    return folders;
  }, [childrenByParent]);

  const toggleFolder = (path: string) => {
    closeMenu();
    onSelectFolder(path);
    setExpanded(current => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleDrop = (event: DragEvent, targetParentPath: string) => {
    event.preventDefault();
    event.stopPropagation();
    setDropTargetPath(null);
    if (onDropExternalFiles && Array.from(event.dataTransfer.types ?? []).includes('Files')) {
      void collectExternalDropFiles(event.dataTransfer).then(files => {
        if (files.length) onDropExternalFiles(files, targetParentPath);
      });
      return;
    }
    const sourcePath = event.dataTransfer.getData('text/plain');
    const source = visibleNodes.find(node => node.path === sourcePath);
    if (!source || source.path === targetParentPath || (source.kind === 'folder' && targetParentPath.startsWith(source.path + '/'))) return;
    if (source.parentPath === targetParentPath) return;
    closeMenu();
    onMove(source, targetParentPath);
  };

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab') {
      closeMenu(true);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? []);
    if (items.length === 0) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'Home'
      ? items[0]
      : event.key === 'End'
        ? items[items.length - 1]
        : items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
    next?.focus({ preventScroll: true });
  };

  const selectedNodes = visibleNodes.filter(node => selectedPaths.has(node.path));
  const toggleSelected = (node: WorkspaceFileNode) => setSelectedPaths(current => {
    const next = new Set(current);
    if (next.has(node.path)) next.delete(node.path); else next.add(node.path);
    return next;
  });
  const exitSelection = () => { setSelectionMode(false); setSelectedPaths(new Set()); };
  const selectionCheckbox = (node: WorkspaceFileNode) => selectionMode ? (
    <label className="file-tree-select" onClick={event => event.stopPropagation()}>
      <input type="checkbox" aria-label={`Вибрати ${node.name}`} checked={selectedPaths.has(node.path)} onChange={() => toggleSelected(node)} />
    </label>
  ) : null;

  const renderActions = (node: WorkspaceFileNode): ReactNode => {
    const menuOpen = openMenuPath === node.path;
    return (
      <div className="file-tree-actions">
        <button
          type="button"
          className="file-tree-more"
          aria-label={`Дії: ${node.name}`}
          title={`Дії: ${node.name}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          disabled={disabled}
          onClick={event => {
            event.stopPropagation();
            if (menuOpen) {
              closeMenu();
              return;
            }
            menuTriggerRef.current = event.currentTarget;
            setMenuPosition(null);
            setOpenMenuPath(node.path);
          }}
        >
          <MoreHorizontal size={15} />
        </button>
        {menuOpen && createPortal(
          <div
            ref={menuRef}
            className="file-tree-menu"
            role="menu"
            aria-label={`Дії для ${node.name}`}
            style={menuPosition
              ? { top: menuPosition.top, left: menuPosition.left }
              : { top: 0, left: 0, visibility: 'hidden' }}
            onClick={event => event.stopPropagation()}
            onKeyDown={handleMenuKeyDown}
          >
            <button type="button" role="menuitem" disabled={disabled} onClick={() => { closeMenu(true); onRename(node); }}>
              <Pencil size={14} />Перейменувати
            </button>
            {node.kind === 'file' && (
              <button type="button" role="menuitem" onClick={() => {
                closeMenu(true);
                const label = node.name.replace(/\.[^.]+$/, '').replace(/[\[\]]/g, '');
                const target = '/' + node.path.split('/').map(encodeURIComponent).join('/');
                void navigator.clipboard?.writeText(`[${label}](${target})`).catch(() => undefined);
              }}>
                <Link2 size={14} />Копіювати як посилання
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              disabled={disabled}
              onClick={() => {
                setMoveReturnFocus(menuTriggerRef.current);
                closeMenu();
                setMoveNode(node);
              }}
            >
              <FolderInput size={14} />Перемістити…
            </button>
            <div className="file-tree-menu-separator" role="separator" />
            <button type="button" role="menuitem" className="danger" disabled={disabled} onClick={() => { closeMenu(); onDelete(node); }}>
              <Trash2 size={14} />Видалити
            </button>
          </div>,
          document.body,
        )}
      </div>
    );
  };

  const renderLevel = (parentPath: string, depth: number): ReactNode =>
    (childrenByParent.get(parentPath) ?? []).map(node => {
      if (node.kind === 'folder') {
        const isExpanded = expanded.has(node.path);
        const selected = selectedPath === node.path;
        const isDropTarget = dropTargetPath === node.path;
        const descendants = nodes.filter(item => item.path.startsWith(node.path + '/'));
        const hasMarker = descendants.some(item => item.kind === 'file' && isWorkspaceSystemFile(item.name));
        const hasVisibleContent = descendants.some(item =>
          item.kind === 'folder' || !isWorkspaceSystemFile(item.name));
        const folderState = remoteWorkspace && !hasVisibleContent
          ? hasMarker
            ? { label: 'порожня · GitHub', title: 'Порожня папка збережеться на GitHub через службовий файл .gitkeep' }
            : { label: 'лише в браузері', title: 'Порожня папка існує лише в цьому браузері й не збережеться на GitHub. Додайте файл або створіть папку заново.' }
          : null;
        return (
          <div className="file-tree-branch" key={node.id}>
            <div className={`file-tree-entry${isDropTarget ? ' drop-target' : ''}`}>
              {selectionCheckbox(node)}
              <button
                type="button"
                className={`file-tree-row folder-row${selected ? ' selected' : ''}`}
                style={{ paddingLeft: 8 + depth * 16 }}
                aria-expanded={isExpanded}
                draggable={!disabled}
                onDragStart={event => { event.dataTransfer.setData('text/plain', node.path); event.dataTransfer.effectAllowed = 'move'; }}
                onDragEnd={() => setDropTargetPath(null)}
                onDragOver={event => { if (!disabled) { event.preventDefault(); event.dataTransfer.dropEffect = Array.from(event.dataTransfer.types ?? []).includes('Files') ? 'copy' : 'move'; setDropTargetPath(node.path); } }}
                onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTargetPath(null); }}
                onDrop={event => !disabled && handleDrop(event, node.path)}
                onClick={() => selectionMode ? toggleSelected(node) : toggleFolder(node.path)}
                title={folderState ? `${node.path} · ${folderState.title}` : node.path}
              >
                {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                {isExpanded ? <FolderOpen size={15} /> : <Folder size={15} />}
                <span className="file-tree-name">{node.name}</span>
                {folderState && <span className="file-tree-folder-state">{folderState.label}</span>}
              </button>
              {renderActions(node)}
            </div>
            {isExpanded && <div>{renderLevel(node.path, depth + 1)}</div>}
          </div>
        );
      }
      const loadingKey = `${node.repositoryId}\u0000${node.path}`;
      const isLoading = loadingPaths?.has(loadingKey) ?? false;
      const changeStatus = changeStatusByPath?.[node.path];
      const changeLabel = changeStatus === 'M' ? 'Змінено' : changeStatus === 'A' ? 'Додано' : changeStatus === 'R' ? 'Перейменовано' : '';
      return (
        <div className="file-tree-entry" key={node.id}>
          {selectionCheckbox(node)}
          <button
            type="button"
            className={`file-tree-row file-row${selectedPath === node.parentPath ? ' in-selected-folder' : ''}${activeDocumentId === node.documentId ? ' active-file' : ''}${isLoading ? ' is-loading' : ''}${changeStatus ? ' has-change' : ''}`}
            aria-current={activeDocumentId === node.documentId ? 'page' : undefined}
            aria-busy={isLoading || undefined}
            style={{ paddingLeft: 28 + depth * 16 }}
            disabled={isLoading}
            draggable={!disabled && !isLoading}
            onDragStart={event => { if (isLoading) return; event.dataTransfer.setData('text/plain', node.path); event.dataTransfer.effectAllowed = 'move'; }}
            onDragEnd={() => setDropTargetPath(null)}
            onClick={() => { closeMenu(); if (selectionMode) toggleSelected(node); else onOpenFile(node); }}
            title={isLoading ? `Завантаження ${node.path}…` : changeLabel ? `${node.path} · ${changeLabel}` : node.path}
          >
            {isLoading ? <LoaderCircle className="file-tree-loading-icon" size={15} aria-hidden="true" /> : <WorkspaceFileIcon name={node.name} />}
            <span className="file-tree-name">{node.name}</span>
            <span className={`file-tree-change-status${changeStatus ? '' : ' is-clean'}`} aria-hidden="true" title={changeLabel || undefined}>{changeStatus ?? ''}</span>
          </button>
          {renderActions(node)}
        </div>
      );
    });

  return <div ref={treeRef} className="workspace-file-tree" role="tree" aria-label="Файли та папки" data-testid="workspace-file-tree">
    <div className="file-tree-toolbar">
      <label>Сортування
        <select aria-label="Сортування файлів" value={sort} onChange={event => onSortChange(event.target.value as FileTreeSort)}>
          <option value="default">Папки спочатку</option>
          <option value="name">За назвою</option>
          <option value="type">За типом</option>
        </select>
      </label>
      {!selectionMode
        ? <button type="button" onClick={() => setSelectionMode(true)} disabled={disabled}>Вибрати</button>
        : <button type="button" onClick={exitSelection}>Скасувати вибір</button>}
    </div>
    {selectionMode && (
      <div className="file-tree-selection-bar" role="group" aria-label="Дії з вибраними елементами">
        <span>Вибрано: {selectedNodes.length}</span>
        <button type="button" disabled={disabled || selectedNodes.length === 0} onClick={() => setBulkMoveOpen(true)}>Перемістити</button>
        <button type="button" className="danger" disabled={disabled || selectedNodes.length === 0} onClick={() => { const nodes = selectedNodes; exitSelection(); onDeleteMany(nodes); }}>Видалити</button>
      </div>
    )}
    <div className={`file-tree-entry root-entry${dropTargetPath === '' ? ' drop-target' : ''}`}>
      <button
        type="button"
        className={`file-tree-row root-row${selectedPath === '' ? ' selected' : ''}`}
        onClick={() => { closeMenu(); onSelectFolder(''); }}
        onDragOver={event => { if (!disabled) { event.preventDefault(); event.dataTransfer.dropEffect = Array.from(event.dataTransfer.types ?? []).includes('Files') ? 'copy' : 'move'; setDropTargetPath(''); } }}
        onDragLeave={() => setDropTargetPath(null)}
        onDrop={event => !disabled && handleDrop(event, '')}
        title="Коренева папка"
      >
        <FolderOpen size={15} /><span>Робочий простір</span>
      </button>
      {dropTargetPath === '' && <span className="file-tree-drop-indicator" aria-hidden="true"><Check size={12} /></span>}
    </div>
    {renderLevel('', 0)}
    {visibleNodes.length === 0 && <div className="file-tree-empty">Папка порожня</div>}
    {bulkMoveOpen && selectedNodes.length > 0 && (
      <MoveDestinationDialog
        node={selectedNodes[0]}
        nodes={selectedNodes}
        allNodes={nodes}
        folders={folderOptions}
        returnFocusTo={null}
        onCancel={() => setBulkMoveOpen(false)}
        onConfirm={targetParentPath => {
          const nodes = selectedNodes;
          setBulkMoveOpen(false);
          exitSelection();
          onMoveMany(nodes, targetParentPath);
        }}
      />
    )}
    {moveNode && (
      <MoveDestinationDialog
        node={moveNode}
        allNodes={nodes}
        folders={folderOptions}
        returnFocusTo={moveReturnFocus}
        onCancel={() => setMoveNode(null)}
        onConfirm={targetParentPath => {
          const node = moveNode;
          setMoveNode(null);
          onMove(node, targetParentPath);
        }}
      />
    )}
  </div>;
}

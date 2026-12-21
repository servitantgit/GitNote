import { useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent, ReactNode } from 'react';
import { Check, ChevronDown, ChevronRight, Folder, FolderInput, FolderOpen, Link2, LoaderCircle, MoreHorizontal, Pencil, Trash2, X } from 'lucide-react';
import { WorkspaceFileIcon } from './WorkspaceFileIcon';
import { isWorkspaceSystemFile, type WorkspaceFileNode } from '../../core/domain/workspace-file-system';
import { collectExternalDropFiles, type ExternalDropFile } from './external-drop';
import './remote-file-loading.css';

interface Props {
  nodes: WorkspaceFileNode[];
  selectedPath: string;
  activeDocumentId: string | null;
  onSelectFolder: (path: string) => void;
  onOpenFile: (node: WorkspaceFileNode) => void;
  onRename: (node: WorkspaceFileNode) => void;
  onMove: (node: WorkspaceFileNode, targetParentPath: string) => void;
  onDelete: (node: WorkspaceFileNode) => void;
  onDropExternalFiles?: (files: ExternalDropFile[], targetFolderPath: string) => void;
  disabled?: boolean;
  loadingPaths?: ReadonlySet<string>;
  changeStatusByPath?: Readonly<Record<string, 'M' | 'A' | 'R'>>;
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
  onDropExternalFiles,
  disabled = false,
  loadingPaths,
  changeStatusByPath,
}: Props) {
  const treeRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(['Notes', 'Documents']));
  const [openMenuPath, setOpenMenuPath] = useState<string | null>(null);
  const [moveTargetPath, setMoveTargetPath] = useState('');
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);

  const visibleNodes = useMemo(() => nodes.filter(node => !(node.kind === 'file' && isWorkspaceSystemFile(node.name))), [nodes]);

  useEffect(() => {
    if (!openMenuPath) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !treeRef.current?.contains(event.target)) setOpenMenuPath(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenMenuPath(null);
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer);
      document.removeEventListener('keydown', closeOnEscape);
    };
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
      siblings.sort((a, b) => a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'folder' ? -1 : 1);
    }
    return groups;
  }, [visibleNodes]);

  const folderOptions = useMemo(() => [
    { path: '', name: 'Робочий простір' },
    ...visibleNodes.filter(node => node.kind === 'folder').map(node => ({ path: node.path, name: node.path })),
  ], [visibleNodes]);

  const toggleFolder = (path: string) => {
    setOpenMenuPath(null);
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
    setOpenMenuPath(null);
    onMove(source, targetParentPath);
  };

  const renderActions = (node: WorkspaceFileNode): ReactNode => {
    const menuOpen = openMenuPath === node.path;
    const validTargets = folderOptions.filter(option => option.path !== node.path
      && !(node.kind === 'folder' && option.path.startsWith(node.path + '/')));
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
            setMoveTargetPath(node.parentPath);
            setOpenMenuPath(current => current === node.path ? null : node.path);
          }}
        >
          <MoreHorizontal size={15} />
        </button>
        {menuOpen && (
          <div className="file-tree-menu" role="menu" aria-label={`Дії для ${node.name}`} onClick={event => event.stopPropagation()}>
            <button type="button" role="menuitem" onClick={() => { setOpenMenuPath(null); onRename(node); }}>
              <Pencil size={14} />Перейменувати
            </button>
            {node.kind === 'file' && (
              <button type="button" role="menuitem" onClick={() => {
                setOpenMenuPath(null);
                const label = node.name.replace(/\.[^.]+$/, '').replace(/[\[\]]/g, '');
                const target = '/' + node.path.split('/').map(encodeURIComponent).join('/');
                void navigator.clipboard?.writeText(`[${label}](${target})`).catch(() => undefined);
              }}>
                <Link2 size={14} />Копіювати як посилання
              </button>
            )}
            <div className="file-tree-move">
              <label htmlFor={`move-target-${node.id}`}>Перемістити до</label>
              <select
                id={`move-target-${node.id}`}
                aria-label={`Перемістити ${node.name} до папки`}
                value={moveTargetPath}
                onChange={event => setMoveTargetPath(event.target.value)}
                disabled={disabled}
              >
                {validTargets.map(option => <option key={option.path || '__root__'} value={option.path}>{option.name}</option>)}
              </select>
              <button
                type="button"
                disabled={disabled || moveTargetPath === node.parentPath || !validTargets.some(option => option.path === moveTargetPath)}
                onClick={() => { const target = moveTargetPath; setOpenMenuPath(null); onMove(node, target); }}
              >
                <FolderInput size={14} />Перемістити
              </button>
            </div>
            <button type="button" role="menuitem" className="danger" disabled={disabled} onClick={() => { setOpenMenuPath(null); onDelete(node); }}>
              <Trash2 size={14} />Видалити
            </button>
            <button type="button" role="menuitem" className="file-tree-menu-close" onClick={() => setOpenMenuPath(null)}>
              <X size={14} />Закрити
            </button>
          </div>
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
        return (
          <div className="file-tree-branch" key={node.id}>
            <div className={`file-tree-entry${isDropTarget ? ' drop-target' : ''}`}>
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
                onClick={() => toggleFolder(node.path)}
                title={node.path}
              >
                {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                {isExpanded ? <FolderOpen size={15} /> : <Folder size={15} />}
                <span>{node.name}</span>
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
            onClick={() => { setOpenMenuPath(null); onOpenFile(node); }}
            title={isLoading ? `Завантаження ${node.path}…` : changeLabel ? `${node.path} · ${changeLabel}` : node.path}
          >
            {isLoading ? <LoaderCircle className="file-tree-loading-icon" size={15} aria-hidden="true" /> : <WorkspaceFileIcon name={node.name} />}
            <span className="file-tree-name">{node.name}</span>
            {changeStatus && <span className="file-tree-change-status" aria-hidden="true" title={changeLabel}>{changeStatus}</span>}
          </button>
          {renderActions(node)}
        </div>
      );
    });

  return <div ref={treeRef} className="workspace-file-tree" role="tree" aria-label="Файли та папки" data-testid="workspace-file-tree">
    <div className={`file-tree-entry root-entry${dropTargetPath === '' ? ' drop-target' : ''}`}>
      <button
        type="button"
        className={`file-tree-row root-row${selectedPath === '' ? ' selected' : ''}`}
        onClick={() => { setOpenMenuPath(null); onSelectFolder(''); }}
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
  </div>;
}

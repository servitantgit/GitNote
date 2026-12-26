import type { ChangeEventHandler, ComponentProps, KeyboardEventHandler, PointerEventHandler, RefObject } from 'react';
import { Files, GitBranch, History, FolderPlus, Upload } from 'lucide-react';
import { WorkspaceCreateMenu } from '../modules/workspace/WorkspaceCreateMenu';
import { WorkspaceFileTree } from '../modules/workspace/WorkspaceFileTree';
import { WorkspaceBranchPicker } from '../modules/workspace/WorkspaceBranchPicker';
import { WorkingTreePanel } from '../modules/workspace/WorkingTreePanel';
import { CommitHistoryDialog } from '../modules/workspace/CommitHistoryDialog';

type SidebarView = 'files' | 'git' | 'history';

export interface AppSidebarProps {
  open: boolean;
  width: number;
  onToggle: () => void;
  onResizePointerDown: PointerEventHandler<HTMLButtonElement>;
  onResizePointerMove: PointerEventHandler<HTMLButtonElement>;
  onResizePointerUp: PointerEventHandler<HTMLButtonElement>;
  onResizePointerCancel: PointerEventHandler<HTMLButtonElement>;
  onResizeKeyDown: KeyboardEventHandler<HTMLButtonElement>;
  isRemoteRepository: boolean;
  view: SidebarView;
  onViewChange: (view: SidebarView) => void;
  branch: {
    owner: string;
    repository: string;
    currentBranch: string;
    onSelectBranch: (branch: string) => Promise<void>;
    disabled: boolean;
  };
  create: {
    onCreateNote: () => void;
    onCreateFromTemplate: () => void;
    onCreateOffice: ComponentProps<typeof WorkspaceCreateMenu>['onCreateOffice'];
    onCreateFolder: () => void;
    onImportClick: () => void;
    disabled: boolean;
  };
  fileInput: {
    inputRef: RefObject<HTMLInputElement | null>;
    accept: string;
    onChange: ChangeEventHandler<HTMLInputElement>;
  };
  fileTree: ComponentProps<typeof WorkspaceFileTree>;
  workingTree: ComponentProps<typeof WorkingTreePanel>;
  history: Omit<ComponentProps<typeof CommitHistoryDialog>, 'inline'>;
}

export function AppSidebar(props: AppSidebarProps) {
  const { open, width, onToggle, onResizePointerDown, onResizePointerMove, onResizePointerUp, onResizePointerCancel, onResizeKeyDown,
    isRemoteRepository, view, onViewChange, branch, create, fileInput, fileTree, workingTree, history } = props;

  return (
    <>
      {open && <button type="button" className="sidebar-backdrop" aria-label="Закрити навігацію" onClick={onToggle} />}
      {open && <aside className="sidebar" style={{ width }}>
        <button type="button" className="sidebar-resize-handle" role="separator" aria-orientation="vertical" aria-label="Змінити ширину бічної панелі" aria-valuemin={220} aria-valuemax={420} aria-valuenow={width} tabIndex={0}
          onPointerDown={onResizePointerDown}
          onPointerMove={onResizePointerMove}
          onPointerUp={onResizePointerUp}
          onPointerCancel={onResizePointerCancel}
          onKeyDown={onResizeKeyDown}
        />
        <nav className={`sidebar-context-tabs${isRemoteRepository ? '' : ' single-context'}`} role="tablist" aria-label="Робочі контексти">
          <button type="button" role="tab" aria-selected={view === 'files'} className={view === 'files' ? 'active' : ''} onClick={() => onViewChange('files')}>
            <Files size={15} /><span>Файли</span>
          </button>
          {isRemoteRepository && <>
            <button type="button" role="tab" aria-selected={view === 'git'} className={view === 'git' ? 'active' : ''} onClick={() => onViewChange('git')}>
              <GitBranch size={15} /><span>Git</span><span className={`sidebar-context-count${(workingTree.changeCount ?? workingTree.changes.length) > 0 ? '' : ' is-empty'}`} aria-hidden={(workingTree.changeCount ?? workingTree.changes.length) === 0}>{workingTree.changeCount ?? workingTree.changes.length}</span>
            </button>
            <button type="button" role="tab" aria-selected={view === 'history'} className={view === 'history' ? 'active' : ''} onClick={() => onViewChange('history')}>
              <History size={15} /><span>Історія</span>
            </button>
          </>}
        </nav>
        {view === 'files' && <>
          <div className="sidebar-heading workspace-tree-heading">
            <div className="workspace-tree-heading-main">
              {isRemoteRepository && <WorkspaceBranchPicker {...branch} />}
            </div>
            <div className="sidebar-tree-actions">
              <WorkspaceCreateMenu onCreateNote={create.onCreateNote} onCreateFromTemplate={create.onCreateFromTemplate} onCreateOffice={create.onCreateOffice} disabled={create.disabled} />
              <button className="icon-button" aria-label="Створити папку" title="Створити вкладену папку" onClick={create.onCreateFolder} disabled={create.disabled}><FolderPlus size={16} /></button>
              <button className="icon-button" aria-label="Імпортувати документ" title="Імпортувати файл в обрану папку" onClick={create.onImportClick} disabled={create.disabled}><Upload size={16} /></button>
            </div>
          </div>
          <input ref={fileInput.inputRef} className="workspace-file-input" type="file" accept={fileInput.accept} aria-label="Файл для імпорту" onChange={fileInput.onChange} />
          <WorkspaceFileTree {...fileTree} />
        </>}
        {view === 'git' && isRemoteRepository && <div className="sidebar-context-panel"><WorkingTreePanel {...workingTree} /></div>}
        {view === 'history' && isRemoteRepository && <CommitHistoryDialog inline {...history} />}
      </aside>}
    </>
  );
}

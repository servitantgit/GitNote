import { useState, type FormEvent, type MouseEvent, type KeyboardEvent } from 'react';
import { AlertTriangle, FilePlus2, GitBranch, LoaderCircle, Pencil, Trash2, X } from 'lucide-react';
import { useModalDialog } from '../../shared/ui/use-modal-dialog';
import './workspace-action-dialog.css';

type PromptRequest = {
  id: number;
  type: 'prompt';
  title: string;
  label: string;
  initialValue: string;
  placeholder?: string;
  details?: string;
  confirmLabel: string;
};

type VersionChoiceRequest = {
  id: number;
  type: 'version-choice';
  title: string;
  message: string;
  details?: string;
  localLabel: string;
  remoteLabel: string;
};

type ConfirmRequest = {
  id: number;
  type: 'confirm';
  title: string;
  message: string;
  details?: string;
  confirmLabel: string;
  danger?: boolean;
  warning?: boolean;
};

export type WorkspaceActionDialogProgressRequest = {
  id: number;
  type: 'progress';
  title: string;
  message: string;
  completed: number;
  total: number;
  currentPath: string;
};

export type WorkspaceActionDialogRequest = PromptRequest | ConfirmRequest | VersionChoiceRequest | WorkspaceActionDialogProgressRequest;
export type WorkspaceActionDialogResult = string | boolean | null;

interface Props {
  request: WorkspaceActionDialogRequest;
  onResolve: (result: WorkspaceActionDialogResult) => void;
}

export function WorkspaceActionDialog({ request, onResolve }: Props) {
  const dialogRef = useModalDialog<HTMLElement>();
  const [value, setValue] = useState(request.type === 'prompt' ? request.initialValue : '');
  const closeOnBackdrop = (event: MouseEvent<HTMLDivElement>) => {
    if (request.type === 'progress') return;
    if (event.target === event.currentTarget) onResolve(request.type === 'prompt' ? null : request.type === 'version-choice' ? null : false);
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (request.type === 'progress') return;
    if (event.key === 'Escape') onResolve(request.type === 'prompt' ? null : false);
  };
  const submitPrompt = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onResolve(value);
  };
  const Icon = request.type === 'progress' ? LoaderCircle : request.type === 'prompt'
    ? request.title === 'Створити папку' ? FilePlus2 : Pencil
    : request.type === 'version-choice' ? GitBranch
      : request.warning || request.danger ? AlertTriangle : Trash2;

  return (
    <div className="workspace-action-backdrop" onMouseDown={closeOnBackdrop} onKeyDown={handleKeyDown}>
      <section ref={dialogRef} className="workspace-action-dialog" role="dialog" aria-modal="true" aria-labelledby="workspace-action-title" tabIndex={-1}>
        <header className="workspace-action-header">
          <div className={request.type === 'confirm' && request.warning ? 'warning' : request.type === 'confirm' && request.danger ? 'danger' : ''}>
            <Icon size={18} />
            <h2 id="workspace-action-title">{request.title}</h2>
          </div>
          {request.type !== 'progress' && <button type="button" className="icon-button" aria-label="Закрити діалог" onClick={() => onResolve(request.type === 'prompt' ? null : false)}><X size={18} /></button>}
        </header>
        {request.type === 'prompt' ? (
          <form className="workspace-action-form" onSubmit={submitPrompt}>
            <label htmlFor="workspace-action-value">{request.label}</label>
            {request.details && <p className="workspace-action-details">{request.details}</p>}
            <input id="workspace-action-value" data-modal-autofocus required value={value} placeholder={request.placeholder}
              onChange={event => setValue(event.target.value)} />
            <footer className="workspace-action-footer">
              <button type="button" className="secondary" onClick={() => onResolve(null)}>Скасувати</button>
              <button type="submit" className="primary">{request.confirmLabel}</button>
            </footer>
          </form>
        ) : request.type === 'progress' ? (
          <div className="workspace-action-content workspace-action-progress">
            <p>{request.message}</p>
            <progress aria-label="Прогрес перевірки Markdown-посилань" value={request.completed} max={Math.max(1, request.total)} />
            <p className="workspace-action-details" role="status">
              {request.completed} / {request.total}
              {request.currentPath ? ` · ${request.currentPath}` : ''}
            </p>
          </div>
        ) : request.type === 'version-choice' ? (
          <div className="workspace-action-content">
            <p>{request.message}</p>
            {request.details && <p className="workspace-action-details">{request.details}</p>}
            <footer className="workspace-action-footer">
              <button type="button" className="secondary" data-modal-autofocus onClick={() => onResolve('local')}>{request.localLabel}</button>
              <button type="button" className="primary" onClick={() => onResolve('remote')}>{request.remoteLabel}</button>
              <button type="button" className="secondary" onClick={() => onResolve(null)}>Скасувати</button>
            </footer>
          </div>
        ) : (
          <div className="workspace-action-content">
            <p>{request.message}</p>
            {request.details && <p className="workspace-action-details">{request.details}</p>}
            <footer className="workspace-action-footer">
              <button type="button" className="secondary" data-modal-autofocus onClick={() => onResolve(false)}>Скасувати</button>
              <button type="button" className={request.danger ? 'danger' : 'primary'} onClick={() => onResolve(true)}>{request.confirmLabel}</button>
            </footer>
          </div>
        )}
      </section>
    </div>
  );
}

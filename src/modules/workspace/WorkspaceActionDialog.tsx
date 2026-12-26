import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent, type KeyboardEvent } from 'react';
import { AlertTriangle, FilePlus2, GitBranch, LoaderCircle, Lock, Pencil, Trash2, X } from 'lucide-react';
import { useModalDialog } from '../../shared/ui/use-modal-dialog';
import {
  composeWorkspaceCreateName,
  composeWorkspaceRenameName,
  splitWorkspaceRenameName,
  type WorkspaceRenameResult,
} from '../../core/domain/workspace-rename';
import { findWorkspaceNameCollision, type WorkspaceNodeKind } from '../../core/domain/workspace-file-system';
import { unifiedDiff } from './text-diff';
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

export interface WorkspaceRenameDialogResult extends WorkspaceRenameResult {
  advanced: boolean;
}

type RenameRequest = {
  id: number;
  type: 'rename';
  title: string;
  originalName: string;
  nodeKind: WorkspaceNodeKind;
  siblingNames: readonly string[];
  /** Markdown notes keep their exact suffix; no advanced extension mode is offered. */
  preserveExtensionReason?: string;
  confirmLabel: string;
};

export type WorkspaceCreateDialogOptions = {
  title: string;
  label: string;
  initialValue: string;
  placeholder?: string;
  details?: string;
  /** Folder the new item will be created in; empty string is the workspace root. */
  targetFolder: string;
  /** Locked file extension including its dot, or null for a folder. */
  extension: string | null;
  siblingNames: readonly string[];
  confirmLabel: string;
};

type CreateRequest = WorkspaceCreateDialogOptions & {
  id: number;
  type: 'create';
};

type VersionChoiceRequest = {
  id: number;
  type: 'version-choice';
  title: string;
  message: string;
  details?: string;
  localLabel: string;
  remoteLabel: string;
  cancelLabel?: string;
  autofocus?: 'local' | 'remote' | 'cancel';
  diff?: { beforeLabel: string; afterLabel: string; before: string; after: string };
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

type ChoiceRequest = {
  id: number;
  type: 'choice';
  title: string;
  message: string;
  details?: string;
  warning?: boolean;
  choices: Array<{ id: string; label: string; tone?: 'primary' | 'danger' | 'secondary'; autofocus?: boolean }>;
  cancelLabel: string;
};

export type WorkspaceActionDialogRequest = PromptRequest | CreateRequest | RenameRequest | ConfirmRequest | VersionChoiceRequest | ChoiceRequest | WorkspaceActionDialogProgressRequest;
export type WorkspaceActionDialogResult = string | boolean | WorkspaceRenameDialogResult | null;

interface Props {
  request: WorkspaceActionDialogRequest;
  onResolve: (result: WorkspaceActionDialogResult) => void;
}

function RenameForm({ request, onResolve }: { request: RenameRequest; onResolve: Props['onResolve'] }) {
  const parts = useMemo(
    () => splitWorkspaceRenameName(request.originalName, request.nodeKind),
    [request.nodeKind, request.originalName],
  );
  const initialExtension = parts.suffix === '.' ? '.' : parts.suffix.replace(/^\./u, '');
  const [baseName, setBaseName] = useState(parts.baseName);
  const [extension, setExtension] = useState(initialExtension);
  const [fullName, setFullName] = useState(request.originalName);
  const [advanced, setAdvanced] = useState(false);
  const baseInputRef = useRef<HTMLInputElement>(null);
  const advancedInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    baseInputRef.current?.focus();
    baseInputRef.current?.select();
  }, []);

  useEffect(() => {
    if (advanced) {
      advancedInputRef.current?.focus();
      advancedInputRef.current?.select();
    }
  }, [advanced]);

  const composed = useMemo(() => {
    try {
      const result = composeWorkspaceRenameName({
        originalName: request.originalName,
        nodeKind: request.nodeKind,
        baseName,
        extension: advanced && extension !== initialExtension ? extension : undefined,
        fullName,
        advanced,
      });
      return { result, error: null as string | null };
    } catch (error) {
      return { result: null, error: error instanceof Error ? error.message : 'Назва неприпустима.' };
    }
  }, [advanced, baseName, extension, fullName, initialExtension, request.nodeKind, request.originalName]);

  const finalName = composed.result?.name ?? '';
  const unchanged = Boolean(finalName && finalName === request.originalName);
  const collisionName = finalName && !unchanged
    ? findWorkspaceNameCollision(finalName, request.siblingNames)
    : null;
  const error = composed.error
    ?? (collisionName
      ? collisionName === finalName
        ? `У цій папці вже є елемент «${finalName}». Виберіть іншу назву.`
        : `У цій папці вже є «${collisionName}». Назви, що відрізняються лише регістром літер або формою Unicode, вважаються однаковими.`
      : null);
  const extensionChanged = Boolean(advanced && composed.result?.extensionChanged);
  const canSubmit = Boolean(composed.result && !error && !unchanged);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit || !composed.result) return;
    onResolve({ ...composed.result, advanced });
  };

  return (
    <form className="workspace-action-form workspace-rename-form" onSubmit={submit}>
      <label htmlFor="workspace-rename-name">{advanced && parts.wholeNameProtected ? 'Повна назва файла' : 'Нова назва'}</label>
      {advanced && parts.wholeNameProtected ? (
        <input
          id="workspace-rename-name"
          ref={advancedInputRef}
          value={fullName}
          aria-invalid={Boolean(error)}
          aria-describedby="workspace-rename-status"
          onChange={event => setFullName(event.target.value)}
        />
      ) : (
        <div className="workspace-rename-name-row">
          <input
            id="workspace-rename-name"
            ref={baseInputRef}
            data-modal-autofocus={parts.wholeNameProtected ? undefined : true}
            value={baseName}
            disabled={parts.wholeNameProtected}
            aria-invalid={Boolean(error)}
            aria-describedby="workspace-rename-status"
            onChange={event => setBaseName(event.target.value)}
          />
          {parts.suffix && !advanced && (
            <span className="workspace-rename-suffix" aria-label={`Розширення ${parts.suffix} не змінюється`} title="Розширення не змінюється">
              <Lock size={12} aria-hidden="true" />{parts.suffix}
            </span>
          )}
          {advanced && !parts.wholeNameProtected && (
            <span className="workspace-rename-extension-field">
              <span aria-hidden="true">.</span>
              <input
                ref={advancedInputRef}
                aria-label="Розширення"
                value={extension}
                placeholder="без розширення"
                aria-invalid={Boolean(error)}
                aria-describedby="workspace-rename-status"
                onChange={event => setExtension(event.target.value)}
              />
            </span>
          )}
        </div>
      )}

      {parts.wholeNameProtected && !advanced && (
        <p className="workspace-action-details">Ця назва сама визначає тип файла, тому звичайне перейменування її не змінює.</p>
      )}
      {request.preserveExtensionReason && (
        <p className="workspace-action-details">{request.preserveExtensionReason}</p>
      )}

      {request.nodeKind === 'file' && !request.preserveExtensionReason && (
        <button
          type="button"
          className="workspace-rename-advanced-toggle"
          data-modal-autofocus={parts.wholeNameProtected ? true : undefined}
          aria-expanded={advanced}
          onClick={() => setAdvanced(current => !current)}
        >
          {advanced ? 'Сховати зміну розширення' : 'Змінити розширення'}
        </button>
      )}

      {extensionChanged && (
        <p className="workspace-rename-warning" role="alert">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>
            {parts.wholeNameProtected
              ? 'Повна назва визначає тип цього файла. Після зміни він може перестати відкриватися як раніше.'
              : finalName && splitWorkspaceRenameName(finalName, 'file').suffix
                ? 'Тип файла зміниться. Вміст не перетворюється, тому файл може перестати відкриватися.'
                : 'Файл залишиться без розширення і може перестати відкриватися як раніше.'}
          </span>
        </p>
      )}

      <div id="workspace-rename-status" aria-live="polite">
        {error
          ? <p className="workspace-rename-error" role="alert">{error}</p>
          : unchanged
            ? <p className="workspace-action-details">Назва не змінилась.</p>
            : finalName && <p className="workspace-rename-preview">Буде: <strong>{finalName}</strong></p>}
        {composed.result?.removedTypedSuffix && !error && (
          <p className="workspace-action-details">Розширення вже збережено окремо, тому вдруге воно не додається.</p>
        )}
        {composed.result?.typedSuffixKeptInBaseName && !error && (
          <p className="workspace-action-details">
            «{composed.result.typedSuffixKeptInBaseName}» залишиться частиною назви; тип файла {parts.suffix} не зміниться.
          </p>
        )}
      </div>

      <footer className="workspace-action-footer">
        <button type="button" className="secondary" onClick={() => onResolve(null)}>Скасувати</button>
        <button type="submit" className="primary" disabled={!canSubmit}>{request.confirmLabel}</button>
      </footer>
    </form>
  );
}


function CreateForm({ request, onResolve }: { request: CreateRequest; onResolve: Props['onResolve'] }) {
  const [value, setValue] = useState(request.initialValue);
  const [attempted, setAttempted] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const composed = useMemo(() => {
    try {
      return {
        result: composeWorkspaceCreateName({ enteredName: value, extension: request.extension }),
        error: null as string | null,
      };
    } catch (error) {
      return { result: null, error: error instanceof Error ? error.message : 'Назва неприпустима.' };
    }
  }, [request.extension, value]);

  const finalName = composed.result?.name ?? '';
  const collisionName = finalName ? findWorkspaceNameCollision(finalName, request.siblingNames) : null;
  const error = composed.error
    ?? (collisionName
      ? collisionName === finalName
        ? `У цій папці вже є елемент «${finalName}». Виберіть іншу назву.`
        : `У цій папці вже є «${collisionName}». Назви, що відрізняються лише регістром літер або формою Unicode, вважаються однаковими.`
      : null);
  const showError = Boolean(error && (attempted || value.trim()));
  const canSubmit = Boolean(composed.result && !error);
  const finalPath = finalName
    ? request.targetFolder ? `${request.targetFolder}/${finalName}` : finalName
    : '';

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAttempted(true);
    if (!canSubmit || !composed.result) return;
    onResolve(composed.result.name);
  };

  return (
    <form className="workspace-action-form workspace-rename-form" onSubmit={submit}>
      <label htmlFor="workspace-create-name">{request.label}</label>
      {request.details && <p className="workspace-action-details">{request.details}</p>}
      <div className="workspace-rename-name-row">
        <input
          id="workspace-create-name"
          ref={inputRef}
          data-modal-autofocus
          value={value}
          placeholder={request.placeholder}
          aria-invalid={showError}
          aria-describedby="workspace-create-status"
          onChange={event => setValue(event.target.value)}
        />
        {request.extension && (
          <span className="workspace-rename-suffix" aria-label={`Розширення ${request.extension} додається автоматично`} title="Розширення додається автоматично">
            <Lock size={12} aria-hidden="true" />{request.extension}
          </span>
        )}
      </div>
      <div id="workspace-create-status" aria-live="polite">
        {showError
          ? <p className="workspace-rename-error" role="alert">{error}</p>
          : finalPath
            ? <p className="workspace-rename-preview">Буде створено: <strong>{finalPath}</strong></p>
            : <p className="workspace-action-details">
                Розташування: {request.targetFolder || 'Корінь робочого простору'}
              </p>}
        {composed.result?.removedTypedExtension && !error && (
          <p className="workspace-action-details">Розширення вже вказано в назві, тому вдруге воно не додається.</p>
        )}
      </div>
      <footer className="workspace-action-footer">
        <button type="button" className="secondary" onClick={() => onResolve(null)}>Скасувати</button>
        <button type="submit" className="primary" disabled={!canSubmit}>{request.confirmLabel}</button>
      </footer>
    </form>
  );
}

export function WorkspaceActionDialog({ request, onResolve }: Props) {
  const dialogRef = useModalDialog<HTMLElement>();
  const [value, setValue] = useState(request.type === 'prompt' ? request.initialValue : '');
  const cancelResult = request.type === 'prompt' || request.type === 'create' || request.type === 'rename' || request.type === 'version-choice' || request.type === 'choice' ? null : false;
  const closeOnBackdrop = (event: MouseEvent<HTMLDivElement>) => {
    if (request.type === 'progress') return;
    if (event.target === event.currentTarget) onResolve(cancelResult);
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (request.type === 'progress') return;
    if (event.key === 'Escape') onResolve(cancelResult);
  };
  const submitPrompt = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onResolve(value);
  };
  const Icon = request.type === 'progress' ? LoaderCircle : request.type === 'prompt' || request.type === 'create' || request.type === 'rename'
    ? request.type === 'create' ? FilePlus2 : Pencil
    : request.type === 'version-choice' ? GitBranch
      : request.type === 'choice' ? AlertTriangle
        : request.warning || request.danger ? AlertTriangle : Trash2;

  return (
    <div className="workspace-action-backdrop" onMouseDown={closeOnBackdrop} onKeyDown={handleKeyDown}>
      <section ref={dialogRef} className="workspace-action-dialog" role="dialog" aria-modal="true" aria-labelledby="workspace-action-title" tabIndex={-1}>
        <header className="workspace-action-header">
          <div className={(request.type === 'confirm' || request.type === 'choice') && request.warning ? 'warning' : request.type === 'confirm' && request.danger ? 'danger' : ''}>
            <Icon size={18} />
            <h2 id="workspace-action-title">{request.title}</h2>
          </div>
          {request.type !== 'progress' && <button type="button" className="icon-button" aria-label="Закрити діалог" onClick={() => onResolve(cancelResult)}><X size={18} /></button>}
        </header>
        {request.type === 'rename' ? (
          <RenameForm request={request} onResolve={onResolve} />
        ) : request.type === 'create' ? (
          <CreateForm request={request} onResolve={onResolve} />
        ) : request.type === 'prompt' ? (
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
        ) : request.type === 'choice' ? (
          <div className="workspace-action-content">
            <p>{request.message}</p>
            {request.details && <p className="workspace-action-details">{request.details}</p>}
            <footer className="workspace-action-footer">
              {request.choices.map(choice => (
                <button key={choice.id} type="button"
                  className={choice.tone === 'danger' ? 'danger' : choice.tone === 'primary' ? 'primary' : 'secondary'}
                  data-modal-autofocus={choice.autofocus ? true : undefined}
                  onClick={() => onResolve(choice.id)}>{choice.label}</button>
              ))}
              <button type="button" className="secondary" onClick={() => onResolve(null)}>{request.cancelLabel}</button>
            </footer>
          </div>
        ) : request.type === 'version-choice' ? (
          <div className="workspace-action-content">
            <p>{request.message}</p>
            {request.details && <p className="workspace-action-details">{request.details}</p>}
            {request.diff && (request.diff.before === request.diff.after
              ? <p className="workspace-action-details">Текст обох версій однаковий; різняться назва, шлях або стан збереження.</p>
              : <div className="workspace-action-diff" role="region" aria-label="Порівняння версій">
                  <div className="workspace-action-diff-line hunk"><code>--- {request.diff.beforeLabel}</code></div>
                  <div className="workspace-action-diff-line hunk"><code>+++ {request.diff.afterLabel}</code></div>
                  {unifiedDiff(request.diff.before, request.diff.after).slice(0, 300).map((line, index) => (
                    <div key={index} className={`workspace-action-diff-line ${line.kind}`}><code>{line.text}</code></div>
                  ))}
                  {unifiedDiff(request.diff.before, request.diff.after).length > 300 && (
                    <p className="workspace-action-details">Показано перші 300 рядків порівняння.</p>
                  )}
                </div>)}
            <footer className="workspace-action-footer">
              <button type="button" className="secondary" data-modal-autofocus={!request.autofocus || request.autofocus === 'local' ? true : undefined} onClick={() => onResolve('local')}>{request.localLabel}</button>
              <button type="button" className="primary" data-modal-autofocus={request.autofocus === 'remote' ? true : undefined} onClick={() => onResolve('remote')}>{request.remoteLabel}</button>
              <button type="button" className="secondary" data-modal-autofocus={request.autofocus === 'cancel' ? true : undefined} onClick={() => onResolve(null)}>{request.cancelLabel ?? 'Скасувати'}</button>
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

import { useRef, useState, type ComponentProps, type RefObject } from 'react';
import type { EditorState } from '@codemirror/state';
import { Lock, LockKeyhole, Paperclip, Plus, RotateCcw, Save, Trash2, X, FilePlus2 } from 'lucide-react';
import type { WorkspaceSnapshot, WorkspaceTab } from '../core/domain/workspace';
import { workspaceTabDocumentId, workspaceTabDocumentType } from '../core/domain/workspace';
import type { BinaryDocumentRecord, DocumentRecord } from '../core/domain/document-source';
import type { SearchMatchRange } from '../modules/search/search-query';
import type { EditorMode } from '../modules/editor/types';
import { EditorWorkspace } from '../modules/editor/EditorWorkspace';
import type { BacklinkItem } from '../modules/editor/backlinks';
import type { DocumentScrollPosition } from '../modules/editor/navigation/scroll-position';
import type { WorkspaceLinkTarget } from '../modules/editor/wiki-links';
import { DocumentActions } from '../modules/documents/DocumentActions';
import { RetryableDocumentViewer } from './DocumentViewerBoundary';
import type { DocumentHandlerDescriptor } from '../core/domain/document-opening';
import type { IndentationStyle } from '../modules/settings/preferences';
import { noteTitleFromPath } from '../core/domain/workspace-rename';
import { workspacePathName } from '../core/domain/workspace-file-system';

const loadOfficeDocumentViewer = () => import('../modules/documents/OfficeDocumentViewer').then(module => ({ default: module.OfficeDocumentViewer }));
const loadHtmlDocumentViewer = () => import('../modules/documents/html/HtmlDocumentViewer').then(module => ({ default: module.HtmlDocumentViewer }));
const loadPdfDocumentViewer = () => import('../modules/documents/PdfDocumentViewer').then(module => ({ default: module.PdfDocumentViewer }));
const loadImageDocumentViewer = () => import('../modules/documents/ImageDocumentViewer').then(module => ({ default: module.ImageDocumentViewer }));
const loadTextDocumentViewer = () => import('../modules/documents/TextDocumentViewer').then(module => ({ default: module.TextDocumentViewer }));

type SaveState = 'loading' | 'saved' | 'pending' | 'saving' | 'error';
type BinaryUiState = { dirty: boolean; saveState: SaveState; printRequest: number; downloadRequest: number };

export interface AppWorkspaceProps {
  workspace: {
    snapshot: WorkspaceSnapshot | null;
    activeRepositoryId: string;
    activeTab: WorkspaceTab | null;
    activeTabElementRef: RefObject<HTMLDivElement | null>;
  };
  documents: {
    notes: DocumentRecord[];
    binaryDocuments: Record<string, BinaryDocumentRecord>;
    binaryUiState: Record<string, BinaryUiState>;
    binarySaveRequests: Record<string, number>;
    activeNote: DocumentRecord | null;
    activeBinaryDocument: BinaryDocumentRecord | null;
    activeBinaryUi: BinaryUiState | null;
    activeBinaryHandler: DocumentHandlerDescriptor | null;
    binaryHandlers: Record<string, DocumentHandlerDescriptor>;
  };
  editor: {
    editorStates: Map<string, EditorState>;
    scrollPosition?: DocumentScrollPosition;
    mode: EditorMode;
    lineWrapping: boolean;
    lineNumbersEnabled: boolean;
    fontSize: number;
    tabWidth: number;
    indentationStyle: IndentationStyle;
    spellcheck: boolean;
    outlineOpenByDefault: boolean;
    minimapOpenByDefault: boolean;
    backlinks: BacklinkItem[];
    linkSuggestions: WorkspaceLinkTarget[];
    searchNavigation?: { id: number; documentId: string; ranges: SearchMatchRange[] };
    onScrollPositionChange: ComponentProps<typeof EditorWorkspace>['onScrollPositionChange'];
    onModeChange: (mode: EditorMode) => void;
    onOpenBacklink: (documentId: string) => void;
    onOpenWorkspaceLink: (target: string) => boolean;
    onContentChange: (value: string) => void;
    onAddImage: ComponentProps<typeof EditorWorkspace>['onAddImage'];
    resolveAttachment: ComponentProps<typeof EditorWorkspace>['resolveAttachment'];
    resolveWorkspaceImage: ComponentProps<typeof EditorWorkspace>['resolveWorkspaceImage'];
  };
  actions: {
    onSelectTab: (tab: WorkspaceTab) => void;
    onCloseTab: (tabId: string) => void;
    onSaveBinary: (documentId: string, remote: boolean) => void;
    onDiscardBinary: (documentId: string) => void;
    onDeleteBinary: () => void;
    onDownloadBinary: (document: BinaryDocumentRecord, viewer: string) => void;
    onPrintBinary: (documentId: string) => void;
    onBinarySaveRequestHandled: (documentId: string) => void;
    onSaveBinaryContent: (documentId: string, content: Blob) => Promise<void>;
    onBinaryDirtyChange: (documentId: string, dirty: boolean) => void;
    onBinaryError: (error: Error) => void;
    onSaveNote: () => void;
    onDiscardNote: (documentId: string) => void;
    onDeleteNote: () => void;
    onDownloadNote: (note: DocumentRecord) => void;
    onPrintNote: (note: DocumentRecord) => void;
    onRenameNote: (enteredName: string) => Promise<string | null>;
    onOpenAttachments: (noteId: string) => void;
    onCreateNote: () => void;
    onSaveAsTemplate: () => void;
  };
  status: {
    workingTreeCommitting: boolean;
    saveState: SaveState;
    activeRepositoryId: string;
    noteCanDiscard: boolean;
  };
  appearance: { documentTheme: 'light' | 'dark' | 'auto' };
}


function NoteTitleInput({ note, disabled, onRename }: {
  note: DocumentRecord;
  disabled: boolean;
  onRename: (enteredName: string) => Promise<string | null>;
}) {
  const canonicalTitle = noteTitleFromPath(note.path, note.title || 'Без назви');
  const fileName = note.path ? workspacePathName(note.path) : '';
  const suffix = fileName.startsWith(canonicalTitle) ? fileName.slice(canonicalTitle.length) : '';
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [committing, setCommitting] = useState(false);
  const cancelRef = useRef(false);
  const committingRef = useRef(false);

  const commit = async () => {
    if (cancelRef.current) {
      cancelRef.current = false;
      setDraft(null);
      setError(null);
      return;
    }
    if (draft === null || committingRef.current) return;
    if (draft.trim() === canonicalTitle) {
      setDraft(null);
      setError(null);
      return;
    }
    committingRef.current = true;
    setCommitting(true);
    try {
      const failure = await onRename(draft);
      if (failure) {
        // Preserve the entered text so the user can fix it in place.
        setError(failure);
      } else {
        setDraft(null);
        setError(null);
      }
    } finally {
      committingRef.current = false;
      setCommitting(false);
    }
  };

  return (
    <>
      <span className="document-title-field">
        <input
          className="document-title-input"
          aria-label="Назва нотатки"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? 'document-title-error' : undefined}
          title={disabled
            ? 'Нотатка з неактивного репозиторію: перейменування недоступне, доки не перемкнетеся на нього.'
            : 'Назва файла нотатки. Enter або втрата фокуса перейменує файл; Esc скасовує.'}
          value={draft ?? canonicalTitle}
          disabled={disabled || committing}
          placeholder="Без назви"
          onFocus={() => { if (draft === null) setDraft(canonicalTitle); }}
          onChange={event => { setDraft(event.target.value); setError(null); }}
          onBlur={() => void commit()}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault();
              event.currentTarget.blur();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              cancelRef.current = true;
              event.currentTarget.blur();
            }
          }}
        />
        {suffix && (
          <span className="document-title-suffix" aria-label={`Розширення ${suffix} не змінюється`} title="Розширення не змінюється">
            <Lock size={11} aria-hidden="true" />{suffix}
          </span>
        )}
      </span>
      {error && <span id="document-title-error" className="document-title-error" role="alert">{error}</span>}
    </>
  );
}

export function AppWorkspace(props: AppWorkspaceProps) {
  const { snapshot: workspaceSnapshot, activeRepositoryId, activeTab, activeTabElementRef } = props.workspace;
  const { notes, binaryDocuments, binaryUiState, binarySaveRequests, activeNote, activeBinaryDocument, activeBinaryUi, activeBinaryHandler, binaryHandlers } = props.documents;
  const { editor, actions, status, appearance } = props;

  return (
    <section className="document-area">
      <div className="document-tabs" role="tablist" aria-label="Відкриті документи">
        {workspaceSnapshot?.tabs.map(tab => {
          const documentId = workspaceTabDocumentId(tab);
          const isNote = workspaceTabDocumentType(tab) === 'note';
          const note = isNote ? notes.find(item => item.id === documentId) : null;
          const binary = !isNote ? binaryDocuments[documentId] : null;
          const title = note
            ? noteTitleFromPath(note.path, note.title || 'Без назви')
            : binary
              ? (binary.path ? workspacePathName(binary.path) : binary.title)
              : tab.title || 'Без назви';
          const inactive = tab.repositoryId !== activeRepositoryId;
          const tabRepository = workspaceSnapshot.repositories.find(repository => repository.id === tab.repositoryId);
          const tabContextTitle = tabRepository
            ? `Репозиторій: ${tabRepository.owner}/${tabRepository.name}${inactive ? '. Неактивний репозиторій: синхронізація цієї вкладки недоступна, доки не перемкнетеся на нього.' : '.'}`
            : (inactive ? 'Репозиторій не активний. Синхронізація цієї вкладки недоступна.' : title);
          const hasUncommittedChanges = isNote
            ? Boolean(note && note.repositoryId !== 'local-workspace' && note.syncState !== 'clean')
            : Boolean(binary && binary.repositoryId !== 'local-workspace' && (binary.syncState !== 'clean' || binaryUiState[documentId]?.dirty));
          return (
            <div ref={tab.id === workspaceSnapshot.activeTabId ? activeTabElementRef : undefined} className={`document-tab${tab.id === workspaceSnapshot.activeTabId ? ' active' : ''}${inactive ? ' inactive' : ''}`} key={tab.id}>
              <button role="tab" aria-selected={tab.id === workspaceSnapshot.activeTabId} onClick={() => actions.onSelectTab(tab)} title={tabContextTitle}>
                {inactive && <LockKeyhole size={12} />}
                <span>{title}</span>
                <span className={`tab-dirty-indicator${hasUncommittedChanges ? '' : ' is-clean'}`} aria-label={hasUncommittedChanges ? 'Є незбережені зміни' : undefined} aria-hidden={!hasUncommittedChanges} title={hasUncommittedChanges ? 'Є незбережені зміни' : undefined}>•</span>
              </button>
              <button className="tab-close" aria-label="Закрити вкладку" title={`Закрити ${title}`} onClick={() => actions.onCloseTab(tab.id)}><X size={13} /></button>
            </div>
          );
        })}
      </div>

      {activeBinaryDocument && activeBinaryUi && (
        <div className="document-header binary-document-header" aria-label="Дії з документом">
          <div className="document-actions">
            {activeBinaryHandler?.capabilities.edit && (
              <button type="button" className="document-save-button" aria-label="Save" title={activeBinaryDocument.repositoryId === 'local-workspace' ? 'Зберегти документ локально' : 'Зберегти тільки цей файл на GitHub (окремий коміт)'}
                disabled={(activeBinaryDocument.repositoryId !== 'local-workspace' && !activeBinaryUi.dirty && activeBinaryDocument.syncState === 'clean') || activeBinaryUi.saveState === 'saving' || status.workingTreeCommitting || (activeBinaryDocument.repositoryId !== 'local-workspace' && activeTab?.repositoryId !== status.activeRepositoryId)}
                onClick={() => actions.onSaveBinary(activeBinaryDocument.id, activeBinaryDocument.repositoryId !== 'local-workspace')}><Save size={15} />{activeBinaryDocument.repositoryId === 'local-workspace' ? 'Зберегти' : 'Зберегти на GitHub'}</button>
            )}
            {activeBinaryDocument.repositoryId !== 'local-workspace' && (
              <button type="button" className="document-save-button document-discard-button" aria-label="Discard локальні зміни" title="Відкинути локальні зміни й завантажити версію з GitHub"
                disabled={(activeBinaryDocument.syncState === 'clean' && !activeBinaryUi.dirty) || !activeBinaryDocument.baseSha || activeBinaryUi.saveState === 'saving' || status.workingTreeCommitting || activeTab?.repositoryId !== status.activeRepositoryId}
                onClick={() => actions.onDiscardBinary(activeBinaryDocument.id)}><RotateCcw size={15} />Discard</button>
            )}
            <DocumentActions
              onDownload={activeBinaryHandler?.capabilities.export
                ? () => actions.onDownloadBinary(activeBinaryDocument, activeBinaryHandler.viewer)
                : undefined}
              onPrint={activeBinaryHandler?.capabilities.print
                ? () => actions.onPrintBinary(activeBinaryDocument.id)
                : undefined}
            />
            <button className="icon-button delete-note-button" aria-label="Видалити документ" title="Видалити документ" onClick={actions.onDeleteBinary}><Trash2 size={16} /></button>
          </div>
        </div>
      )}

      {activeNote && (
        <div className="document-header">
          <div className="document-title-wrap">
            <div className="breadcrumb" aria-label="Шлях до нотатки">
              {(activeNote.path?.split('/').filter(Boolean).slice(0, -1) ?? []).map((segment, index) => (
                <span className="breadcrumb-folder" key={index}><span className="breadcrumb-separator">/</span><span className="breadcrumb-folder-name" title={segment}>{segment}</span></span>
              ))}
              <span className="breadcrumb-separator">/</span>
              <NoteTitleInput
                key={`${activeNote.id}:${activeNote.path ?? ''}`}
                note={activeNote}
                disabled={!activeNote.path || activeTab?.repositoryId !== status.activeRepositoryId}
                onRename={actions.onRenameNote}
              />
            </div>
          </div>
          <div className="document-actions">
            {activeNote.repositoryId === 'local-workspace'
              ? <button type="button" className="document-save-button" aria-label="Save" title="Зберегти нотатку локально" disabled={status.workingTreeCommitting || status.saveState === 'saving'} onClick={actions.onSaveNote}><Save size={15} />Зберегти</button>
              : <>
                  <button type="button" className="document-save-button" aria-label="Save" title="Зберегти тільки цю нотатку на GitHub (окремий коміт). Інші зміни ще не будуть збережені на GitHub." disabled={activeNote.syncState === 'clean' || status.workingTreeCommitting || status.saveState === 'saving' || activeTab?.repositoryId !== status.activeRepositoryId} onClick={actions.onSaveNote}><Save size={15} />Зберегти на GitHub</button>
                  <button type="button" className="document-save-button document-discard-button" aria-label="Discard локальні зміни" title="Відкинути локальні зміни й завантажити версію з GitHub"
                    disabled={!status.noteCanDiscard || !activeNote.baseSha || status.workingTreeCommitting || status.saveState === 'saving' || activeTab?.repositoryId !== status.activeRepositoryId}
                    onClick={() => actions.onDiscardNote(activeNote.id)}><RotateCcw size={15} />Discard</button>
                </>}
            <DocumentActions onDownload={() => actions.onDownloadNote(activeNote)} onPrint={() => actions.onPrintNote(activeNote)} />
            <button className="icon-button delete-note-button" aria-label="Видалити нотатку" title="Видалити нотатку" onClick={actions.onDeleteNote}><Trash2 size={16} /></button>
            <button className="attachment-button" type="button" onClick={actions.onSaveAsTemplate}>Зберегти як шаблон</button>
            <button className="attachment-button" type="button" aria-label="Вкладені файли" title="Керувати вкладеними файлами нотатки" onClick={() => actions.onOpenAttachments(activeNote.id)}><Paperclip size={16} />Вкладені файли</button>
          </div>
        </div>
      )}

      <div className="workspace-document-stack">
        {workspaceSnapshot?.tabs.filter(tab => workspaceTabDocumentType(tab) === 'binary').map(tab => {
          const documentId = workspaceTabDocumentId(tab);
          const document = binaryDocuments[documentId];
          if (!document) return null;
          const handler = binaryHandlers[documentId];
          if (!handler) return null;
          const { viewer, capabilities } = handler;
          const ui = binaryUiState[documentId] ?? { dirty: false, saveState: 'saved' as SaveState, printRequest: 0, downloadRequest: 0 };
          const active = tab.id === workspaceSnapshot.activeTabId;
          const save = async (content: Blob) => actions.onSaveBinaryContent(documentId, content);
          const dirty = (value: boolean) => actions.onBinaryDirtyChange(documentId, value);
          const error = (value: Error) => actions.onBinaryError(value);
          return (
            <div key={`${tab.id}:${document.updatedAt}`} className="workspace-document-panel" style={{ display: active ? 'flex' : 'none' }} aria-hidden={!active}>
              {viewer === 'image' ? (
                <RetryableDocumentViewer
                  loader={loadImageDocumentViewer}
                  viewerProps={{ document, onViewerError: undefined }}
                  title={document.title}
                  onClose={() => actions.onCloseTab(tab.id)}
                  fallback={<div className="office-viewer-loading">Завантаження переглядача зображень…</div>}
                />
              ) : viewer === 'pdf' ? (
                <RetryableDocumentViewer
                  loader={loadPdfDocumentViewer}
                  viewerProps={{ document, printRequest: ui.printRequest, onViewerError: undefined }}
                  title={document.title}
                  onClose={() => actions.onCloseTab(tab.id)}
                  fallback={<div className="office-viewer-loading">Завантаження переглядача PDF…</div>}
                />
              ) : viewer === 'html' ? (
                <RetryableDocumentViewer
                  loader={loadHtmlDocumentViewer}
                  viewerProps={{
                    document, editable: capabilities.edit, theme: appearance.documentTheme,
                    onSave: save, onDirtyChange: dirty, onError: error, onViewerError: undefined,
                    printRequest: ui.printRequest, downloadRequest: ui.downloadRequest,
                    saveRequest: binarySaveRequests[documentId] ?? 0,
                    onSaveRequestHandled: () => actions.onBinarySaveRequestHandled(documentId),
                  }}
                  title={document.title}
                  onClose={() => actions.onCloseTab(tab.id)}
                  fallback={<div className="office-viewer-loading">Завантаження редактора HTML…</div>}
                />
              ) : viewer === 'text' ? (
                <RetryableDocumentViewer
                  loader={loadTextDocumentViewer}
                  viewerProps={{
                    document, editable: capabilities.edit, onSave: save, onDirtyChange: dirty, onError: error, onViewerError: undefined,
                    printRequest: ui.printRequest, downloadRequest: ui.downloadRequest,
                    saveRequest: binarySaveRequests[documentId] ?? 0,
                    onSaveRequestHandled: () => actions.onBinarySaveRequestHandled(documentId),
                    editorSettings: {
                      fontSize: editor.fontSize,
                      lineWrapping: editor.lineWrapping,
                      lineNumbers: editor.lineNumbersEnabled,
                      tabWidth: editor.tabWidth,
                      indentationStyle: editor.indentationStyle,
                      spellcheck: editor.spellcheck,
                    },
                  }}
                  title={document.title}
                  onClose={() => actions.onCloseTab(tab.id)}
                  fallback={<div className="office-viewer-loading">Завантаження текстового редактора…</div>}
                />
              ) : viewer === 'office' ? (
                <RetryableDocumentViewer
                  loader={loadOfficeDocumentViewer}
                  viewerProps={{
                    document, editable: capabilities.edit, onSave: save, onDirtyChange: dirty, onError: error,
                    printRequest: ui.printRequest, downloadRequest: ui.downloadRequest,
                    saveRequest: binarySaveRequests[documentId] ?? 0,
                    onSaveRequestHandled: () => actions.onBinarySaveRequestHandled(documentId),
                  }}
                  title={document.title}
                  onClose={() => actions.onCloseTab(tab.id)}
                  fallback={<div className="office-viewer-loading">Завантаження редактора документа…</div>}
                />
              ) : (
                <div className="unsupported-document-viewer" role="status"><strong>{document.title}</strong><p>Перегляд цього формату поки не підтримується. Оригінальний файл можна завантажити.</p></div>
              )}
            </div>
          );
        })}
        {activeNote && (
          <div className="workspace-document-panel">
            <EditorWorkspace documentId={activeNote.id} editorStates={editor.editorStates} backlinks={editor.backlinks}
              onOpenBacklink={editor.onOpenBacklink} onOpenWorkspaceLink={editor.onOpenWorkspaceLink} linkSuggestions={editor.linkSuggestions}
              scrollPosition={editor.scrollPosition} onScrollPositionChange={editor.onScrollPositionChange} mode={editor.mode} onModeChange={editor.onModeChange}
              lineWrapping={editor.lineWrapping} lineNumbersEnabled={editor.lineNumbersEnabled} fontSize={editor.fontSize}
              tabWidth={editor.tabWidth} indentationStyle={editor.indentationStyle} spellcheck={editor.spellcheck}
              outlineOpenByDefault={editor.outlineOpenByDefault} minimapOpenByDefault={editor.minimapOpenByDefault}
              content={activeNote.content} onContentChange={editor.onContentChange} onAddImage={editor.onAddImage}
              resolveAttachment={editor.resolveAttachment} notePath={activeNote.path ?? ''} resolveWorkspaceImage={editor.resolveWorkspaceImage}
              searchNavigation={editor.searchNavigation?.documentId === activeNote.id ? editor.searchNavigation : undefined} />
          </div>
        )}
        {!activeNote && !activeBinaryDocument && (
          <div className="empty-workspace" role="region" aria-labelledby="empty-workspace-title">
            <div className="empty-workspace-content">
              <div className="empty-workspace-icon" aria-hidden="true"><FilePlus2 size={22} /></div>
              <h2 id="empty-workspace-title">Немає відкритого документа</h2>
              <p>Оберіть файл у списку або створіть нову нотатку.</p>
              <button type="button" className="empty-workspace-create" onClick={actions.onCreateNote} disabled={status.saveState === 'loading' || !status.activeRepositoryId}><Plus size={16} />Створити нотатку</button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

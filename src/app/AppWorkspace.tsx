import { lazy, Suspense, type ComponentProps } from 'react';
import { LockKeyhole, Paperclip, Plus, RotateCcw, Save, Trash2, X, FilePlus2 } from 'lucide-react';
import type { WorkspaceSnapshot, WorkspaceTab } from '../core/domain/workspace';
import { workspaceTabDocumentId, workspaceTabDocumentType } from '../core/domain/workspace';
import type { BinaryDocumentRecord, DocumentRecord } from '../core/domain/document-source';
import type { SearchMatchRange } from '../modules/search/search-query';
import type { EditorMode } from '../modules/editor/types';
import { EditorWorkspace } from '../modules/editor/EditorWorkspace';
import { findBacklinks, type BacklinkItem } from '../modules/editor/backlinks';
import type { DocumentScrollPosition } from '../modules/editor/navigation/scroll-position';
import type { WorkspaceLinkTarget } from '../modules/editor/wiki-links';
import { DocumentActions } from '../modules/documents/DocumentActions';
import { resolveDocumentOpenTarget } from '../core/domain/document-opening';
import { downloadDocument } from '../modules/documents/document-download';
import { printMarkdownDocument } from '../modules/documents/markdown-print';

const OfficeDocumentViewer = lazy(() => import('../modules/documents/OfficeDocumentViewer').then(module => ({ default: module.OfficeDocumentViewer })));
const HtmlDocumentViewer = lazy(() => import('../modules/documents/html/HtmlDocumentViewer').then(module => ({ default: module.HtmlDocumentViewer })));
const PdfDocumentViewer = lazy(() => import('../modules/documents/PdfDocumentViewer').then(module => ({ default: module.PdfDocumentViewer })));
const ImageDocumentViewer = lazy(() => import('../modules/documents/ImageDocumentViewer').then(module => ({ default: module.ImageDocumentViewer })));

type SaveState = 'loading' | 'saved' | 'pending' | 'saving' | 'error';
type BinaryUiState = { dirty: boolean; saveState: SaveState; printRequest: number; downloadRequest: number };

export interface AppWorkspaceProps {
  workspace: WorkspaceSnapshot | null;
  activeRepositoryId: string;
  notes: DocumentRecord[];
  binaryDocuments: Record<string, BinaryDocumentRecord>;
  binaryUiState: Record<string, BinaryUiState>;
  binarySaveRequests: Record<string, number>;
  activeNote: DocumentRecord | null;
  activeBinaryDocument: BinaryDocumentRecord | null;
  activeBinaryUi: BinaryUiState | null;
  activeTab: WorkspaceTab | null;
  activeTabElementRef: ComponentProps<'div'>['ref'];
  editor: {
    editorStates: Map<string, Parameters<ComponentProps<typeof EditorWorkspace>['onScrollPositionChange']>[1] extends never ? never : import('@codemirror/state').EditorState>;
    scrollPosition?: DocumentScrollPosition;
    mode: EditorMode;
    lineWrapping: boolean;
    lineNumbersEnabled: boolean;
    fontSize: number;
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
    onUpdateNoteTitle: (title: string) => void;
    onOpenAttachments: (noteId: string) => void;
    onCreateNote: () => void;
  };
  status: {
    workingTreeCommitting: boolean;
    saveState: SaveState;
    activeRepositoryId: string;
  };
}

export function AppWorkspace(props: AppWorkspaceProps) {
  const { workspace, activeRepositoryId, notes, binaryDocuments, binaryUiState, binarySaveRequests, activeNote, activeBinaryDocument, activeBinaryUi, activeTab, activeTabElementRef, editor, actions, status } = props;

  return (
    <section className="document-area">
      <div className="document-tabs" role="tablist" aria-label="Відкриті документи">
        {workspace?.tabs.map(tab => {
          const documentId = workspaceTabDocumentId(tab);
          const isNote = workspaceTabDocumentType(tab) === 'note';
          const note = isNote ? notes.find(item => item.id === documentId) : null;
          const binary = !isNote ? binaryDocuments[documentId] : null;
          const title = note?.title || binary?.title || tab.title || 'Без назви';
          const inactive = tab.repositoryId !== activeRepositoryId;
          const tabRepository = workspace.repositories.find(repository => repository.id === tab.repositoryId);
          const tabContextTitle = tabRepository
            ? `Репозиторій: ${tabRepository.owner}/${tabRepository.name}${inactive ? '. Неактивний репозиторій: синхронізація цієї вкладки недоступна, доки не перемкнетеся на нього.' : '.'}`
            : (inactive ? 'Репозиторій не активний. Синхронізація цієї вкладки недоступна.' : title);
          const hasUncommittedChanges = isNote
            ? Boolean(note && note.repositoryId !== 'local-workspace' && note.syncState !== 'clean')
            : Boolean(binary && binary.repositoryId !== 'local-workspace' && (binary.syncState !== 'clean' || binaryUiState[documentId]?.dirty));
          return (
            <div ref={tab.id === workspace.activeTabId ? activeTabElementRef : undefined} className={`document-tab${tab.id === workspace.activeTabId ? ' active' : ''}${inactive ? ' inactive' : ''}`} key={tab.id}>
              <button role="tab" aria-selected={tab.id === workspace.activeTabId} onClick={() => actions.onSelectTab(tab)} title={tabContextTitle}>
                {inactive && <LockKeyhole size={12} />}
                <span>{title}</span>
                {hasUncommittedChanges && <span className="tab-dirty-indicator" aria-label="Є незбережені зміни" title="Є незбережені зміни">•</span>}
              </button>
              <button className="tab-close" aria-label="Закрити вкладку" title={`Закрити ${title}`} onClick={() => actions.onCloseTab(tab.id)}><X size={13} /></button>
            </div>
          );
        })}
      </div>

      {activeBinaryDocument && activeBinaryUi && (
        <div className="document-header binary-document-header" aria-label="Дії з документом">
          <div className="document-actions">
            {resolveDocumentOpenTarget(activeBinaryDocument.title, activeBinaryDocument.mediaType).handler.capabilities.edit && (
              <button type="button" className="document-save-button" aria-label="Save" title={activeBinaryDocument.repositoryId === 'local-workspace' ? 'Зберегти документ локально' : 'Зберегти цей файл на GitHub'}
                disabled={(activeBinaryDocument.repositoryId !== 'local-workspace' && !activeBinaryUi.dirty && activeBinaryDocument.syncState === 'clean') || activeBinaryUi.saveState === 'saving' || status.workingTreeCommitting || (activeBinaryDocument.repositoryId !== 'local-workspace' && activeTab?.repositoryId !== status.activeRepositoryId)}
                onClick={() => actions.onSaveBinary(activeBinaryDocument.id, activeBinaryDocument.repositoryId !== 'local-workspace')}><Save size={15} />Save</button>
            )}
            {activeBinaryDocument.repositoryId !== 'local-workspace' && (
              <button type="button" className="document-save-button document-discard-button" aria-label="Discard локальні зміни" title="Відкинути локальні зміни й завантажити версію з GitHub"
                disabled={(activeBinaryDocument.syncState === 'clean' && !activeBinaryUi.dirty) || !activeBinaryDocument.baseSha || activeBinaryUi.saveState === 'saving' || status.workingTreeCommitting || activeTab?.repositoryId !== status.activeRepositoryId}
                onClick={() => actions.onDiscardBinary(activeBinaryDocument.id)}><RotateCcw size={15} />Discard</button>
            )}
            <DocumentActions
              onDownload={resolveDocumentOpenTarget(activeBinaryDocument.title, activeBinaryDocument.mediaType).handler.capabilities.export
                ? () => actions.onDownloadBinary(activeBinaryDocument, resolveDocumentOpenTarget(activeBinaryDocument.title, activeBinaryDocument.mediaType).handler.viewer)
                : undefined}
              onPrint={resolveDocumentOpenTarget(activeBinaryDocument.title, activeBinaryDocument.mediaType).handler.capabilities.print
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
              <input className="document-title-input" aria-label="Назва нотатки" value={activeNote.title} onChange={event => actions.onUpdateNoteTitle(event.target.value)} placeholder="Без назви" />
            </div>
          </div>
          <div className="document-actions">
            {activeNote.repositoryId === 'local-workspace'
              ? <button type="button" className="document-save-button" aria-label="Save" title="Зберегти нотатку локально" disabled={status.workingTreeCommitting || status.saveState === 'saving'} onClick={actions.onSaveNote}><Save size={15} />Save</button>
              : <>
                  <button type="button" className="document-save-button" aria-label="Save" title="Зберегти цей файл на GitHub" disabled={activeNote.syncState === 'clean' || status.workingTreeCommitting || status.saveState === 'saving' || activeTab?.repositoryId !== status.activeRepositoryId} onClick={actions.onSaveNote}><Save size={15} />Save</button>
                  <button type="button" className="document-save-button document-discard-button" aria-label="Discard локальні зміни" title="Відкинути локальні зміни й завантажити версію з GitHub"
                    disabled={(activeNote.syncState === 'clean') || !activeNote.baseSha || status.workingTreeCommitting || status.saveState === 'saving' || activeTab?.repositoryId !== status.activeRepositoryId}
                    onClick={() => actions.onDiscardNote(activeNote.id)}><RotateCcw size={15} />Discard</button>
                </>}
            <DocumentActions onDownload={() => actions.onDownloadNote(activeNote)} onPrint={() => actions.onPrintNote(activeNote)} />
            <button className="icon-button delete-note-button" aria-label="Видалити нотатку" title="Видалити нотатку" onClick={actions.onDeleteNote}><Trash2 size={16} /></button>
            <button className="attachment-button" type="button" aria-label="Вкладені файли" title="Керувати вкладеними файлами нотатки" onClick={() => actions.onOpenAttachments(activeNote.id)}><Paperclip size={16} />Вкладені файли</button>
          </div>
        </div>
      )}

      <div className="workspace-document-stack">
        {workspace?.tabs.filter(tab => workspaceTabDocumentType(tab) === 'binary').map(tab => {
          const documentId = workspaceTabDocumentId(tab);
          const document = binaryDocuments[documentId];
          if (!document) return null;
          const { viewer, capabilities } = resolveDocumentOpenTarget(document.title, document.mediaType).handler;
          const ui = binaryUiState[documentId] ?? { dirty: false, saveState: 'saved' as SaveState, printRequest: 0, downloadRequest: 0 };
          const active = tab.id === workspace.activeTabId;
          const save = async (content: Blob) => actions.onSaveBinaryContent(documentId, content);
          const dirty = (value: boolean) => actions.onBinaryDirtyChange(documentId, value);
          const error = (value: Error) => actions.onBinaryError(value);
          return (
            <div key={`${tab.id}:${document.updatedAt}`} className="workspace-document-panel" style={{ display: active ? 'flex' : 'none' }} aria-hidden={!active}>
              {viewer === 'image' ? <Suspense fallback={<div className="office-viewer-loading">Завантаження переглядача зображень…</div>}><ImageDocumentViewer document={document} /></Suspense>
                : viewer === 'pdf' ? <Suspense fallback={<div className="office-viewer-loading">Завантаження переглядача PDF…</div>}><PdfDocumentViewer document={document} printRequest={ui.printRequest} /></Suspense>
                  : viewer === 'html' ? <Suspense fallback={<div className="office-viewer-loading">Завантаження редактора HTML…</div>}>
                    <HtmlDocumentViewer document={document} editable={capabilities.edit} theme={propsThemePlaceholder} onSave={save} onDirtyChange={dirty} onError={error} printRequest={ui.printRequest} downloadRequest={ui.downloadRequest} saveRequest={binarySaveRequests[documentId] ?? 0} onSaveRequestHandled={() => actions.onBinarySaveRequestHandled(documentId)} />
                  </Suspense>
                    : viewer === 'office' ? <Suspense fallback={<div className="office-viewer-loading">Завантаження редактора документа…</div>}>
                      <OfficeDocumentViewer document={document} editable={capabilities.edit} onSave={save} onDirtyChange={dirty} onError={error} printRequest={ui.printRequest} downloadRequest={ui.downloadRequest} saveRequest={binarySaveRequests[documentId] ?? 0} onSaveRequestHandled={() => actions.onBinarySaveRequestHandled(documentId)} />
                    </Suspense>
                      : <div className="unsupported-document-viewer" role="status"><strong>{document.title}</strong><p>Перегляд цього формату поки не підтримується. Оригінальний файл можна завантажити.</p></div>}
            </div>
          );
        })}
        {activeNote && (
          <div className="workspace-document-panel">
            <EditorWorkspace documentId={activeNote.id} editorStates={editor.editorStates} backlinks={editor.backlinks}
              onOpenBacklink={editor.onOpenBacklink} onOpenWorkspaceLink={editor.onOpenWorkspaceLink} linkSuggestions={editor.linkSuggestions}
              scrollPosition={editor.scrollPosition} onScrollPositionChange={editor.onScrollPositionChange} mode={editor.mode} onModeChange={editor.onModeChange}
              lineWrapping={editor.lineWrapping} lineNumbersEnabled={editor.lineNumbersEnabled} fontSize={editor.fontSize}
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
              <button type="button" className="empty-workspace-create" onClick={actions.onCreateNote} disabled={status.saveState === 'loading'}><Plus size={16} />Створити нотатку</button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

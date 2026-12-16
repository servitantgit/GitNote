import { useEffect, useMemo, useRef, useState } from 'react';
import { createViewerController, DocViewer, useViewerState, type ThemeMode } from '../../../vendor/office-engine';
import type { BinaryDocumentRecord } from '../../../core/domain/document-source';
import { downloadDocument } from '../document-download';

interface Props {
  document: BinaryDocumentRecord;
  editable?: boolean;
  theme: ThemeMode;
  onSave: (content: Blob) => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  onError: (error: Error) => void;
  onViewerError?: (error: Error) => void;
  printRequest: number;
  downloadRequest: number;
  saveRequest: number;
  onSaveRequestHandled: () => void;
}

export function HtmlDocumentViewer({ document, editable = true, theme, onSave, onDirtyChange, onError, onViewerError, printRequest, downloadRequest, saveRequest, onSaveRequestHandled }: Props) {
  const controller = useMemo(() => createViewerController(), []);
  const viewerState = useViewerState(controller);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const savedBlob = useRef<Blob | null>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const [allowActiveContent, setAllowActiveContent] = useState(false);
  const activeContentToggle = (
    <button
      type="button"
      className="de-mode"
      data-testid="html-preview-active-content-toggle"
      aria-label={allowActiveContent ? 'Вимкнути активний вміст' : 'Дозволити скрипти й мережу'}
      aria-pressed={allowActiveContent}
      title={allowActiveContent
        ? 'Скрипти та зовнішні запити дозволені для цього перегляду. Натисніть, щоб повернути безпечний режим.'
        : 'Безпечний режим блокує скрипти та зовнішні запити. Увімкнення може передати вміст документа зовнішнім серверам.'}
      onClick={() => setAllowActiveContent(value => !value)}
    >
      {allowActiveContent ? 'Активний вміст увімкнено' : 'Дозволити скрипти й мережу'}
    </button>
  );

  useEffect(() => {
    if (printRequest > 0 && !viewerState.loading && viewerState.kind) {
      rootRef.current?.querySelector<HTMLIFrameElement>('[data-testid="sandboxed-html-preview"]')?.contentWindow?.postMessage('gitnote:print', '*');
    }
  }, [controller, printRequest, viewerState.loading, viewerState.kind]);

  useEffect(() => {
    if (saveRequest === 0 || viewerState.loading || !viewerState.kind) return;
    onSaveRequestHandled();
    void controller.save().catch(error => onErrorRef.current(error instanceof Error ? error : new Error(String(error))));
  }, [controller, onSaveRequestHandled, saveRequest, viewerState.loading, viewerState.kind]);

  useEffect(() => {
    if (downloadRequest === 0 || viewerState.loading || !viewerState.kind) return;
    void controller.save().then(() => {
      if (savedBlob.current) downloadDocument(savedBlob.current, document.title);
    }).catch(error => onErrorRef.current(error instanceof Error ? error : new Error(String(error))));
  }, [controller, downloadRequest, document.title, viewerState.loading, viewerState.kind]);

  return (
    <div
      ref={rootRef}
      className="html-document-viewer"
      data-testid="html-document-viewer"
      style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', overflow: 'hidden' }}
    >
      <DocViewer
        src={document.content}
        name={document.title}
        editable={editable}
        theme={theme}
        htmlPreview
        htmlPreviewAllowActiveContent={allowActiveContent}
        toolbarExtra={activeContentToggle}
        allowSave
        hideSaveAction
        allowDownload
        fileMenu={false}
        controller={controller}
        onSave={async content => {
          savedBlob.current = content;
          await onSave(content);
        }}
        onDirtyChange={onDirtyChange}
        onError={onError}
        onLoadError={onViewerError}
        style={{ width: '100%', height: '100%' }}
      />
    </div>
  );
}

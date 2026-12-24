import { useEffect, useRef, useState } from 'react';
import type { BinaryDocumentRecord } from '../../core/domain/document-source';
import { downloadDocument } from './document-download';
import {
  decodePlainTextBlob,
  encodePlainText,
  plainTextEncodingLabel,
  type DecodedPlainText,
} from './plain-text-codec';

interface Props {
  document: BinaryDocumentRecord;
  editable?: boolean;
  onSave: (content: Blob) => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
  onError: (error: Error) => void;
  onViewerError?: (error: Error) => void;
  printRequest: number;
  downloadRequest: number;
  saveRequest: number;
  onSaveRequestHandled: () => void;
}

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; decoded: DecodedPlainText }
  | { status: 'error'; message: string };

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function printPlainText(title: string, text: string): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.position = 'fixed';
  frame.style.right = '0';
  frame.style.bottom = '0';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>`
    + '<style>body{margin:24px;color:#000}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:12pt ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;line-height:1.45}</style>'
    + `</head><body><pre>${escapeHtml(text)}</pre></body></html>`;
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } finally {
      window.setTimeout(() => frame.remove(), 1000);
    }
  };
  document.body.appendChild(frame);
}

/**
 * Plain-text editor (txt, CSV, code, dotfiles, config). Deliberately not the office engine: that
 * engine saves text as .docx, which would silently change the file format.
 * The original encoding and line endings are preserved on save.
 */
export function TextDocumentViewer({
  document,
  editable = true,
  onSave,
  onDirtyChange,
  onError,
  onViewerError,
  printRequest,
  downloadRequest,
  saveRequest,
  onSaveRequestHandled,
}: Props) {
  const [loadState, setLoadState] = useState<LoadState>({ status: 'loading' });
  const [value, setValue] = useState('');
  const originalTextRef = useRef('');
  const originalBlobRef = useRef<Blob>(document.content);
  const valueRef = useRef('');
  valueRef.current = value;
  const loadStateRef = useRef(loadState);
  loadStateRef.current = loadState;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onViewerErrorRef = useRef(onViewerError);
  onViewerErrorRef.current = onViewerError;
  const handledSaveRequestRef = useRef(0);
  const handledPrintRequestRef = useRef(printRequest);
  const handledDownloadRequestRef = useRef(downloadRequest);

  useEffect(() => {
    let cancelled = false;
    setLoadState({ status: 'loading' });
    originalBlobRef.current = document.content;
    void decodePlainTextBlob(document.content).then(decoded => {
      if (cancelled) return;
      originalTextRef.current = decoded.text;
      setValue(decoded.text);
      setLoadState({ status: 'ready', decoded });
      onDirtyChangeRef.current(false);
    }).catch(error => {
      if (cancelled) return;
      const failure = error instanceof Error ? error : new Error(String(error));
      setLoadState({ status: 'error', message: failure.message });
      onViewerErrorRef.current?.(failure);
    });
    return () => { cancelled = true; };
  }, [document.id, document.content]);

  const currentBlob = (): Blob => {
    const state = loadStateRef.current;
    if (state.status !== 'ready') throw new Error('Текстовий файл ще не завантажено.');
    // Untouched file: hand back the exact original bytes, whatever the
    // encoding or mixed line endings were.
    if (valueRef.current === originalTextRef.current) return originalBlobRef.current;
    return encodePlainText(valueRef.current, state.decoded.encoding, state.decoded.lineEnding);
  };

  const saveCurrent = async (): Promise<void> => {
    const content = currentBlob();
    await onSaveRef.current(content);
    originalBlobRef.current = content;
    originalTextRef.current = valueRef.current;
    onDirtyChangeRef.current(false);
  };

  useEffect(() => {
    if (saveRequest === 0 || saveRequest === handledSaveRequestRef.current) return;
    if (loadState.status !== 'ready') return;
    handledSaveRequestRef.current = saveRequest;
    onSaveRequestHandled();
    void saveCurrent().catch(error => {
      onErrorRef.current(error instanceof Error ? error : new Error(String(error)));
    });
    // saveCurrent reads the latest value/decoded state through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveRequest, loadState.status, onSaveRequestHandled]);

  useEffect(() => {
    if (downloadRequest === handledDownloadRequestRef.current) return;
    if (loadState.status !== 'ready') return;
    handledDownloadRequestRef.current = downloadRequest;
    try {
      downloadDocument(currentBlob(), document.title);
    } catch (error) {
      onErrorRef.current(error instanceof Error ? error : new Error(String(error)));
    }
    // currentBlob reads the latest value/decoded state through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [downloadRequest, loadState.status, document.title]);

  useEffect(() => {
    if (printRequest === handledPrintRequestRef.current) return;
    if (loadState.status !== 'ready') return;
    handledPrintRequestRef.current = printRequest;
    printPlainText(document.title, valueRef.current);
  }, [printRequest, loadState.status, document.title]);

  if (loadState.status === 'loading') {
    return (
      <div className="text-document-viewer" data-testid="text-document-viewer">
        <div className="office-viewer-loading" role="status">Завантаження текстового файла…</div>
      </div>
    );
  }

  if (loadState.status === 'error') {
    return (
      <div className="text-document-viewer" data-testid="text-document-viewer">
        <div className="unsupported-document-viewer" role="alert">
          <strong>{document.title}</strong>
          <p>Не вдалося прочитати цей текстовий файл: {loadState.message} Оригінальний файл можна завантажити.</p>
        </div>
      </div>
    );
  }

  const { decoded } = loadState;
  const lineEndingLabel = decoded.lineEnding === 'crlf' ? 'CRLF'
    : decoded.lineEnding === 'cr' ? 'CR'
      : decoded.lineEnding === 'mixed' ? 'змішані кінці рядків' : 'LF';

  return (
    <div className="text-document-viewer" data-testid="text-document-viewer">
      <div className="text-document-toolbar">
        <strong title={document.title}>{document.title}</strong>
        <span>{plainTextEncodingLabel(decoded.encoding)} · {lineEndingLabel}</span>
      </div>
      <textarea
        className="text-document-editor"
        data-testid="text-document-editor"
        aria-label={`Текстовий документ ${document.title}`}
        value={value}
        readOnly={!editable}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        onChange={event => {
          setValue(event.target.value);
          onDirtyChange(event.target.value !== originalTextRef.current);
        }}
        onKeyDown={event => {
          if ((event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase() === 's') {
            event.preventDefault();
            if (!editable) return;
            void saveCurrent().catch(error => {
              onErrorRef.current(error instanceof Error ? error : new Error(String(error)));
            });
          }
          if (event.key === 'Tab' && editable) {
            event.preventDefault();
            const target = event.currentTarget;
            const { selectionStart, selectionEnd } = target;
            const next = `${value.slice(0, selectionStart)}\t${value.slice(selectionEnd)}`;
            setValue(next);
            onDirtyChange(next !== originalTextRef.current);
            requestAnimationFrame(() => {
              target.selectionStart = selectionStart + 1;
              target.selectionEnd = selectionStart + 1;
            });
          }
        }}
      />
    </div>
  );
}

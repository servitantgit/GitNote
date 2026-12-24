import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { BinaryDocumentRecord } from '../../core/domain/document-source';
import type { IndentationStyle } from '../settings/preferences';
import { downloadDocument } from './document-download';
import {
  decodePlainTextBlob,
  encodePlainText,
  plainTextEncodingLabel,
  type DecodedPlainText,
} from './plain-text-codec';

export interface TextEditorSettings {
  fontSize: number;
  lineWrapping: boolean;
  lineNumbers: boolean;
  tabWidth: number;
  indentationStyle: IndentationStyle;
  spellcheck: boolean;
}

const DEFAULT_EDITOR_SETTINGS: TextEditorSettings = {
  fontSize: 14,
  lineWrapping: true,
  lineNumbers: false,
  tabWidth: 4,
  indentationStyle: 'tabs',
  spellcheck: false,
};

interface Props {
  document: BinaryDocumentRecord;
  editable?: boolean;
  editorSettings?: TextEditorSettings;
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

function visualColumn(text: string, offset: number, tabWidth: number): number {
  const lineStart = text.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  let column = 0;
  for (const character of text.slice(lineStart, offset)) {
    column += character === '\t' ? tabWidth - (column % tabWidth) : 1;
  }
  return column;
}

interface IndentationResult {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

/**
 * Apply Tab/Shift+Tab without reformatting untouched text. A cursor or a
 * single-line selection inserts one tab or spaces to the next tab stop;
 * a multi-line selection indents/outdents every touched line.
 */
export function applyPlainTextIndentation(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  settings: Pick<TextEditorSettings, 'tabWidth' | 'indentationStyle'>,
  outdent = false,
): IndentationResult {
  const selected = value.slice(selectionStart, selectionEnd);
  if (!outdent && !selected.includes('\n')) {
    const insertion = settings.indentationStyle === 'tabs'
      ? '\t'
      : ' '.repeat(settings.tabWidth - (visualColumn(value, selectionStart, settings.tabWidth) % settings.tabWidth));
    const next = value.slice(0, selectionStart) + insertion + value.slice(selectionEnd);
    const cursor = selectionStart + insertion.length;
    return { value: next, selectionStart: cursor, selectionEnd: cursor };
  }

  const firstLineStart = value.lastIndexOf('\n', Math.max(0, selectionStart - 1)) + 1;
  const effectiveEnd = selectionEnd > selectionStart && value[selectionEnd - 1] === '\n'
    ? selectionEnd - 1
    : selectionEnd;
  const lineStarts: number[] = [];
  for (let index = firstLineStart; index <= effectiveEnd;) {
    lineStarts.push(index);
    const nextNewline = value.indexOf('\n', index);
    if (nextNewline < 0 || nextNewline >= effectiveEnd) break;
    index = nextNewline + 1;
  }

  let next = value;
  let startShift = 0;
  let endShift = 0;
  let cumulativeShift = 0;
  const unit = settings.indentationStyle === 'tabs' ? '\t' : ' '.repeat(settings.tabWidth);

  for (const originalLineStart of lineStarts) {
    const lineStart = originalLineStart + cumulativeShift;
    if (!outdent) {
      next = next.slice(0, lineStart) + unit + next.slice(lineStart);
      cumulativeShift += unit.length;
      if (originalLineStart <= selectionStart) startShift += unit.length;
      if (originalLineStart < selectionEnd || selectionStart === selectionEnd) endShift += unit.length;
      continue;
    }

    const line = next.slice(lineStart);
    const removal = line.startsWith('\t')
      ? 1
      : Math.min(settings.tabWidth, line.match(/^ */)?.[0].length ?? 0);
    if (!removal) continue;
    next = next.slice(0, lineStart) + next.slice(lineStart + removal);
    cumulativeShift -= removal;
    if (originalLineStart < selectionStart) {
      startShift -= Math.min(removal, selectionStart - originalLineStart);
    }
    if (originalLineStart < selectionEnd) {
      endShift -= Math.min(removal, selectionEnd - originalLineStart);
    }
  }

  return {
    value: next,
    selectionStart: Math.max(firstLineStart, selectionStart + startShift),
    selectionEnd: Math.max(firstLineStart, selectionEnd + endShift),
  };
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
  editorSettings = DEFAULT_EDITOR_SETTINGS,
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
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterInnerRef = useRef<HTMLDivElement | null>(null);
  const mirrorRef = useRef<HTMLDivElement | null>(null);
  const [lineHeights, setLineHeights] = useState<number[]>([]);
  const [editorViewport, setEditorViewport] = useState({ width: 0, height: 0, scrollTop: 0 });
  const lines = useMemo(() => value.split('\n'), [value]);
  const singleLineHeight = editorSettings.fontSize * 1.6;
  // Only lines that can actually wrap need a hidden mirror node. Mirroring a
  // whole large log on every keystroke would make the gutter cost more than
  // the textarea it annotates. 0.65em is a conservative monospace advance:
  // lines under this capacity cannot wrap at the measured content width.
  const mirrorEntries = useMemo(() => {
    if (!editorSettings.lineNumbers || !editorSettings.lineWrapping) return [];
    const capacity = editorViewport.width > 0
      ? Math.max(16, Math.floor(editorViewport.width / (editorSettings.fontSize * 0.65)))
      : 16;
    const entries: Array<{ index: number; line: string }> = [];
    lines.forEach((line, index) => {
      if (visualColumn(line, line.length, editorSettings.tabWidth) > capacity) entries.push({ index, line });
    });
    return entries;
  }, [editorSettings.lineNumbers, editorSettings.lineWrapping, editorSettings.fontSize, editorSettings.tabWidth, editorViewport.width, lines]);
  const lineOffsets = useMemo(() => {
    const offsets = new Array<number>(lines.length + 1);
    offsets[0] = 0;
    for (let index = 0; index < lines.length; index += 1) {
      offsets[index + 1] = offsets[index] + (lineHeights[index] ?? singleLineHeight);
    }
    return offsets;
  }, [lines.length, lineHeights, singleLineHeight]);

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

  useLayoutEffect(() => {
    if (!editorSettings.lineNumbers || loadState.status !== 'ready') return;
    const textarea = textareaRef.current;
    const mirror = mirrorRef.current;
    if (!textarea || !mirror) return;

    const measure = () => {
      const style = window.getComputedStyle(textarea);
      const contentWidth = textarea.clientWidth
        - Number.parseFloat(style.paddingLeft)
        - Number.parseFloat(style.paddingRight);
      if (contentWidth <= 0) return;
      setEditorViewport(current => (
        Math.abs(current.width - contentWidth) < 0.5 && current.height === textarea.clientHeight
          ? current
          : { ...current, width: contentWidth, height: textarea.clientHeight }
      ));
      mirror.style.width = `${contentWidth}px`;
      const heights = new Array<number>(lines.length).fill(singleLineHeight);
      Array.from(mirror.children).forEach(child => {
        const element = child as HTMLElement;
        const index = Number(element.dataset.lineIndex);
        if (Number.isInteger(index) && index >= 0 && index < heights.length) {
          heights[index] = Math.max(singleLineHeight, element.getBoundingClientRect().height);
        }
      });
      setLineHeights(current => (
        current.length === heights.length && current.every((height, index) => Math.abs(height - heights[index]) < 0.5)
          ? current
          : heights
      ));
    };

    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(textarea);
    return () => observer.disconnect();
  }, [
    editorSettings.lineNumbers, editorSettings.fontSize, editorSettings.lineWrapping,
    editorSettings.tabWidth, loadState.status, lines, mirrorEntries, singleLineHeight,
  ]);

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
  const editorStyle = {
    fontSize: `${editorSettings.fontSize}px`,
    tabSize: editorSettings.tabWidth,
    whiteSpace: editorSettings.lineWrapping ? 'pre-wrap' : 'pre',
    overflowWrap: editorSettings.lineWrapping ? 'break-word' : 'normal',
  } as CSSProperties;
  const gutterDigits = String(Math.max(1, lines.length)).length;
  const gutterScrollTop = Math.max(0, editorViewport.scrollTop - 18);
  let firstVisibleLine = 0;
  let lastVisibleLine = lines.length - 1;
  if (editorViewport.height > 0 && lines.length > 0) {
    let low = 0;
    let high = lines.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (lineOffsets[middle + 1] <= gutterScrollTop) low = middle + 1;
      else high = middle;
    }
    firstVisibleLine = Math.max(0, low - 5);
    const visibleBottom = gutterScrollTop + editorViewport.height;
    low = firstVisibleLine;
    high = lines.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (lineOffsets[middle] < visibleBottom) low = middle + 1;
      else high = middle;
    }
    lastVisibleLine = Math.min(lines.length - 1, low + 5);
  }
  const visibleLineIndexes = Array.from(
    { length: Math.max(0, lastVisibleLine - firstVisibleLine + 1) },
    (_, offset) => firstVisibleLine + offset,
  );

  return (
    <div className="text-document-viewer" data-testid="text-document-viewer">
      <div className="text-document-toolbar">
        <strong title={document.title}>{document.title}</strong>
        <span>{plainTextEncodingLabel(decoded.encoding)} · {lineEndingLabel}</span>
      </div>
      <div className={`text-document-editor-shell${editorSettings.lineNumbers ? ' has-line-numbers' : ''}`}>
        {editorSettings.lineNumbers && (
          <>
            <div
              className="text-document-line-numbers"
              data-testid="text-document-line-numbers"
              aria-hidden="true"
              style={{
                width: `calc(${gutterDigits}ch + 24px)`,
                fontSize: `${editorSettings.fontSize}px`,
              }}
            >
              <div
                ref={gutterInnerRef}
                className="text-document-line-numbers-inner"
                style={{ height: `${lineOffsets[lines.length] + 36}px` }}
              >
                {visibleLineIndexes.map(index => (
                  <div
                    key={index}
                    className="text-document-line-number"
                    style={{
                      top: `${18 + lineOffsets[index]}px`,
                      height: `${lineHeights[index] ?? singleLineHeight}px`,
                    }}
                  >
                    {index + 1}
                  </div>
                ))}
              </div>
            </div>
            <div
              ref={mirrorRef}
              className="text-document-editor-mirror"
              aria-hidden="true"
              style={editorStyle}
            >
              {mirrorEntries.map(({ index, line }) => (
                <span key={index} data-line-index={index}>{line || '\u00a0'}</span>
              ))}
            </div>
          </>
        )}
        <textarea
          ref={textareaRef}
          className="text-document-editor"
          data-testid="text-document-editor"
          aria-label={`Текстовий документ ${document.title}`}
          value={value}
          readOnly={!editable}
          spellCheck={editorSettings.spellcheck}
          autoCapitalize="off"
          autoCorrect="off"
          wrap={editorSettings.lineWrapping ? 'soft' : 'off'}
          style={editorStyle}
          onScroll={event => {
            const scrollTop = event.currentTarget.scrollTop;
            if (gutterInnerRef.current) {
              gutterInnerRef.current.style.transform = `translateY(${-scrollTop}px)`;
            }
            setEditorViewport(current => (
              Math.abs(current.scrollTop - scrollTop) < singleLineHeight
                ? current
                : { ...current, scrollTop }
            ));
          }}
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
              return;
            }
            if (event.key === 'Tab' && editable) {
              event.preventDefault();
              const target = event.currentTarget;
              const result = applyPlainTextIndentation(
                value,
                target.selectionStart,
                target.selectionEnd,
                editorSettings,
                event.shiftKey,
              );
              setValue(result.value);
              onDirtyChange(result.value !== originalTextRef.current);
              requestAnimationFrame(() => {
                target.selectionStart = result.selectionStart;
                target.selectionEnd = result.selectionEnd;
              });
            }
          }}
        />
      </div>
    </div>
  );
}

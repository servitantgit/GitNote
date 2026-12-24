import { useEffect, useRef, useState } from 'react';
import type { BinaryDocumentRecord } from '../../core/domain/document-source';

interface Props {
  document: BinaryDocumentRecord;
  printRequest: number;
  onViewerError?: (error: Error) => void;
}

/**
 * Android browsers (Chrome/Firefox/Samsung Internet) do not render a PDF
 * inside a page frame: the iframe stays blank or shows a dead placeholder
 * button that does nothing when tapped. The same happens wherever the
 * browser reports no inline PDF viewer. In those cases the only honest
 * surface is a real link the user taps themselves, which hands the file to
 * the system PDF viewer (or downloads it), instead of a frame that can
 * never show the document.
 */
export function canShowPdfInline(): boolean {
  if (typeof navigator === 'undefined') return true;
  if (/Android/i.test(navigator.userAgent)) return false;
  return navigator.pdfViewerEnabled !== false;
}

/** Read-only PDF surface backed by the browser's native PDF viewer. */
export function PdfDocumentViewer({ document, printRequest, onViewerError }: Props) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const loadedRef = useRef(false);
  const pendingPrintRef = useRef(false);
  const onViewerErrorRef = useRef(onViewerError);
  onViewerErrorRef.current = onViewerError;
  const [url, setUrl] = useState('');
  const [inline] = useState(canShowPdfInline);

  useEffect(() => {
    let nextUrl: string;
    try {
      // A PDF imported on Android can arrive with an empty/generic blob type.
      // Handing that to the browser makes it treat the file as a download
      // with no viewer, so always present the bytes as application/pdf.
      const content = document.content.type === 'application/pdf'
        ? document.content
        : new Blob([document.content], { type: 'application/pdf' });
      nextUrl = URL.createObjectURL(content);
    } catch (error) {
      setUrl('');
      onViewerErrorRef.current?.(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    setUrl(nextUrl);
    loadedRef.current = false;
    pendingPrintRef.current = false;
    return () => URL.revokeObjectURL(nextUrl);
  }, [document.id, document.content]);

  const print = () => {
    const target = frameRef.current?.contentWindow;
    if (!target) return;
    target.focus();
    target.print();
  };

  useEffect(() => {
    if (printRequest === 0 || !url) return;
    if (!inline) {
      // No frame to print from on mobile: open the file itself, where the
      // system viewer offers printing. If the popup is blocked, the
      // «Відкрити PDF» link below is the same action as a direct tap.
      window.open(url, '_blank', 'noopener');
      return;
    }
    if (loadedRef.current) print();
    else pendingPrintRef.current = true;
  }, [printRequest, url, inline]);

  if (!inline) {
    return (
      <div className="pdf-document-viewer pdf-document-fallback" data-testid="pdf-document-viewer">
        <div className="pdf-fallback-card">
          <strong>{document.title}</strong>
          <p>Цей браузер не показує PDF усередині сторінки. Відкрийте файл у системному переглядачі або завантажте його.</p>
          {url && (
            <div className="pdf-fallback-actions">
              <a className="pdf-fallback-open" href={url} target="_blank" rel="noopener noreferrer">Відкрити PDF</a>
              <a className="pdf-fallback-download" href={url} download={document.title}>Завантажити</a>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="pdf-document-viewer" data-testid="pdf-document-viewer">
      {url && (
        <iframe
          ref={frameRef}
          className="pdf-document-frame"
          src={url}
          title={document.title}
          onLoad={() => {
            loadedRef.current = true;
            if (pendingPrintRef.current) {
              pendingPrintRef.current = false;
              print();
            }
          }}
        />
      )}
    </div>
  );
}

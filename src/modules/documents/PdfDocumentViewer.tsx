import { useEffect, useRef, useState } from 'react';
import type { BinaryDocumentRecord } from '../../core/domain/document-source';

interface Props {
  document: BinaryDocumentRecord;
  printRequest: number;
  onViewerError?: (error: Error) => void;
}

/** Read-only PDF surface backed by the browser's native PDF viewer. */
export function PdfDocumentViewer({ document, printRequest, onViewerError }: Props) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const loadedRef = useRef(false);
  const pendingPrintRef = useRef(false);
  const onViewerErrorRef = useRef(onViewerError);
  onViewerErrorRef.current = onViewerError;
  const [url, setUrl] = useState('');

  useEffect(() => {
    const nextUrl = URL.createObjectURL(document.content);
    setUrl(nextUrl);
    loadedRef.current = false;
    pendingPrintRef.current = false;
    return () => URL.revokeObjectURL(nextUrl);
  }, [document.id, document.content]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const handleError = () => onViewerErrorRef.current?.(new Error('Не вдалося завантажити PDF-переглядач.'));
    frame.addEventListener('error', handleError);
    return () => frame.removeEventListener('error', handleError);
  }, [url]);

  const print = () => {
    const target = frameRef.current?.contentWindow;
    if (!target) return;
    target.focus();
    target.print();
  };

  useEffect(() => {
    if (printRequest === 0 || !url) return;
    if (loadedRef.current) print();
    else pendingPrintRef.current = true;
  }, [printRequest, url]);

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

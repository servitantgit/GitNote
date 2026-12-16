import { useEffect, useRef, useState } from 'react';
import type { BinaryDocumentRecord } from '../../core/domain/document-source';

interface Props {
  document: BinaryDocumentRecord;
  onViewerError?: (error: Error) => void;
}

/** Read-only viewer for image files stored as ordinary workspace documents. */
export function ImageDocumentViewer({ document, onViewerError }: Props) {
  const [src, setSrc] = useState<string | null>(null);
  const onViewerErrorRef = useRef(onViewerError);
  onViewerErrorRef.current = onViewerError;

  useEffect(() => {
    let url: string;
    try {
      url = URL.createObjectURL(document.content);
      setSrc(url);
    } catch (error) {
      setSrc(null);
      onViewerErrorRef.current?.(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    return () => URL.revokeObjectURL(url);
  }, [document.id, document.content]);

  return (
    <div className="image-document-viewer" role="region" aria-label="Перегляд зображення"
      style={{ display: 'flex', flex: 1, minHeight: 0, overflow: 'auto', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      {src ? <img src={src} alt={document.title} onError={() => onViewerErrorRef.current?.(new Error('Не вдалося завантажити зображення.'))} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} /> : <span>Завантаження зображення…</span>}
    </div>
  );
}

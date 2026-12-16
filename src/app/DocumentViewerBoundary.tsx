import { Component, lazy, Suspense, useMemo, useState, type ComponentType, type ReactNode } from 'react';

interface FailureProps {
  title: string;
  onClose: () => void;
  onRetry: () => void;
}

function DocumentViewerFailure({ title, onClose, onRetry }: FailureProps) {
  return (
    <div className="unsupported-document-viewer document-viewer-error" role="alert">
      <strong>Не вдалося відкрити «{title}».</strong>
      <p>Переглядач завершився з помилкою. Можна повторити спробу або закрити вкладку.</p>
      <div className="document-actions">
        <button type="button" className="document-save-button" onClick={onRetry}>Повторити</button>
        <button type="button" className="document-save-button document-discard-button" onClick={onClose}>Закрити вкладку</button>
      </div>
    </div>
  );
}

interface BoundaryProps extends FailureProps { children: ReactNode }
interface BoundaryState { error: Error | null }

class DocumentViewerErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  render() {
    if (this.state.error) {
      return <DocumentViewerFailure title={this.props.title} onClose={this.props.onClose} onRetry={this.props.onRetry} />;
    }
    return this.props.children;
  }
}

interface RetryableDocumentViewerProps<P extends { onViewerError?: (error: Error) => void }> {
  loader: () => Promise<{ default: ComponentType<P> }>;
  viewerProps: P;
  title: string;
  onClose: () => void;
  fallback: ReactNode;
}

/** Isolates React render/import and explicitly reported async failures to one document panel. */
export function RetryableDocumentViewer<P extends { onViewerError?: (error: Error) => void }>({
  loader, viewerProps, title, onClose, fallback,
}: RetryableDocumentViewerProps<P>) {
  const [attempt, setAttempt] = useState(0);
  const [asyncError, setAsyncError] = useState<Error | null>(null);
  const LazyViewer = useMemo(() => lazy(loader), [loader, attempt]);
  const retry = () => {
    setAsyncError(null);
    setAttempt(value => value + 1);
  };
  const propsWithErrorHandler = {
    ...viewerProps,
    onViewerError: (error: Error) => {
      viewerProps.onViewerError?.(error);
      setAsyncError(error);
    },
  } as P;

  if (asyncError) return <DocumentViewerFailure title={title} onClose={onClose} onRetry={retry} />;

  return (
    <DocumentViewerErrorBoundary key={attempt} title={title} onClose={onClose} onRetry={retry}>
      <Suspense fallback={fallback}><LazyViewer {...propsWithErrorHandler} /></Suspense>
    </DocumentViewerErrorBoundary>
  );
}

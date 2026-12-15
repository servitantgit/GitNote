import {
  Component,
  lazy,
  Suspense,
  useMemo,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';

interface BoundaryProps {
  children: ReactNode;
  title: string;
  onClose: () => void;
  onRetry: () => void;
}

interface BoundaryState {
  error: Error | null;
}

class DocumentViewerErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  private retry = () => {
    this.props.onRetry();
    this.setState({ error: null });
  };

  render() {
    if (this.state.error) {
      return (
        <div className="unsupported-document-viewer document-viewer-error" role="alert">
          <strong>Не вдалося відкрити «{this.props.title}».</strong>
          <p>Переглядач завершився з помилкою. Можна повторити спробу або закрити вкладку.</p>
          <div className="document-actions">
            <button type="button" className="document-save-button" onClick={this.retry}>Повторити</button>
            <button type="button" className="document-save-button document-discard-button" onClick={this.props.onClose}>Закрити вкладку</button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

interface RetryableDocumentViewerProps<P extends object> {
  loader: () => Promise<{ default: ComponentType<P> }>;
  viewerProps: P;
  title: string;
  onClose: () => void;
  fallback: ReactNode;
}

/**
 * Isolates one lazy document viewer. Retry creates a fresh React.lazy wrapper,
 * so a rejected chunk import is attempted again instead of reusing its rejection.
 */
export function RetryableDocumentViewer<P extends object>({
  loader,
  viewerProps,
  title,
  onClose,
  fallback,
}: RetryableDocumentViewerProps<P>) {
  const [attempt, setAttempt] = useState(0);
  const LazyViewer = useMemo(() => lazy(loader), [loader, attempt]);

  return (
    <DocumentViewerErrorBoundary
      title={title}
      onClose={onClose}
      onRetry={() => setAttempt(value => value + 1)}
    >
      <Suspense fallback={fallback}>
        <LazyViewer {...viewerProps} />
      </Suspense>
    </DocumentViewerErrorBoundary>
  );
}

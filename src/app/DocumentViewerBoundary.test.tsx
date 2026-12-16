import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RetryableDocumentViewer } from './DocumentViewerBoundary';

afterEach(() => cleanup());

describe('RetryableDocumentViewer', () => {
  it('catches a rejected lazy import and retries with a fresh loader', async () => {
    let attempts = 0;
    const loader = () => {
      attempts += 1;
      if (attempts === 1) return Promise.reject(new Error('Chunk load failed'));
      return Promise.resolve({ default: ({ label }: { label: string; onViewerError?: (error: Error) => void }) => <div>{label}</div> });
    };
    const onClose = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      render(<><div>Workspace shell remains available</div><RetryableDocumentViewer loader={loader} viewerProps={{ label: 'Viewer recovered', onViewerError: undefined }} title="report.pdf" onClose={onClose} fallback={<div>Loading viewer</div>} /></>);
      expect(screen.getByText('Workspace shell remains available')).toBeTruthy();
      expect((await screen.findByRole('alert')).textContent).toContain('report.pdf');
      fireEvent.click(screen.getByRole('button', { name: 'Повторити' }));
      expect(await screen.findByText('Viewer recovered')).toBeTruthy();
      expect(attempts).toBe(2);
      expect(onClose).not.toHaveBeenCalled();
    } finally { consoleError.mockRestore(); }
  });

  it('routes asynchronous viewer errors to the local fallback and retries only that panel', async () => {
    let attempts = 0;
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const loader = () => {
      const attempt = ++attempts;
      return Promise.resolve({
        default: ({ onViewerError }: { onViewerError?: (error: Error) => void }) => (
          <div><span>Viewer attempt {attempt}</span><button type="button" onClick={() => onViewerError?.(new Error('Image decode failed'))}>Trigger viewer error</button></div>
        ),
      });
    };
    const onClose = vi.fn();
    try {
      render(<><div>Workspace shell remains available</div><div data-testid="sibling-document">Sibling document remains mounted</div><RetryableDocumentViewer loader={loader} viewerProps={{ onViewerError: undefined }} title="broken-image.png" onClose={onClose} fallback={<div>Loading viewer</div>} /></>);
      fireEvent.click(await screen.findByRole('button', { name: 'Trigger viewer error' }));
      expect((await screen.findByRole('alert')).textContent).toContain('broken-image.png');
      expect(screen.getByText('Workspace shell remains available')).toBeTruthy();
      expect(screen.getByTestId('sibling-document')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Повторити' }));
      expect(await screen.findByText('Viewer attempt 2')).toBeTruthy();
      expect(screen.getByTestId('sibling-document')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Trigger viewer error' }));
      await screen.findByRole('alert');
      fireEvent.click(screen.getByRole('button', { name: 'Закрити вкладку' }));
      expect(onClose).toHaveBeenCalledOnce();
      expect(screen.getByTestId('sibling-document')).toBeTruthy();
    } finally { consoleError.mockRestore(); }
  });

  it('keeps a render failure isolated and lets the user close the broken document tab', async () => {
    const onClose = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const loader = () => Promise.resolve({ default: () => { throw new Error('Render failed'); } });
    try {
      render(<><div>Workspace shell remains available</div><RetryableDocumentViewer loader={loader} viewerProps={{ onViewerError: undefined }} title="broken.xlsx" onClose={onClose} fallback={<div>Loading viewer</div>} /></>);
      expect(screen.getByText('Workspace shell remains available')).toBeTruthy();
      expect((await screen.findByRole('alert')).textContent).toContain('broken.xlsx');
      fireEvent.click(screen.getByRole('button', { name: 'Закрити вкладку' }));
      expect(onClose).toHaveBeenCalledOnce();
    } finally { consoleError.mockRestore(); }
  });
});

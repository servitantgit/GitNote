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
      return Promise.resolve({
        default: ({ label }: { label: string }) => <div>{label}</div>,
      });
    };
    const onClose = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      render(
        <>
          <div>Workspace shell remains available</div>
          <RetryableDocumentViewer
          loader={loader}
          viewerProps={{ label: 'Viewer recovered' }}
          title="report.pdf"
          onClose={onClose}
          fallback={<div>Loading viewer</div>}
          />
        </>,
      );

      expect(screen.getByText('Workspace shell remains available')).toBeTruthy();
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain('report.pdf');
      fireEvent.click(screen.getByRole('button', { name: 'Повторити' }));

      expect(await screen.findByText('Viewer recovered')).toBeTruthy();
      expect(attempts).toBe(2);
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it('keeps the failure isolated and lets the user close the broken document tab', async () => {
    const onClose = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const loader = () => Promise.resolve({
      default: () => {
        throw new Error('Render failed');
      },
    });

    try {
      render(
        <>
          <div>Workspace shell remains available</div>
          <RetryableDocumentViewer
          loader={loader}
          viewerProps={{}}
          title="broken.xlsx"
          onClose={onClose}
          fallback={<div>Loading viewer</div>}
          />
        </>,
      );

      expect(screen.getByText('Workspace shell remains available')).toBeTruthy();
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain('broken.xlsx');
      fireEvent.click(screen.getByRole('button', { name: 'Закрити вкладку' }));
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      consoleError.mockRestore();
    }
  });
});

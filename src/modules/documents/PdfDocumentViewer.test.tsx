import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BinaryDocumentRecord } from '../../core/domain/document-source';
import { PdfDocumentViewer } from './PdfDocumentViewer';

const createObjectURL = vi.fn((_blob: Blob) => 'blob:test-pdf');
const revokeObjectURL = vi.fn();

const DESKTOP_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36';

function stubBrowser(userAgent: string, pdfViewerEnabled: boolean) {
  Object.defineProperty(window.navigator, 'userAgent', { configurable: true, get: () => userAgent });
  Object.defineProperty(window.navigator, 'pdfViewerEnabled', { configurable: true, get: () => pdfViewerEnabled });
}

beforeEach(() => {
  class TestURL extends URL {}
  Object.defineProperties(TestURL, {
    createObjectURL: { configurable: true, value: createObjectURL },
    revokeObjectURL: { configurable: true, value: revokeObjectURL },
  });
  vi.stubGlobal('URL', TestURL);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function createPdfDocument(contentType = 'application/pdf'): BinaryDocumentRecord {
  const content = new Blob(['%PDF-1.4 bytes'], { type: contentType });
  return {
    id: 'pdf-document-1',
    repositoryId: 'owner/repo:main',
    title: 'report.pdf',
    path: 'report.pdf',
    mediaType: contentType || 'application/octet-stream',
    size: content.size,
    content,
    syncState: 'clean',
    createdAt: 1,
    updatedAt: 1,
  };
}

describe('PdfDocumentViewer on mobile', () => {
  it('shows a real open link instead of a dead frame when the browser has no inline PDF viewer', async () => {
    stubBrowser(ANDROID_UA, false);
    render(<PdfDocumentViewer document={createPdfDocument()} printRequest={0} />);

    const open = await screen.findByRole('link', { name: 'Відкрити PDF' });
    expect(open.getAttribute('href')).toBe('blob:test-pdf');
    expect(open.getAttribute('target')).toBe('_blank');
    const download = screen.getByRole('link', { name: 'Завантажити' });
    expect(download.getAttribute('href')).toBe('blob:test-pdf');
    expect(download.getAttribute('download')).toBe('report.pdf');
    expect(screen.queryByTitle('report.pdf')).toBeNull();
    expect(document.querySelector('.pdf-document-frame')).toBeNull();
  });

  it('uses the fallback on Android even when pdfViewerEnabled claims inline support', async () => {
    stubBrowser(ANDROID_UA, true);
    render(<PdfDocumentViewer document={createPdfDocument()} printRequest={0} />);

    expect(await screen.findByRole('link', { name: 'Відкрити PDF' })).toBeTruthy();
    expect(document.querySelector('.pdf-document-frame')).toBeNull();
  });

  it('presents typeless imported bytes as application/pdf so the system viewer accepts them', async () => {
    stubBrowser(ANDROID_UA, false);
    render(<PdfDocumentViewer document={createPdfDocument('')} printRequest={0} />);

    await screen.findByRole('link', { name: 'Відкрити PDF' });
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(createObjectURL.mock.calls[0][0].type).toBe('application/pdf');
  });

  it('keeps the inline frame on desktop browsers with a PDF viewer', async () => {
    stubBrowser(DESKTOP_UA, true);
    render(<PdfDocumentViewer document={createPdfDocument()} printRequest={0} />);

    const frame = await screen.findByTitle('report.pdf');
    expect(frame.getAttribute('src')).toBe('blob:test-pdf');
    expect(screen.queryByRole('link', { name: 'Відкрити PDF' })).toBeNull();
  });
});

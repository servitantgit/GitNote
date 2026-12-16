import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BinaryDocumentRecord } from '../../core/domain/document-source';
import { ImageDocumentViewer } from './ImageDocumentViewer';
import { PdfDocumentViewer } from './PdfDocumentViewer';

const createObjectURL = vi.fn(() => 'blob:test-document');
const revokeObjectURL = vi.fn();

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

function createBinaryDocument(title: string, mediaType: string): BinaryDocumentRecord {
  const content = new Blob(['document bytes'], { type: mediaType });
  return {
    id: 'binary-document-1',
    repositoryId: 'owner/repo:main',
    title,
    path: title,
    mediaType,
    size: content.size,
    content,
    syncState: 'clean',
    createdAt: 1,
    updatedAt: 1,
  };
}

describe('asynchronous document viewer errors', () => {
  it('reports image decoding failures to the workspace', async () => {
    const onError = vi.fn();
    render(<ImageDocumentViewer document={createBinaryDocument('photo.png', 'image/png')} onViewerError={onError} />);

    const image = await screen.findByRole('img', { name: 'photo.png' });
    fireEvent.error(image);

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Не вдалося завантажити зображення.',
    }));
  });

  it('reports native PDF iframe load failures to the workspace', async () => {
    const onError = vi.fn();
    render(<PdfDocumentViewer document={createBinaryDocument('report.pdf', 'application/pdf')} printRequest={0} onViewerError={onError} />);

    const frame = await screen.findByTitle('report.pdf');
    fireEvent.error(frame);

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Не вдалося завантажити PDF-переглядач.',
    }));
  });
});

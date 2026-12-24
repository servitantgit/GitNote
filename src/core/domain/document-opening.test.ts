import { describe, expect, it } from 'vitest';
import {
  canImportDocument,
  getImportableDocumentExtensions,
  resolveDocumentOpenTarget,
} from './document-opening';

describe('resolveDocumentOpenTarget', () => {
  it.each([
    ['notes.md', 'text/markdown', 'markdown', 'office', true, true, true],
    ['report.docx', '', 'docx', 'office', true, true, true],
    ['sheet.xlsx', '', 'xlsx', 'office', true, true, true],
    ['slides.pptx', '', 'pptx', 'office', true, true, true],
    ['page.html', 'text/html', 'html', 'html', true, true, true],
    ['scan.pdf', 'application/pdf', 'pdf', 'pdf', true, false, true],
    ['photo.png', 'image/png', 'image', 'image', true, false, false],
    ['notes.txt', 'text/plain', 'text', 'text', true, true, true],
    ['server.log', 'text/plain', 'text', 'text', true, true, true],
    ['movie.mp4', 'video/mp4', 'video', 'unsupported', false, false, false],
    ['bundle.zip', 'application/zip', 'archive', 'unsupported', false, false, false],
    ['unknown.bin', 'application/octet-stream', 'unknown', 'unsupported', false, false, false],
  ] as const)(
    '%s resolves to the expected viewer and operation capabilities',
    (fileName, mediaType, format, viewer, view, edit, print) => {
      const target = resolveDocumentOpenTarget(fileName, mediaType);
      expect(target.format.id).toBe(format);
      expect(target.handler.viewer).toBe(viewer);
      expect(target.handler.capabilities).toMatchObject({
        view,
        edit,
        print,
        export: true,
      });
    },
  );

  it('uses the detected format fallback when the filename has no known extension', () => {
    expect(resolveDocumentOpenTarget('download', 'application/pdf').handler.viewer).toBe('pdf');
  });
});

describe('document import capabilities', () => {
  it('allows only explicitly supported import extensions', () => {
    expect(canImportDocument('report.docx')).toBe(true);
    expect(canImportDocument('note.md')).toBe(true);
    expect(canImportDocument('page.html')).toBe(true);
    expect(canImportDocument('notes.txt')).toBe(true);
    expect(canImportDocument('server.log')).toBe(false);
    expect(canImportDocument('page.htm')).toBe(false);
    expect(canImportDocument('note.markdown')).toBe(false);
    expect(canImportDocument('note.mdown')).toBe(false);
    expect(canImportDocument('note.mkd')).toBe(false);
    expect(canImportDocument('sheet.csv')).toBe(false);
    expect(canImportDocument('movie.mp4')).toBe(false);
    expect(canImportDocument('archive.zip')).toBe(false);
  });

  it('recognizes format aliases without implicitly allowing them in the local picker', () => {
    for (const name of ['note.markdown', 'note.mdown', 'note.mkd']) {
      expect(resolveDocumentOpenTarget(name).format.id).toBe('markdown');
      expect(canImportDocument(name)).toBe(false);
    }
    expect(resolveDocumentOpenTarget('page.htm').format.id).toBe('html');
    expect(canImportDocument('page.htm')).toBe(false);
  });

  it('keeps the file-picker extension list aligned with import handlers', () => {
    expect(getImportableDocumentExtensions()).toEqual([
      'avif', 'bmp', 'docx', 'gif', 'html', 'ico', 'jpeg', 'jpg', 'md',
      'pdf', 'png', 'pptx', 'svg', 'txt', 'webp', 'xlsx',
    ]);
  });
});

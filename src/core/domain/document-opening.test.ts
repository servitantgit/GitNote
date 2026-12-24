import { describe, expect, it } from 'vitest';
import { PLAIN_TEXT_EXTENSIONS, PLAIN_TEXT_FILE_NAMES } from './document-format';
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
    ['.gitignore', 'application/octet-stream', 'text', 'text', true, true, true],
    ['.editorconfig', '', 'text', 'text', true, true, true],
    ['config.json', 'application/json', 'text', 'text', true, true, true],
    ['ci.yaml', '', 'text', 'text', true, true, true],
    ['pyproject.toml', '', 'text', 'text', true, true, true],
    ['data.csv', 'text/csv', 'csv', 'text', true, true, true],
    ['data.tsv', '', 'csv', 'text', true, true, true],
    ['src/app.ts', '', 'text', 'text', true, true, true],
    ['Gemfile', '', 'text', 'text', true, true, true],
    ['.prettierrc', '', 'text', 'text', true, true, true],
    ['yarn.lock', '', 'text', 'text', true, true, true],
    ['guide.adoc', '', 'text', 'text', true, true, true],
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
    expect(canImportDocument('server.log')).toBe(true);
    expect(canImportDocument('.gitignore')).toBe(true);
    expect(canImportDocument('.editorconfig')).toBe(true);
    expect(canImportDocument('config.json')).toBe(true);
    expect(canImportDocument('ci.yaml')).toBe(true);
    expect(canImportDocument('pyproject.toml')).toBe(true);
    expect(canImportDocument('app.ini')).toBe(true);
    expect(canImportDocument('page.htm')).toBe(false);
    expect(canImportDocument('note.markdown')).toBe(false);
    expect(canImportDocument('note.mdown')).toBe(false);
    expect(canImportDocument('note.mkd')).toBe(false);
    expect(canImportDocument('sheet.csv')).toBe(true);
    expect(canImportDocument('sheet.tsv')).toBe(true);
    expect(canImportDocument('src/app.ts')).toBe(true);
    expect(canImportDocument('Gemfile')).toBe(true);
    expect(canImportDocument('.prettierrc')).toBe(true);
    expect(canImportDocument('private.pem')).toBe(false);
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

  it('keeps detection and import aligned for every plain-text format', () => {
    const picker = getImportableDocumentExtensions();
    for (const extension of PLAIN_TEXT_EXTENSIONS) {
      expect(canImportDocument(`file.${extension}`), extension).toBe(true);
      expect(picker, extension).toContain(extension);
      expect(resolveDocumentOpenTarget(`file.${extension}`).handler.viewer).toBe('text');
    }
    for (const name of PLAIN_TEXT_FILE_NAMES) {
      expect(canImportDocument(name), name).toBe(true);
      expect(resolveDocumentOpenTarget(name).handler.viewer, name).toBe('text');
    }
    expect(picker).toEqual(expect.arrayContaining(['csv', 'tsv', 'gitignore', 'prettierrc']));
  });
});

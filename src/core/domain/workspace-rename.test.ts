import { describe, expect, it } from 'vitest';
import { composeWorkspaceCreateName, composeWorkspaceRenameName, noteTitleFromPath, splitWorkspaceRenameName } from './workspace-rename';

describe('workspace rename name splitting', () => {
  it.each([
    ['Звіт.docx', 'file', 'Звіт', '.docx'],
    ['таблиця.xlsx', 'file', 'таблиця', '.xlsx'],
    ['note.md', 'file', 'note', '.md'],
    ['data.csv', 'file', 'data', '.csv'],
    ['app.test.ts', 'file', 'app.test', '.ts'],
    ['archive.tar.gz', 'file', 'archive', '.tar.gz'],
    ['types.d.ts', 'file', 'types', '.d.ts'],
    ['.hidden.txt', 'file', '.hidden', '.txt'],
    ['report.', 'file', 'report', '.'],
    ['README', 'extensionless', 'README', ''],
    ['.gitignore', 'whole-name', '.gitignore', ''],
    ['.env.example', 'whole-name', '.env.example', ''],
    ['Dockerfile', 'whole-name', 'Dockerfile', ''],
    ['Makefile', 'whole-name', 'Makefile', ''],
    ['LICENSE', 'whole-name', 'LICENSE', ''],
  ])('splits %s as %s', (name, kind, baseName, suffix) => {
    expect(splitWorkspaceRenameName(name, 'file')).toMatchObject({ kind, baseName, suffix });
  });

  it('treats a folder name as one editable name, dots included', () => {
    expect(splitWorkspaceRenameName('Reports.2026', 'folder')).toEqual({
      kind: 'folder', baseName: 'Reports.2026', suffix: '', wholeNameProtected: false,
    });
    expect(composeWorkspaceRenameName({
      originalName: 'Reports.2026', nodeKind: 'folder', baseName: 'Reports.2027.final',
    }).name).toBe('Reports.2027.final');
  });
});

describe('composeWorkspaceRenameName', () => {
  it('keeps the locked suffix in normal mode for office, text, code and image files', () => {
    for (const [originalName, baseName, expected] of [
      ['Звіт.docx', 'Звіт за травень', 'Звіт за травень.docx'],
      ['data.csv', 'дані', 'дані.csv'],
      ['app.ts', 'main', 'main.ts'],
      ['photo.png', 'скриншот', 'скриншот.png'],
      ['archive.tar.gz', 'backup-2026', 'backup-2026.tar.gz'],
    ] as const) {
      expect(composeWorkspaceRenameName({ originalName, nodeKind: 'file', baseName })).toMatchObject({
        name: expected, extensionChanged: false,
      });
    }
  });

  it('normalizes a typed copy of the same suffix instead of duplicating it', () => {
    expect(composeWorkspaceRenameName({
      originalName: 'Звіт.docx', nodeKind: 'file', baseName: 'Новий звіт.docx',
    })).toMatchObject({ name: 'Новий звіт.docx', removedTypedSuffix: true });
    expect(composeWorkspaceRenameName({
      originalName: 'Звіт.DOCX', nodeKind: 'file', baseName: 'Новий звіт.docx.docx',
    })).toMatchObject({ name: 'Новий звіт.DOCX', removedTypedSuffix: true });
  });

  it('keeps a different typed ending in the base name without changing the file type', () => {
    expect(composeWorkspaceRenameName({
      originalName: 'Звіт.docx', nodeKind: 'file', baseName: 'Звіт.pdf',
    })).toEqual({
      name: 'Звіт.pdf.docx',
      extensionChanged: false,
      removedTypedSuffix: false,
      typedSuffixKeptInBaseName: '.pdf',
    });
  });

  it('changes, removes and adds an extension only in advanced mode', () => {
    expect(composeWorkspaceRenameName({
      originalName: 'data.csv', nodeKind: 'file', baseName: 'data', extension: '.tsv', advanced: true,
    })).toMatchObject({ name: 'data.tsv', extensionChanged: true });
    expect(composeWorkspaceRenameName({
      originalName: 'data.csv', nodeKind: 'file', baseName: 'data', extension: '', advanced: true,
    })).toMatchObject({ name: 'data', extensionChanged: true });
    expect(composeWorkspaceRenameName({
      originalName: 'README', nodeKind: 'file', baseName: 'README', extension: 'md', advanced: true,
    })).toMatchObject({ name: 'README.md', extensionChanged: true });
    expect(composeWorkspaceRenameName({
      originalName: 'report.', nodeKind: 'file', baseName: 'report', extension: '', advanced: true,
    })).toMatchObject({ name: 'report', extensionChanged: true });
  });

  it('does not let normal mode add an extension to an extensionless file', () => {
    expect(() => composeWorkspaceRenameName({
      originalName: 'README', nodeKind: 'file', baseName: 'README.md',
    })).toThrow('увімкніть «Змінити розширення»');
  });

  it('protects whole-name files until advanced mode replaces the full name', () => {
    expect(composeWorkspaceRenameName({
      originalName: '.gitignore', nodeKind: 'file', baseName: '.gitignore',
    }).name).toBe('.gitignore');
    expect(() => composeWorkspaceRenameName({
      originalName: '.gitignore', nodeKind: 'file', baseName: 'ignore',
    })).toThrow('сама визначає тип файла');
    expect(composeWorkspaceRenameName({
      originalName: 'Dockerfile', nodeKind: 'file', baseName: 'Dockerfile',
      fullName: 'Dockerfile.dev', advanced: true,
    })).toMatchObject({ name: 'Dockerfile.dev', extensionChanged: true });
  });

  it('rejects empty, path-like and dot-only base names', () => {
    for (const baseName of ['', '   ', 'folder/name', 'folder\\name', '.', '..', '.docx', 'report.']) {
      expect(() => composeWorkspaceRenameName({
        originalName: 'Звіт.docx', nodeKind: 'file', baseName,
      }), baseName).toThrow();
    }
    expect(() => composeWorkspaceRenameName({
      originalName: 'data.csv', nodeKind: 'file', baseName: 'data', extension: 'tar..gz', advanced: true,
    })).toThrow('Розширення має бути');
  });
});


describe('one note name and create names', () => {
  it('derives the note title from the file name, never a separate title field', () => {
    expect(noteTitleFromPath('Рахунки/Грудень.md')).toBe('Грудень');
    expect(noteTitleFromPath('README.markdown')).toBe('README');
    expect(noteTitleFromPath(undefined)).toBe('Без назви');
  });

  it('creates notes and office files without doubled or foreign extensions', () => {
    expect(composeWorkspaceCreateName({ enteredName: 'Рахунок', extension: '.md' }).name).toBe('Рахунок.md');
    expect(composeWorkspaceCreateName({ enteredName: 'Рахунок.md', extension: '.md' }))
      .toMatchObject({ name: 'Рахунок.md', removedTypedExtension: true });
    expect(() => composeWorkspaceCreateName({ enteredName: 'Рахунок.docx', extension: '.md' }))
      .toThrow('Тут створюється файл .md');
    expect(() => composeWorkspaceCreateName({ enteredName: 'Рахунок.xlsx', extension: '.docx' }))
      .toThrow('Тут створюється файл .docx');
    expect(composeWorkspaceCreateName({ enteredName: 'Звіт 2026.12', extension: '.md' }).name)
      .toBe('Звіт 2026.12.md');
    expect(() => composeWorkspaceCreateName({ enteredName: '.md', extension: '.md' })).toThrow('лише з розширення');
  });

  it('validates folder create names with the shared validator', () => {
    expect(composeWorkspaceCreateName({ enteredName: 'Reports.2026', extension: null }).name).toBe('Reports.2026');
    expect(() => composeWorkspaceCreateName({ enteredName: 'CON', extension: null })).toThrow('службова назва Windows');
    expect(() => composeWorkspaceCreateName({ enteredName: 'Рахунки.', extension: null })).toThrow('закінчуватися крапкою');
  });

  it('rejects Windows-unsafe advanced extensions through the final name', () => {
    expect(() => composeWorkspaceRenameName({
      originalName: 'data.csv', nodeKind: 'file', baseName: 'data', extension: 't:sv', advanced: true,
    })).toThrow('Windows');
  });
});

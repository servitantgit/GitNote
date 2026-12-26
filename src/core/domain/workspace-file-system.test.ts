import { describe, expect, it } from 'vitest';
import { findWorkspaceNameCollision, isSafeLegacyWorkspacePath, isWorkspaceSystemFile, normalizeWorkspacePath, parentWorkspacePath, resolveWorkspaceAssetPath, resolveWorkspaceLinkPath, validateWorkspaceName, workspaceNameCollisionKey, workspacePathName } from './workspace-file-system';

describe('workspace path rules', () => {
  it('identifies Git keep files by their exact basename', () => {
    expect(isWorkspaceSystemFile('.gitkeep')).toBe(true);
    expect(isWorkspaceSystemFile('Projects/.gitkeep')).toBe(true);
    expect(isWorkspaceSystemFile('Projects/notes.md')).toBe(false);
    expect(isWorkspaceSystemFile('gitkeep')).toBe(false);
    expect(isWorkspaceSystemFile('.gitkeep.md')).toBe(false);
  });

  it('normalizes separators and redundant outer separators', () => {
    expect(normalizeWorkspacePath('\\Notes\\Draft.md')).toBe('Notes/Draft.md');
    expect(normalizeWorkspacePath('/Notes/Draft.md/')).toBe('Notes/Draft.md');
  });

  it('rejects relative path traversal', () => {
    expect(() => normalizeWorkspacePath('../secret.md')).toThrow('relative segments');
    expect(() => normalizeWorkspacePath('Notes/../../secret.md')).toThrow('relative segments');
  });

  it('validates names as single path segments', () => {
    expect(validateWorkspaceName('  Draft.md  ')).toBe('Draft.md');
    expect(validateWorkspaceName('2026-report-v0.docx')).toBe('2026-report-v0.docx');
    expect(() => validateWorkspaceName('')).toThrow('Назва не може бути порожньою');
    expect(() => validateWorkspaceName('../Draft.md')).toThrow('Назва не може бути порожньою');
    expect(() => validateWorkspaceName('folder/name')).toThrow('Назва не може бути порожньою');
    expect(() => validateWorkspaceName('folder\\name')).toThrow('Назва не може бути порожньою');
    expect(() => validateWorkspaceName('file\0name.md')).toThrow('Windows не дозволяє');
  });

  it('rejects names Windows cannot check out and normalizes new names to NFC', () => {
    for (const name of ['2026: грудень*.md', 'CON', 'nul.txt', 'COM1.md', 'Рахунки.', 'a|b.md', 'a?b.md', 'a\u202eb.md']) {
      expect(() => validateWorkspaceName(name), name).toThrow();
    }
    expect(validateWorkspaceName('Cafe\u0301.md')).toBe('Café.md');
    expect(() => validateWorkspaceName(`${'я'.repeat(128)}.md`)).toThrow('255 байтів');
    expect(validateWorkspaceName('.gitignore')).toBe('.gitignore');
    expect(validateWorkspaceName('Звіт 2026.12.md')).toBe('Звіт 2026.12.md');
  });

  it('collides sibling names by case and Unicode normalization only', () => {
    expect(workspaceNameCollisionKey('Report.md')).toBe(workspaceNameCollisionKey('report.md'));
    expect(findWorkspaceNameCollision('report.md', ['Other.md', 'Report.md'])).toBe('Report.md');
    expect(findWorkspaceNameCollision('Café.md', ['Cafe\u0301.md'])).toBe('Cafe\u0301.md');
    expect(findWorkspaceNameCollision('Report.md', ['Report2.md'])).toBeNull();
  });

  it('still accepts legacy remote paths that new-name validation rejects', () => {
    for (const path of ['CON.txt', '2026: грудень*.md', 'Рахунки./Cafe\u0301.md', 'Папка /file.md', 'Report.md', 'report.md']) {
      expect(isSafeLegacyWorkspacePath(path), path).toBe(true);
    }
    for (const path of ['../secret.md', 'Notes//Draft.md', '/Notes/Draft.md', 'Notes\\Draft.md']) {
      expect(isSafeLegacyWorkspacePath(path), path).toBe(false);
    }
  });

  it('extracts parent and leaf names', () => {
    expect(parentWorkspacePath('Notes/Projects/Draft.md')).toBe('Notes/Projects');
    expect(workspacePathName('Notes/Projects/Draft.md')).toBe('Draft.md');
    expect(parentWorkspacePath('Readme.md')).toBe('');
  });
});


describe('workspace asset path resolution', () => {
  it('resolves relative paths against the note directory', () => {
    expect(resolveWorkspaceAssetPath('Notes/Projects/Plan.md', '../Images/diagram.png')).toBe('Notes/Images/diagram.png');
    expect(resolveWorkspaceAssetPath('Notes/Plan.md', 'photo%20one.png')).toBe('Notes/photo one.png');
    expect(resolveWorkspaceAssetPath('Notes/Plan.md', './photo.png')).toBe('Notes/photo.png');
  });
  it('resolves root-relative paths from the workspace root', () => {
    expect(resolveWorkspaceAssetPath('Notes/Plan.md', '/Images/photo.png')).toBe('Images/photo.png');
  });
  it('rejects external URLs, fragments, malformed escapes and traversal above the root', () => {
    expect(resolveWorkspaceAssetPath('Notes/Plan.md', 'https://example.com/photo.png')).toBeNull();
    expect(resolveWorkspaceAssetPath('Notes/Plan.md', '//example.com/photo.png')).toBeNull();
    expect(resolveWorkspaceAssetPath('Notes/Plan.md', '#section')).toBeNull();
    expect(resolveWorkspaceAssetPath('Notes/Plan.md', '../../secret.png')).toBeNull();
    expect(resolveWorkspaceAssetPath('Notes/Plan.md', '%E0%A4%A.png')).toBeNull();
  });
});


describe('workspace Markdown link resolution', () => {
  const origin = 'https://gitnotes.pages.dev';

  it('resolves same-origin absolute GitNotes URLs including encoded nested paths', () => {
    expect(resolveWorkspaceLinkPath('Index.md', 'https://gitnotes.pages.dev/AI%20corrected/SWAM/SWAM%20Weryfikacja%20temperatur.md', origin))
      .toBe('AI corrected/SWAM/SWAM Weryfikacja temperatur.md');
  });

  it('resolves root-relative and note-relative destinations', () => {
    expect(resolveWorkspaceLinkPath('Notes/Index.md', '/AI%20corrected/SWAM/Guide.md', origin))
      .toBe('AI corrected/SWAM/Guide.md');
    expect(resolveWorkspaceLinkPath('Notes/Index.md', '../Projects/Guide%20one.md', origin))
      .toBe('Projects/Guide one.md');
  });

  it('does not intercept external URLs, fragments, malformed URLs or paths escaping the workspace', () => {
    expect(resolveWorkspaceLinkPath('Notes/Index.md', 'https://example.com/Guide.md', origin)).toBeNull();
    expect(resolveWorkspaceLinkPath('Notes/Index.md', 'mailto:test@example.com', origin)).toBeNull();
    expect(resolveWorkspaceLinkPath('Notes/Index.md', '#section', origin)).toBeNull();
    expect(resolveWorkspaceLinkPath('Notes/Index.md', '../../secret.md', origin)).toBeNull();
    expect(resolveWorkspaceLinkPath('Notes/Index.md', 'https://gitnotes.pages.dev/%E0%A4%A', origin)).toBeNull();
  });
});

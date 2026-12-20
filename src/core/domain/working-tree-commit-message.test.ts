import { describe, expect, it } from 'vitest';
import type { WorkingTreeChange } from './working-tree';
import { generateWorkingTreeCommitMessage } from './working-tree-commit-message';

const change = (kind: WorkingTreeChange['kind'], path: string, previousPath?: string): WorkingTreeChange => ({
  id: `${kind}:${path}`,
  kind,
  documentKind: 'note',
  path,
  ...(previousPath ? { previousPath } : {}),
});

describe('generateWorkingTreeCommitMessage', () => {
  it('names a single updated file', () => {
    expect(generateWorkingTreeCommitMessage([change('modified', 'Notes/meeting.md')]))
      .toBe('Оновлено файл «Notes/meeting.md»');
  });

  it('groups added files by destination folder with correct Ukrainian plural forms', () => {
    expect(generateWorkingTreeCommitMessage([
      change('added', 'Notes/one.md'),
      change('added', 'Notes/two.md'),
      change('added', 'Notes/three.md'),
      change('added', 'Assets/logo.png'),
    ])).toBe('Додано 3 файли до папці «Notes»; Додано файл «Assets/logo.png»');
  });

  it('describes root-level additions without inventing a folder name', () => {
    expect(generateWorkingTreeCommitMessage([
      change('added', 'one.md'),
      change('added', 'two.md'),
      change('added', 'three.md'),
      change('added', 'four.md'),
      change('added', 'five.md'),
    ])).toBe('Додано 5 файлів до кореневій папці');
  });

  it('describes updates, deletions and moves together', () => {
    expect(generateWorkingTreeCommitMessage([
      change('modified', 'Notes/meeting.md'),
      change('deleted', 'Archive/old.md'),
      change('renamed', 'Notes/new-name.md', 'Notes/old-name.md'),
    ])).toBe('Оновлено файл «Notes/meeting.md»; Видалено файл «Archive/old.md»; Переміщено файл «Notes/old-name.md» до «Notes/new-name.md»');
  });

  it('uses a neutral fallback for an empty change list', () => {
    expect(generateWorkingTreeCommitMessage([])).toBe('Оновлення робочого дерева');
  });
});

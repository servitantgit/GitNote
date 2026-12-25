import { describe, expect, it } from 'vitest';
import { discardChangeConfirmation, unpublishedChangesCompactLabel, unpublishedChangesLabel } from './publish-language';

describe('unpublishedChangesLabel', () => {
  it('uses Ukrainian plural forms', () => {
    expect(unpublishedChangesLabel(1)).toBe('1 зміна ще не збережена на GitHub');
    expect(unpublishedChangesLabel(3)).toBe('3 зміни ще не збережені на GitHub');
    expect(unpublishedChangesLabel(5)).toBe('5 змін ще не збережено на GitHub');
    expect(unpublishedChangesLabel(11)).toBe('11 змін ще не збережено на GitHub');
    expect(unpublishedChangesLabel(21)).toBe('21 зміна ще не збережена на GitHub');
  });
  it('has a compact label for narrow headers', () => {
    expect(unpublishedChangesCompactLabel(1)).toBe('1 не на GitHub');
    expect(unpublishedChangesCompactLabel(12)).toBe('12 не на GitHub');
  });
  it('says saved to GitHub, not published', () => {
    expect(unpublishedChangesLabel(2)).not.toContain('опублікован');
    expect(unpublishedChangesLabel(2)).toContain('збережені на GitHub');
  });
});

describe('discardChangeConfirmation', () => {
  const base = { id: 'x', documentKind: 'note' as const, path: 'docs/a.md' };
  it('explains each kind in plain Ukrainian', () => {
    expect(discardChangeConfirmation({ ...base, kind: 'deleted' }).message).toContain('повернеться таким, яким він є на GitHub');
    expect(discardChangeConfirmation({ ...base, kind: 'added' }).message).toContain('На GitHub його ще не було');
    expect(discardChangeConfirmation({ ...base, kind: 'modified' }).message).toContain('ще не збережені на GitHub, буде втрачено');
    const renamed = discardChangeConfirmation({ ...base, kind: 'renamed', previousPath: 'docs/b.md', modifiedAfterRename: true });
    expect(renamed.message).toContain('docs/b.md');
    expect(renamed.message).toContain('втрачено');
    expect(renamed.details).toContain('GitHub не змінюється');
  });
});

import appWorkspaceSource from '../../app/AppWorkspace.tsx?raw';
import appHeaderSource from '../../app/AppHeader.tsx?raw';
import workingTreePanelSource from './WorkingTreePanel.tsx?raw';
import helpDialogSource from '../help/HelpDialog.tsx?raw';
import logoutControllerSource from '../../app/controllers/application-logout-controller.ts?raw';

describe('save-to-GitHub language in user-facing surfaces', () => {
  const surfaces: Array<[string, string]> = [
    ['document save button', appWorkspaceSource],
    ['header badge', appHeaderSource],
    ['Working Tree panel', workingTreePanelSource],
    ['help dialog', helpDialogSource],
    ['logout warning', logoutControllerSource],
  ];

  it.each(surfaces)('%s never promises publishing', (_name, source) => {
    expect(source.toLowerCase()).not.toContain('опубліку');
    expect(source.toLowerCase()).not.toContain('публікац');
  });

  it('save buttons say save, not publish, in local and GitHub workspaces', () => {
    expect(appWorkspaceSource).toContain("'Зберегти на GitHub'");
    expect(appWorkspaceSource).toContain('>Зберегти на GitHub</button>');
    expect(workingTreePanelSource).toContain("'Зберегти всі зміни на GitHub'");
  });
});

import { describe, expect, it } from 'vitest';
import { discardChangeConfirmation, unpublishedChangesLabel } from './publish-language';

describe('unpublishedChangesLabel', () => {
  it('uses Ukrainian plural forms', () => {
    expect(unpublishedChangesLabel(1)).toBe('1 зміна ще не опубліковано');
    expect(unpublishedChangesLabel(3)).toBe('3 зміни ще не опубліковано');
    expect(unpublishedChangesLabel(5)).toBe('5 змін ще не опубліковано');
    expect(unpublishedChangesLabel(11)).toBe('11 змін ще не опубліковано');
    expect(unpublishedChangesLabel(21)).toBe('21 зміна ще не опубліковано');
  });
});

describe('discardChangeConfirmation', () => {
  const base = { id: 'x', documentKind: 'note' as const, path: 'docs/a.md' };
  it('explains each kind in plain Ukrainian', () => {
    expect(discardChangeConfirmation({ ...base, kind: 'deleted' }).message).toContain('повернеться таким, яким він є на GitHub');
    expect(discardChangeConfirmation({ ...base, kind: 'added' }).message).toContain('На GitHub його ще не було');
    expect(discardChangeConfirmation({ ...base, kind: 'modified' }).message).toContain('правки буде втрачено');
    const renamed = discardChangeConfirmation({ ...base, kind: 'renamed', previousPath: 'docs/b.md', modifiedAfterRename: true });
    expect(renamed.message).toContain('docs/b.md');
    expect(renamed.message).toContain('втрачено');
    expect(renamed.details).toContain('GitHub не змінюється');
  });
});

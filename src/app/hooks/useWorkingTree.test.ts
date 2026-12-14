import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useWorkingTree } from './useWorkingTree';

describe('useWorkingTree', () => {
  it('keeps loading, commit, error and notice state independent', () => {
    const { result } = renderHook(() => useWorkingTree());
    act(() => {
      result.current.setLoading(true);
      result.current.setCommitting(true);
      result.current.setError('Commit failed');
      result.current.setNotice('Working Tree refreshed');
    });

    expect(result.current.loading).toBe(true);
    expect(result.current.committing).toBe(true);
    expect(result.current.error).toBe('Commit failed');
    expect(result.current.notice).toBe('Working Tree refreshed');

    act(() => result.current.setError(null));
    expect(result.current.error).toBeNull();
    expect(result.current.notice).toBe('Working Tree refreshed');
    expect(result.current.loading).toBe(true);
  });

  it('replaces the change snapshot without mutating the previous snapshot', () => {
    const { result } = renderHook(() => useWorkingTree());
    const first = [{ id: 'added:one', documentId: 'one', documentKind: 'note' as const, path: 'Notes/one.md', kind: 'added' as const }];
    const second = [{ id: 'modified:two', documentId: 'two', documentKind: 'note' as const, path: 'Notes/two.md', kind: 'modified' as const }];

    act(() => result.current.setChanges(first));
    const previous = result.current.changes;
    act(() => result.current.setChanges(second));

    expect(previous).toBe(first);
    expect(result.current.changes).toBe(second);
  });
});

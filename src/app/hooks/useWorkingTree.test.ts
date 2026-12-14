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
  it('owns the commit lifecycle, reports errors and releases the lock', async () => {
    const { result } = renderHook(() => useWorkingTree());
    await act(async () => {
      await result.current.runCommit(async () => 'commit-sha');
    });
    expect(result.current.committing).toBe(false);
    expect(result.current.status).toBe('committed');
    expect(result.current.error).toBeNull();

    await act(async () => {
      await expect(result.current.runCommit(async () => {
        throw new Error('Remote rejected commit');
      })).rejects.toThrow('Remote rejected commit');
    });
    expect(result.current.committing).toBe(false);
    expect(result.current.status).toBe('error');
    expect(result.current.error).toBe('Remote rejected commit');
  });

  it('owns commit success notices and domain-specific error messages', async () => {
    const { result } = renderHook(() => useWorkingTree());
    await act(async () => {
      await result.current.runCommit(async () => ({ sha: '1234567890' }), {
        getNotice: commit => `Коміт створено: ${commit.sha.slice(0, 7)}`,
      });
    });
    expect(result.current.notice).toBe('Коміт створено: 1234567');

    await act(async () => {
      await expect(result.current.runCommit(async () => {
        throw new Error('branch moved');
      }, {
        getErrorMessage: error => error instanceof Error ? `Conflict: ${error.message}` : 'Unknown failure',
      })).rejects.toThrow('branch moved');
    });
    expect(result.current.error).toBe('Conflict: branch moved');
    expect(result.current.notice).toBe('Коміт створено: 1234567');
  });

  it('rejects overlapping commit operations', async () => {
    const { result } = renderHook(() => useWorkingTree());
    let release: (() => void) | undefined;
    const pending = result.current.runCommit(() => new Promise<void>(resolve => { release = resolve; }));
    await act(async () => {
      await expect(result.current.runCommit(async () => undefined)).rejects.toThrow('already in progress');
    });
    await act(async () => { release?.(); await pending; });
    expect(result.current.committing).toBe(false);
  });


  it('keeps only the latest refresh result and ignores stale failures', async () => {
    const { result } = renderHook(() => useWorkingTree());
    const makeChange = () => ({ id: 'modified:one', documentId: 'one', documentKind: 'note' as const, path: 'Notes/one.md', kind: 'modified' as const });
    let resolveFirst!: (value: ReturnType<typeof makeChange>[]) => void;
    let resolveSecond!: (value: ReturnType<typeof makeChange>[]) => void;

    const first = result.current.refresh(() => new Promise(resolve => { resolveFirst = resolve; }));
    const second = result.current.refresh(() => new Promise(resolve => { resolveSecond = resolve; }));
    await act(async () => { resolveSecond([makeChange()]); await second; });
    await act(async () => { resolveFirst([]); await first; });
    expect(result.current.changes).toHaveLength(1);
    expect(result.current.error).toBeNull();
    expect(result.current.loading).toBe(false);

    let resolveThird!: (value: ReturnType<typeof makeChange>[]) => void;
    const third = result.current.refresh(() => new Promise(resolve => { resolveThird = resolve; }));
    result.current.cancelRefresh();
    await act(async () => { resolveThird([]); await third; });
    expect(result.current.changes).toHaveLength(1);
    expect(result.current.loading).toBe(false);
  });

  it('does not let an outdated refresh overwrite a newer refresh error', async () => {
    const { result } = renderHook(() => useWorkingTree());
    let resolveOld!: (value: never[]) => void;
    const old = result.current.refresh(() => new Promise(resolve => { resolveOld = resolve; }));
    await act(async () => {
      await expect(result.current.refresh(async () => { throw new Error('latest failure'); })).rejects.toThrow('latest failure');
    });
    await act(async () => { resolveOld([]); await old; });
    expect(result.current.error).toBe('latest failure');
    expect(result.current.loading).toBe(false);
  });
});

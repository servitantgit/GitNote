import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useRemoteOpen } from './useRemoteOpen';

describe('useRemoteOpen', () => {
  it('owns the file-open loading and cleanup lifecycle', async () => {
    const { result } = renderHook(() => useRemoteOpen());
    const key = 'repo-a\\u0000file.md';
    let release: (() => void) | undefined;
    let operation: Promise<string | null> | undefined;

    act(() => {
      operation = result.current.runFileOpen(key, true, async context => {
        expect(context.isLatest()).toBe(true);
        context.setLoading(true);
        await new Promise<void>(resolve => {
          release = resolve;
        });
        return 'opened';
      });
    });

    expect(result.current.loadingPaths.has(key)).toBe(true);
    await act(async () => {
      release?.();
      await operation;
    });
    expect(result.current.loadingPaths.has(key)).toBe(false);
  });

  it('clears loading when duplicate prevention is disabled', async () => {
    const { result } = renderHook(() => useRemoteOpen());
    const key = 'repo-a\\u0000local.md';
    await act(async () => {
      await result.current.runFileOpen(key, false, async ({ setLoading }) => {
        setLoading(true);
      });
    });
    expect(result.current.loadingPaths.has(key)).toBe(false);
  });

  it('coalesces duplicate runFileOpen calls while the first operation is pending', async () => {
    const { result } = renderHook(() => useRemoteOpen());
    let release: (() => void) | undefined;
    let first: Promise<string | null> | undefined;
    await act(async () => {
      first = result.current.runFileOpen('repo-a\\u0000file.md', true, async () => new Promise(resolve => {
        release = () => resolve('opened');
      }));
    });
    let duplicate: string | null | undefined;
    await act(async () => {
      duplicate = await result.current.runFileOpen('repo-a\\u0000file.md', true, async () => 'duplicate');
    });
    expect(duplicate).toBeNull();
    await act(async () => release?.());
    await expect(first).resolves.toBe('opened');
  });

  it('prevents duplicate fetches for the same repository path but allows another path', () => {
    const { result } = renderHook(() => useRemoteOpen());

    let first: number | null = null;
    let duplicate: number | null = null;
    let other: number | null = null;
    act(() => {
      first = result.current.beginFileOpen('repo-a\u0000Notes/a.md', true);
      duplicate = result.current.beginFileOpen('repo-a\u0000Notes/a.md', true);
      other = result.current.beginFileOpen('repo-a\u0000Notes/b.md', true);
    });

    expect(first).not.toBeNull();
    expect(duplicate).toBeNull();
    expect(other).not.toBeNull();
  });

  it('invalidates an older in-flight open when a newer navigation starts', () => {
    const { result } = renderHook(() => useRemoteOpen());
    let first = 0;
    let second = 0;

    act(() => {
      first = result.current.beginFileOpen('repo-a\u0000a.md', true) ?? 0;
      second = result.current.beginFileOpen('repo-a\u0000b.md', true) ?? 0;
    });

    expect(result.current.isLatest(first)).toBe(false);
    expect(result.current.isLatest(second)).toBe(true);
    act(() => result.current.invalidate());
    expect(result.current.isLatest(second)).toBe(false);
  });

  it('starts a new operation and invalidates the previous sequence', () => {
    const { result } = renderHook(() => useRemoteOpen());
    let first = 0;
    let second = 0;
    act(() => {
      first = result.current.beginOperation();
      second = result.current.beginOperation();
    });
    expect(result.current.isLatest(first)).toBe(false);
    expect(result.current.isLatest(second)).toBe(true);
    act(() => result.current.invalidate());
    expect(result.current.isLatest(second)).toBe(false);
  });

  it('tracks loading paths independently and always clears a finished file', () => {
    const { result } = renderHook(() => useRemoteOpen());
    let first = 0;
    act(() => {
      first = result.current.beginFileOpen('repo-a\u0000a.md', true) ?? 0;
      result.current.beginFileOpen('repo-a\u0000b.md', true);
      result.current.setFileLoading('repo-a\u0000a.md', true);
      result.current.setFileLoading('repo-a\u0000b.md', true);
    });
    expect([...result.current.loadingPaths]).toEqual(['repo-a\u0000a.md', 'repo-a\u0000b.md']);

    act(() => result.current.finishFileOpen('repo-a\u0000a.md', first));
    expect([...result.current.loadingPaths]).toEqual(['repo-a\u0000b.md']);
  });
  it('allows retry after invalidation and ignores cleanup from the stale request', () => {
    const { result } = renderHook(() => useRemoteOpen());
    let first = 0;
    let second = 0;
    act(() => {
      first = result.current.beginFileOpen('repo-a\\u0000same.md', true) ?? 0;
      result.current.setFileLoading('repo-a\\u0000same.md', true);
      result.current.invalidate();
      second = result.current.beginFileOpen('repo-a\\u0000same.md', true) ?? 0;
      result.current.setFileLoading('repo-a\\u0000same.md', true);
    });

    expect(first).not.toBe(second);
    expect(result.current.isLatest(first)).toBe(false);
    expect(result.current.isLatest(second)).toBe(true);
    act(() => result.current.finishFileOpen('repo-a\\u0000same.md', first));
    expect(result.current.loadingPaths.has('repo-a\\u0000same.md')).toBe(true);
    act(() => result.current.finishFileOpen('repo-a\\u0000same.md', second));
    expect(result.current.loadingPaths.has('repo-a\\u0000same.md')).toBe(false);
  });

});

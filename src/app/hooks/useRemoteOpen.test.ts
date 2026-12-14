import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RemoteFileOpenRequest } from '../services/open-remote-workspace-file';
import { openRemoteWorkspaceFile } from '../services/open-remote-workspace-file';
import { useRemoteOpen } from './useRemoteOpen';

vi.mock('../services/open-remote-workspace-file', () => ({
  openRemoteWorkspaceFile: vi.fn(),
}));

const openRemoteMock = vi.mocked(openRemoteWorkspaceFile);

function request(path: string): RemoteFileOpenRequest {
  return {
    node: {
      id: path, repositoryId: 'repo-a', path, parentPath: '', name: path,
      kind: 'file', createdAt: 1, updatedAt: 1,
    },
    repository: {
      id: 'repo-a', owner: 'owner', name: 'repo', defaultBranch: 'main', selectedBranch: 'main',
    },
    confirmLargeFile: vi.fn(async () => true),
    getActiveRepositoryId: () => 'repo-a',
    refreshFileNodes: vi.fn(async () => undefined),
    onNoteMaterialized: vi.fn(),
    openNote: vi.fn(),
    openBinaryDocument: vi.fn(async () => undefined),
  };
}

describe('useRemoteOpen', () => {
  beforeEach(() => openRemoteMock.mockReset());

  it('owns remote open loading state and always clears it on completion', async () => {
    const { result } = renderHook(() => useRemoteOpen());
    const file = request('Notes/a.md');
    let release: (() => void) | undefined;
    openRemoteMock.mockImplementation(async (_request, context) => {
      context.setLoading(true);
      await new Promise<void>(resolve => { release = resolve; });
    });

    let operation: Promise<void | null> | undefined;
    act(() => { operation = result.current.openRemoteFile(file); });
    await waitFor(() => expect(release).toBeDefined());
    expect(result.current.loadingPaths.has('repo-a\u0000Notes/a.md')).toBe(true);

    await act(async () => {
      release?.();
      await operation;
    });
    expect(result.current.loadingPaths.has('repo-a\u0000Notes/a.md')).toBe(false);
    expect(openRemoteMock).toHaveBeenCalledOnce();
  });

  it('prevents duplicate remote fetches for the same repository path', async () => {
    const { result } = renderHook(() => useRemoteOpen());
    const file = request('Notes/a.md');
    let release: (() => void) | undefined;
    openRemoteMock.mockImplementation(async () => new Promise<void>(resolve => { release = resolve; }));

    let first: Promise<void | null> | undefined;
    act(() => { first = result.current.openRemoteFile(file); });
    await waitFor(() => expect(release).toBeDefined());
    let duplicate: void | null | undefined;
    await act(async () => { duplicate = await result.current.openRemoteFile(file); });

    expect(duplicate).toBeNull();
    expect(openRemoteMock).toHaveBeenCalledOnce();
    await act(async () => { release?.(); await first; });
  });

  it('ignores a stale remote-open failure after a newer navigation starts', async () => {
    const { result } = renderHook(() => useRemoteOpen());
    const file = request('Notes/a.md');
    let reject: ((error: Error) => void) | undefined;
    openRemoteMock.mockImplementation(async () => new Promise<void>((_resolve, rejectPromise) => { reject = rejectPromise; }));

    let operation: Promise<void | null> | undefined;
    act(() => { operation = result.current.openRemoteFile(file); });
    await waitFor(() => expect(reject).toBeDefined());
    act(() => { result.current.beginOperation(); });
    await act(async () => {
      reject?.(new Error('stale failure'));
      await operation;
    });
    expect(result.current.loadingPaths.size).toBe(0);
  });

  it('invalidates an in-flight remote open when the session is invalidated', async () => {
    const { result } = renderHook(() => useRemoteOpen());
    const file = request('Notes/a.md');
    let release: (() => void) | undefined;
    openRemoteMock.mockImplementation(async () => new Promise<void>(resolve => { release = resolve; }));

    let operation: Promise<void | null> | undefined;
    act(() => { operation = result.current.openRemoteFile(file); });
    await waitFor(() => expect(release).toBeDefined());
    act(() => { result.current.invalidate(); });
    await act(async () => { release?.(); await operation; });

    expect(result.current.isLatest(1)).toBe(false);
    expect(result.current.loadingPaths.size).toBe(0);
  });
});

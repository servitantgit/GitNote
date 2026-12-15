import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RemoteFileOpenRequest } from '../services/open-remote-workspace-file';
import { openRemoteWorkspaceFile } from '../services/open-remote-workspace-file';
import type { RemoteFileOpenContext } from './useRemoteOpen';
import { useRemoteOpen } from './useRemoteOpen';

function request(path: string, branch = 'main'): RemoteFileOpenRequest {
  return {
    node: {
      id: path, repositoryId: 'repo-a', path, parentPath: '', name: path,
      kind: 'file', createdAt: 1, updatedAt: 1,
    },
    repository: {
      id: 'repo-a', owner: 'owner', name: 'repo', defaultBranch: 'main', selectedBranch: branch,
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
  it('owns remote open loading state and always clears it on completion', async () => {
    const file = request('Notes/a.md');
    let release!: () => void;
    let receivedContext: RemoteFileOpenContext | undefined;
    let calls = 0;
    const remoteOpen: typeof openRemoteWorkspaceFile = async (_request, context) => {
      calls += 1;
      receivedContext = context as RemoteFileOpenContext;
      const pending = new Promise<void>(resolve => { release = resolve; });
      context.setLoading(true);
      await pending;
    };
    const { result } = renderHook(() => useRemoteOpen(remoteOpen));

    let operation!: Promise<void | null>;
    act(() => { operation = result.current.openRemoteFile(file); });
    expect(calls).toBe(1);
    expect(receivedContext?.setLoading).toBeTypeOf('function');
    expect(result.current.loadingPaths.has('repo-a\u0000Notes/a.md')).toBe(true);

    await act(async () => {
      release();
      await operation;
    });
    expect(result.current.loadingPaths.has('repo-a\u0000Notes/a.md')).toBe(false);
  });

  it('prevents duplicate remote fetches for the same repository path', async () => {
    const file = request('Notes/a.md');
    let release!: () => void;
    let calls = 0;
    const remoteOpen: typeof openRemoteWorkspaceFile = async () => {
      calls += 1;
      await new Promise<void>(resolve => { release = resolve; });
    };
    const { result } = renderHook(() => useRemoteOpen(remoteOpen));

    let first!: Promise<void | null>;
    act(() => { first = result.current.openRemoteFile(file); });
    expect(calls).toBe(1);
    let duplicate: void | null | undefined;
    await act(async () => { duplicate = await result.current.openRemoteFile(file); });

    expect(duplicate).toBeNull();
    expect(calls).toBe(1);
    await act(async () => { release(); await first; });
  });

  it('allows the same repository path to open independently on different branches and reference-counts loading', async () => {
    const mainFile = request('Notes/a.md', 'main');
    const featureFile = request('Notes/a.md', 'feature');
    const releases: Array<() => void> = [];
    let calls = 0;
    const remoteOpen: typeof openRemoteWorkspaceFile = async (_file, context) => {
      calls += 1;
      context.setLoading(true);
      await new Promise<void>(resolve => { releases.push(resolve); });
    };
    const { result } = renderHook(() => useRemoteOpen(remoteOpen));

    let mainOperation!: Promise<void | null>;
    let featureOperation!: Promise<void | null>;
    act(() => {
      mainOperation = result.current.openRemoteFile(mainFile);
      featureOperation = result.current.openRemoteFile(featureFile);
    });

    expect(calls).toBe(2);
    const loadingKey = 'repo-a\u0000Notes/a.md';
    await waitFor(() => expect(result.current.loadingPaths.has(loadingKey)).toBe(true));

    await act(async () => {
      releases[0]();
      await mainOperation;
    });
    expect(result.current.loadingPaths.has(loadingKey)).toBe(true);

    await act(async () => {
      releases[1]();
      await featureOperation;
    });
    expect(result.current.loadingPaths.has(loadingKey)).toBe(false);
  });

  it('ignores a stale remote-open failure after a newer navigation starts', async () => {
    const file = request('Notes/a.md');
    let reject!: (error: Error) => void;
    const remoteOpen: typeof openRemoteWorkspaceFile = async () => new Promise<void>((_resolve, rejectPromise) => {
      reject = rejectPromise;
    });
    const { result } = renderHook(() => useRemoteOpen(remoteOpen));

    let operation!: Promise<void | null>;
    act(() => { operation = result.current.openRemoteFile(file); });
    act(() => { result.current.beginOperation(); });
    await act(async () => {
      reject(new Error('stale failure'));
      await operation;
    });
    expect(result.current.loadingPaths.size).toBe(0);
  });

  it('invalidates an in-flight remote open when the session is invalidated', async () => {
    const file = request('Notes/a.md');
    let release!: () => void;
    const remoteOpen: typeof openRemoteWorkspaceFile = async () => new Promise<void>(resolve => {
      release = resolve;
    });
    const { result } = renderHook(() => useRemoteOpen(remoteOpen));

    let operation!: Promise<void | null>;
    act(() => { operation = result.current.openRemoteFile(file); });
    act(() => { result.current.invalidate(); });
    await act(async () => { release(); await operation; });

    expect(result.current.isLatest(1)).toBe(false);
    expect(result.current.loadingPaths.size).toBe(0);
  });
});

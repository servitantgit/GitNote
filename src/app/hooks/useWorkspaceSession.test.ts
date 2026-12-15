import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceManager, type WorkspaceSnapshot } from '../../core/domain/workspace';
import { workspaceStore } from '../../infrastructure/storage/database';
import { useWorkspaceSession } from './useWorkspaceSession';

const snapshot: WorkspaceSnapshot = {
  repositories: [
    { id: 'repo-a', owner: 'owner', name: 'alpha', defaultBranch: 'main' },
    { id: 'repo-b', owner: 'owner', name: 'beta', defaultBranch: 'main' },
  ],
  tabs: [
    { id: 'a-note', repositoryId: 'repo-a', branch: 'main', documentType: 'note', documentId: 'a', title: 'A', openedAt: 1 },
    { id: 'b-note', repositoryId: 'repo-b', branch: 'main', documentType: 'note', documentId: 'b', title: 'B', openedAt: 2 },
  ],
  activeRepositoryId: 'repo-a',
  activeTabId: 'a-note',
};

describe('useWorkspaceSession', () => {
  it('derives the active repository, active tab and inactive tabs from one snapshot', () => {
    const { result } = renderHook(() => useWorkspaceSession());
    act(() => result.current.setWorkspace(snapshot));
    expect(result.current.activeRepository.id).toBe('repo-a');
    expect(result.current.activeTab?.id).toBe('a-note');
    expect([...result.current.inactiveTabIds]).toEqual(['b-note']);
  });

  it('updates repository and tab context together when the active repository changes', () => {
    const { result } = renderHook(() => useWorkspaceSession());
    act(() => result.current.setWorkspace(snapshot));
    act(() => result.current.setWorkspace(current => current ? {
      ...current,
      activeRepositoryId: 'repo-b',
      activeTabId: 'b-note',
    } : current));

    expect(result.current.activeRepository.id).toBe('repo-b');
    expect(result.current.activeTab?.id).toBe('b-note');
    expect([...result.current.inactiveTabIds]).toEqual(['a-note']);
  });

  it('falls back to the local workspace when no remote session is loaded', () => {
    const { result } = renderHook(() => useWorkspaceSession());
    act(() => result.current.setWorkspace(null));
    expect(result.current.activeRepository.id).toBe('local-workspace');
    expect(result.current.activeTab).toBeNull();
    expect(result.current.inactiveTabIds.size).toBe(0);
  });

  it('applies all workspace commands to the latest Zustand snapshot', () => {
    const { result } = renderHook(() => useWorkspaceSession());
    act(() => result.current.commands.replaceWorkspace(snapshot));

    act(() => {
      result.current.commands.registerRepository({
        id: 'repo-c', owner: 'owner', name: 'gamma', defaultBranch: 'main',
      });
      result.current.commands.openTab({
        id: 'c-note', repositoryId: 'repo-c', branch: 'main',
        documentType: 'note', documentId: 'c', title: 'C', openedAt: 3,
      });
      result.current.commands.updateTab('c-note', { title: 'Renamed' });
      result.current.commands.activateRepository('repo-c');
    });

    expect(result.current.workspace?.repositories.map(repository => repository.id)).toEqual(['repo-a', 'repo-b', 'repo-c']);
    expect(result.current.activeRepository.id).toBe('repo-c');
    expect(result.current.activeTab).toMatchObject({ id: 'c-note', title: 'Renamed' });
    expect(result.current.commands.canUseRemote('repo-c', 'push')).toBe(true);
    expect(result.current.commands.canUseRemote('repo-a', 'push')).toBe(false);

    act(() => {
      result.current.commands.selectTab('a-note');
      result.current.commands.closeTab('c-note');
      result.current.commands.removeRepository('repo-b');
    });

    expect(result.current.workspace?.repositories.map(repository => repository.id)).toEqual(['repo-a', 'repo-c']);
    expect(result.current.workspace?.tabs.map(tab => tab.id)).toEqual(['a-note']);
    expect(result.current.workspace?.activeTabId).toBe('a-note');
    expect(result.current.workspace?.activeRepositoryId).toBe('repo-c');
  });

  it('normalizes a hydrated snapshot and can clear the session', () => {
    const { result } = renderHook(() => useWorkspaceSession());
    const invalid = {
      ...snapshot,
      tabs: [...snapshot.tabs, {
        id: 'stale', repositoryId: 'missing', branch: 'main',
        documentType: 'note' as const, documentId: 'stale', title: 'Stale', openedAt: 3,
      }],
    };

    act(() => result.current.commands.replaceWorkspace(invalid));
    expect(result.current.workspace?.tabs.map(tab => tab.id)).toEqual(['a-note', 'b-note']);

    act(() => result.current.commands.replaceWorkspace(null));
    expect(result.current.workspace).toBeNull();
  });

  it('persists the current Zustand snapshot and reports persistence failures', async () => {
    const error = new Error('IndexedDB unavailable');
    const save = vi.spyOn(workspaceStore, 'save').mockRejectedValue(error);
    const onError = vi.fn();
    const { result } = renderHook(() => useWorkspaceSession());
    act(() => result.current.commands.replaceWorkspace(snapshot));

    act(() => result.current.persistCurrentWorkspace({ onError }));

    expect(result.current.workspace).toEqual(snapshot);
    await waitFor(() => expect(onError).toHaveBeenCalledWith(error));
    save.mockRestore();
  });

  it('owns the active WorkspaceManager and persists its snapshot through the compatibility session API', () => {
    const save = vi.spyOn(workspaceStore, 'save').mockResolvedValue(undefined);
    const { result } = renderHook(() => useWorkspaceSession());
    const manager = new WorkspaceManager(snapshot);

    act(() => {
      result.current.setManager(manager);
      result.current.persistWorkspace(manager);
    });

    expect(result.current.getManager()).toBe(manager);
    expect(result.current.workspace).toEqual(manager.getSnapshot());
    expect(save).toHaveBeenCalledWith(manager.getSnapshot());
    save.mockRestore();
  });

  it('skips both snapshot publication and IndexedDB persistence when requested', () => {
    const save = vi.spyOn(workspaceStore, 'save').mockResolvedValue(undefined);
    const { result } = renderHook(() => useWorkspaceSession());
    act(() => result.current.setWorkspace(null));
    const manager = new WorkspaceManager(snapshot);

    act(() => result.current.persistWorkspace(manager, { skip: true }));

    expect(result.current.workspace).toBeNull();
    expect(save).not.toHaveBeenCalled();
    save.mockRestore();
  });

  it('reports IndexedDB persistence failures to the caller without losing the in-memory snapshot', async () => {
    const error = new Error('IndexedDB unavailable');
    const save = vi.spyOn(workspaceStore, 'save').mockRejectedValue(error);
    const onError = vi.fn();
    const { result } = renderHook(() => useWorkspaceSession());
    const manager = new WorkspaceManager(snapshot);

    act(() => result.current.persistWorkspace(manager, { onError }));

    expect(result.current.workspace).toEqual(snapshot);
    await waitFor(() => expect(onError).toHaveBeenCalledWith(error));
    save.mockRestore();
  });

  it('releases the manager reference when the session is cleared', () => {
    const { result } = renderHook(() => useWorkspaceSession());
    const manager = new WorkspaceManager(snapshot);

    act(() => result.current.setManager(manager));
    expect(result.current.getManager()).toBe(manager);
    act(() => result.current.setManager(null));

    expect(result.current.getManager()).toBeNull();
  });
});

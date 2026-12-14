import { act, renderHook } from '@testing-library/react';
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
  it('owns the active WorkspaceManager and persists its snapshot through the session', () => {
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

});

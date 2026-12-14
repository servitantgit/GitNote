import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { WorkspaceSnapshot } from '../../core/domain/workspace';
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
    const { result } = renderHook(() => useWorkspaceSession(snapshot));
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
});

import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceSnapshot } from '../../core/domain/workspace';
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
    act(() => result.current.commands.replaceWorkspace(snapshot));
    expect(result.current.activeRepository.id).toBe('repo-a');
    expect(result.current.activeTab?.id).toBe('a-note');
    expect([...result.current.inactiveTabIds]).toEqual(['b-note']);
  });

  it('updates repository and tab context together when the active repository changes', () => {
    const { result } = renderHook(() => useWorkspaceSession());
    act(() => result.current.commands.replaceWorkspace(snapshot));
    act(() => {
      result.current.commands.activateRepository('repo-b');
      result.current.commands.selectTab('b-note');
    });

    expect(result.current.activeRepository.id).toBe('repo-b');
    expect(result.current.activeTab?.id).toBe('b-note');
    expect([...result.current.inactiveTabIds]).toEqual(['a-note']);
  });

  it('falls back to the local workspace only in a signed-out window', () => {
    const { result } = renderHook(() => useWorkspaceSession(true));
    act(() => result.current.commands.replaceWorkspace(null));
    expect(result.current.activeRepository.id).toBe('local-workspace');
    expect(result.current.activeTab).toBeNull();
    expect(result.current.inactiveTabIds.size).toBe(0);
  });

  it('shows a GitHub placeholder, never local, before signed-in hydration or repository choice', () => {
    const { result } = renderHook(() => useWorkspaceSession(false));
    act(() => result.current.commands.replaceWorkspace(null));
    expect(result.current.activeRepositoryId).toBe('');
    expect(result.current.activeRepository.name).toBe('Оберіть репозиторій GitHub');
    act(() => result.current.commands.replaceWorkspace({
      repositories: [{ id: 'local-workspace', owner: 'local', name: 'Локальний робочий простір', defaultBranch: 'main' }],
      tabs: [], activeRepositoryId: null, activeTabId: null,
    }));
    expect(result.current.activeRepositoryId).toBe('');
    expect(result.current.activeRepository.name).toBe('Оберіть репозиторій GitHub');
  });

  it('initializes an empty snapshot before registering the local repository on first launch', () => {
    const { result } = renderHook(() => useWorkspaceSession(true));
    act(() => {
      result.current.commands.replaceWorkspace({
        repositories: [], tabs: [], activeRepositoryId: null, activeTabId: null,
      });
      result.current.commands.registerRepository({
        id: 'local-workspace', owner: 'local', name: 'Local workspace', defaultBranch: 'main',
      });
    });

    expect(result.current.workspace?.repositories.map(repository => repository.id)).toEqual(['local-workspace']);
    expect(result.current.activeRepository.id).toBe('local-workspace');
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

    await act(async () => {
      await result.current.persistCurrentWorkspace({ onError });
    });

    expect(result.current.workspace).toMatchObject(snapshot);
    expect(onError).toHaveBeenCalledWith(error);
    save.mockRestore();
  });


});

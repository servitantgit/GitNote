import { useMemo } from 'react';
import { create } from 'zustand';
import type { SetStateAction } from 'react';
import type { WorkspaceSnapshot } from '../../core/domain/workspace';
import type { WorkspaceTab, WorkspaceRepository } from '../../core/domain/workspace';

const LOCAL_REPOSITORY_ID = 'local-workspace';
const LOCAL_REPOSITORY: WorkspaceRepository = {
  id: LOCAL_REPOSITORY_ID,
  owner: 'local',
  name: 'Локальний робочий простір',
  defaultBranch: 'main',
  selectedBranch: 'main',
};

interface WorkspaceSessionStore {
  workspace: WorkspaceSnapshot | null;
  setWorkspace: (next: SetStateAction<WorkspaceSnapshot | null>) => void;
}

const useWorkspaceSessionStore = create<WorkspaceSessionStore>(set => ({
  workspace: null,
  setWorkspace: next => set(state => ({
    workspace: typeof next === 'function'
      ? (next as (current: WorkspaceSnapshot | null) => WorkspaceSnapshot | null)(state.workspace)
      : next,
  })),
}));

/** Shared workspace session source of truth for repositories, tabs and active selection. */
export function useWorkspaceSession() {
  const workspace = useWorkspaceSessionStore(state => state.workspace);
  const setWorkspace = useWorkspaceSessionStore(state => state.setWorkspace);
  const activeTab = useMemo<WorkspaceTab | null>(
    () => workspace?.tabs.find(tab => tab.id === workspace.activeTabId) ?? null,
    [workspace],
  );
  const activeRepositoryId = workspace?.activeRepositoryId ?? LOCAL_REPOSITORY_ID;
  const activeRepository = workspace?.repositories.find(repository => repository.id === activeRepositoryId) ?? LOCAL_REPOSITORY;

  const inactiveTabIds = useMemo(() => new Set(
    (workspace?.tabs ?? [])
      .filter(tab => tab.repositoryId !== activeRepositoryId)
      .map(tab => tab.id),
  ), [workspace, activeRepositoryId]);

  return { workspace, setWorkspace, activeTab, activeRepositoryId, activeRepository, inactiveTabIds };
}

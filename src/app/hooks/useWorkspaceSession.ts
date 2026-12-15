import { useCallback, useMemo, useRef } from 'react';
import { create } from 'zustand';
import type { SetStateAction } from 'react';
import { WorkspaceManager, type WorkspaceRepository, type WorkspaceSnapshot, type WorkspaceTab } from '../../core/domain/workspace';
import { workspaceStore } from '../../infrastructure/storage/database';

const LOCAL_REPOSITORY_ID = 'local-workspace';
const LOCAL_REPOSITORY: WorkspaceRepository = {
  id: LOCAL_REPOSITORY_ID,
  owner: 'local',
  name: 'Локальний робочий простір',
  defaultBranch: 'main',
  selectedBranch: 'main',
};

type RemoteOperation = 'read' | 'sync' | 'commit' | 'push';

interface WorkspaceSessionStore {
  workspace: WorkspaceSnapshot | null;
  setWorkspace: (next: SetStateAction<WorkspaceSnapshot | null>) => void;
  replaceWorkspace: (snapshot: WorkspaceSnapshot | null) => void;
  registerRepository: (repository: WorkspaceRepository) => void;
  removeRepository: (repositoryId: string) => void;
  openTab: (tab: WorkspaceTab) => void;
  updateTab: (tabId: string, updates: Partial<Pick<WorkspaceTab, 'title' | 'branch'>>) => void;
  closeTab: (tabId: string) => void;
  selectTab: (tabId: string) => void;
  activateRepository: (repositoryId: string) => void;
  canUseRemote: (repositoryId: string, operation: RemoteOperation) => boolean;
}

function applyWorkspaceCommand(
  set: (partial: Pick<WorkspaceSessionStore, 'workspace'>) => void,
  get: () => WorkspaceSessionStore,
  command: (manager: WorkspaceManager) => void,
): void {
  const manager = new WorkspaceManager(get().workspace ?? undefined);
  command(manager);
  set({ workspace: manager.getSnapshot() });
}

const useWorkspaceSessionStore = create<WorkspaceSessionStore>((set, get) => ({
  workspace: null,
  setWorkspace: next => set(state => ({
    workspace: typeof next === 'function'
      ? (next as (current: WorkspaceSnapshot | null) => WorkspaceSnapshot | null)(state.workspace)
      : next,
  })),
  replaceWorkspace: snapshot => set({
    workspace: snapshot ? new WorkspaceManager(snapshot).getSnapshot() : null,
  }),
  registerRepository: repository => applyWorkspaceCommand(set, get, manager => manager.registerRepository(repository)),
  removeRepository: repositoryId => applyWorkspaceCommand(set, get, manager => manager.removeRepository(repositoryId)),
  openTab: tab => applyWorkspaceCommand(set, get, manager => manager.openTab(tab)),
  updateTab: (tabId, updates) => applyWorkspaceCommand(set, get, manager => manager.updateTab(tabId, updates)),
  closeTab: tabId => applyWorkspaceCommand(set, get, manager => manager.closeTab(tabId)),
  selectTab: tabId => applyWorkspaceCommand(set, get, manager => manager.selectTab(tabId)),
  activateRepository: repositoryId => applyWorkspaceCommand(set, get, manager => manager.activateRepository(repositoryId)),
  canUseRemote: (repositoryId, operation) => {
    const snapshot = get().workspace;
    return snapshot ? new WorkspaceManager(snapshot).canUseRemote(repositoryId, operation) : false;
  },
}));

/** Shared workspace session source of truth for repositories, tabs and active selection. */
export function useWorkspaceSession() {
  const managerRef = useRef<WorkspaceManager | null>(null);
  const setManager = useCallback((manager: WorkspaceManager | null) => {
    managerRef.current = manager;
  }, []);
  const getManager = useCallback(() => managerRef.current, []);
  const persistWorkspace = useCallback((
    manager: WorkspaceManager,
    options?: { skip?: boolean; onError?: (error: unknown) => void },
  ) => {
    if (options?.skip) return;
    const snapshot = manager.getSnapshot();
    useWorkspaceSessionStore.getState().setWorkspace(snapshot);
    void workspaceStore.save(snapshot).catch(error => options?.onError?.(error));
  }, []);
  const persistCurrentWorkspace = useCallback((options?: { skip?: boolean; onError?: (error: unknown) => void }) => {
    if (options?.skip) return;
    const snapshot = useWorkspaceSessionStore.getState().workspace;
    if (!snapshot) return;
    void workspaceStore.save(snapshot).catch(error => options?.onError?.(error));
  }, []);

  const workspace = useWorkspaceSessionStore(state => state.workspace);
  const setWorkspace = useWorkspaceSessionStore(state => state.setWorkspace);
  const commands = useMemo(() => {
    const store = useWorkspaceSessionStore.getState();
    return {
      replaceWorkspace: store.replaceWorkspace,
      registerRepository: store.registerRepository,
      removeRepository: store.removeRepository,
      openTab: store.openTab,
      updateTab: store.updateTab,
      closeTab: store.closeTab,
      selectTab: store.selectTab,
      activateRepository: store.activateRepository,
      canUseRemote: store.canUseRemote,
    };
  }, []);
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

  return {
    workspace, setWorkspace, activeTab, activeRepositoryId, activeRepository, inactiveTabIds,
    managerRef, setManager, getManager, persistWorkspace, persistCurrentWorkspace, commands,
  };
}

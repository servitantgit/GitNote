import { useCallback, useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { WorkspaceManager, mergeWorkspaceSnapshots, projectLocalWorkspaceSnapshot, type WorkspaceRepository, type WorkspaceSnapshot, type WorkspaceTab } from '../../core/domain/workspace';
import { workspaceStore } from '../../infrastructure/storage/database';

const LOCAL_REPOSITORY_ID = 'local-workspace';
const LOCAL_REPOSITORY: WorkspaceRepository = {
  id: LOCAL_REPOSITORY_ID,
  owner: 'local',
  name: 'Локальний робочий простір',
  defaultBranch: 'main',
  selectedBranch: 'main',
};
const GITHUB_REPOSITORY_PLACEHOLDER: WorkspaceRepository = {
  id: 'github:pending',
  owner: 'GitHub',
  name: 'Оберіть репозиторій GitHub',
  defaultBranch: 'main',
  selectedBranch: 'main',
};

interface WorkspaceSessionStore {
  workspace: WorkspaceSnapshot | null;
  replaceWorkspace: (snapshot: WorkspaceSnapshot | null) => void;
  registerRepository: (repository: WorkspaceRepository) => void;
  removeRepository: (repositoryId: string) => void;
  openTab: (tab: WorkspaceTab) => void;
  updateTab: (tabId: string, updates: Partial<Pick<WorkspaceTab, 'title' | 'branch'>>) => void;
  closeTab: (tabId: string) => void;
  selectTab: (tabId: string) => void;
  activateRepository: (repositoryId: string) => void;
  getSnapshot: () => WorkspaceSnapshot;
  canUseRemote: (repositoryId: string, operation: 'read' | 'sync' | 'commit' | 'push') => boolean;
}

function applyWorkspaceCommand(
  get: () => WorkspaceSessionStore,
  set: (partial: Partial<WorkspaceSessionStore>) => void,
  command: (manager: WorkspaceManager) => void,
): void {
  const manager = new WorkspaceManager(get().workspace ?? undefined);
  command(manager);
  set({ workspace: manager.getSnapshot() });
}

const useWorkspaceSessionStore = create<WorkspaceSessionStore>((set, get) => ({
  workspace: null,
  replaceWorkspace: snapshot => set({
    workspace: snapshot ? new WorkspaceManager(snapshot).getSnapshot() : null,
  }),
  registerRepository: repository => applyWorkspaceCommand(get, set, manager => manager.registerRepository(repository)),
  removeRepository: repositoryId => applyWorkspaceCommand(get, set, manager => manager.removeRepository(repositoryId)),
  openTab: tab => applyWorkspaceCommand(get, set, manager => manager.openTab(tab)),
  updateTab: (tabId, updates) => applyWorkspaceCommand(get, set, manager => manager.updateTab(tabId, updates)),
  closeTab: tabId => applyWorkspaceCommand(get, set, manager => manager.closeTab(tabId)),
  selectTab: tabId => applyWorkspaceCommand(get, set, manager => manager.selectTab(tabId)),
  activateRepository: repositoryId => applyWorkspaceCommand(get, set, manager => manager.activateRepository(repositoryId)),
  getSnapshot: () => {
    const snapshot = get().workspace;
    if (!snapshot) throw new Error('Workspace session has not been initialized.');
    return snapshot;
  },
  canUseRemote: (repositoryId, operation) => {
    const snapshot = get().workspace;
    return snapshot ? new WorkspaceManager(snapshot).canUseRemote(repositoryId, operation) : false;
  },
}));

/** Zustand owns the live serializable workspace snapshot and all repository/tab transitions. */
export function useWorkspaceSession(localOnly = false) {
  const persistCurrentWorkspace = useCallback((options?: { skip?: boolean; onError?: (error: unknown) => void }): Promise<void> => {
    if (options?.skip) return Promise.resolve();
    const snapshot = useWorkspaceSessionStore.getState().workspace;
    if (!snapshot) return Promise.resolve();
    return workspaceStore.save(snapshot)
      .then(merged => {
        // Adopt tabs/repositories opened in other browser tabs; keep this
        // tab's active selection.
        const current = useWorkspaceSessionStore.getState().workspace;
        if (current) {
          const next = mergeWorkspaceSnapshots(merged, current);
          useWorkspaceSessionStore.getState().replaceWorkspace(
            localOnly ? projectLocalWorkspaceSnapshot(next, LOCAL_REPOSITORY_ID) : next,
          );
        }
        try {
          new BroadcastChannel('gitnotes-workspace').postMessage(merged);
        } catch { /* BroadcastChannel unavailable: merge on next save still applies */ }
      })
      .catch(error => { options?.onError?.(error); });
  }, [localOnly]);

  const workspace = useWorkspaceSessionStore(state => state.workspace);

  useEffect(() => {
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel('gitnotes-workspace');
      channel.onmessage = (event: MessageEvent<WorkspaceSnapshot>) => {
        const current = useWorkspaceSessionStore.getState().workspace;
        if (!current || !event.data) return;
        const next = mergeWorkspaceSnapshots(event.data, current);
        useWorkspaceSessionStore.getState().replaceWorkspace(
          localOnly ? projectLocalWorkspaceSnapshot(next, LOCAL_REPOSITORY_ID) : next,
        );
      };
    } catch { /* merge on save remains the correctness mechanism */ }
    return () => channel?.close();
  }, [localOnly]);
  const commands = useMemo(() => {
    const store = useWorkspaceSessionStore.getState();
    return {
      getSnapshot: store.getSnapshot,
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
  // Before hydration and in the signed-in/no-repository state there is no
  // active workspace yet. Never fall back to the local label there: GitHub
  // is primary, local appears only after an explicit switch or sign-out.
  const activeRepositoryId = workspace?.activeRepositoryId ?? (localOnly ? LOCAL_REPOSITORY_ID : '');
  const activeRepository = workspace?.repositories.find(repository => repository.id === activeRepositoryId)
    ?? (localOnly ? LOCAL_REPOSITORY : GITHUB_REPOSITORY_PLACEHOLDER);

  const inactiveTabIds = useMemo(() => new Set(
    (workspace?.tabs ?? [])
      .filter(tab => tab.repositoryId !== activeRepositoryId)
      .map(tab => tab.id),
  ), [workspace, activeRepositoryId]);

  return {
    workspace, activeTab, activeRepositoryId, activeRepository, inactiveTabIds,
    persistCurrentWorkspace, commands,
  };
}

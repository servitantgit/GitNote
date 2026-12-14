import { useMemo, useState } from 'react';
import type { WorkspaceSnapshot } from '../../core/domain/workspace';
import { workspaceTabDocumentType, type WorkspaceTab, type WorkspaceRepository } from '../../core/domain/workspace';

const LOCAL_REPOSITORY_ID = 'local-workspace';
const LOCAL_REPOSITORY: WorkspaceRepository = {
  id: LOCAL_REPOSITORY_ID,
  owner: 'local',
  name: 'Локальний робочий простір',
  defaultBranch: 'main',
  selectedBranch: 'main',
  isPrivate: undefined,
};

export function useWorkspaceSession(initial: WorkspaceSnapshot | null = null) {
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(initial);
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

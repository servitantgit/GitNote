import type { RemoteOperation } from './repository';

/** Stable local storage identity for one GitHub repository branch. */
export function githubBranchWorkspaceId(owner: string, repository: string, branch: string): string {
  const normalizedOwner = owner.trim().toLowerCase();
  const normalizedRepository = repository.trim().toLowerCase();
  const normalizedBranch = branch.trim();
  if (!normalizedOwner || !normalizedRepository || !normalizedBranch) throw new Error('A GitHub owner, repository and branch are required.');
  return `github:${normalizedOwner}/${normalizedRepository}#${encodeURIComponent(normalizedBranch)}`;
}

export interface WorkspaceRepository {
  id: string;
  owner: string;
  name: string;
  defaultBranch: string;
  /** User-selected branch; defaults to the repository's default branch. */
  selectedBranch?: string;
  /** Cached GitHub visibility used by the workspace header. */
  isPrivate?: boolean;
  /**
   * Cached GitHub push permission. Undefined means unknown (GitHub did not
   * report permissions); only an explicit false is shown as read-only.
   */
  canPush?: boolean;
  /** Archived repositories are read-only on GitHub regardless of permissions. */
  archived?: boolean;
  lastKnownHead?: string;
  updatedAt?: number;
}

export type WorkspaceDocumentType = 'note' | 'binary';

/** Push capability from a GitHub repository payload; undefined stays unknown. */
export function githubRepositoryCanPush(repository: {
  archived?: boolean;
  permissions?: { push?: boolean };
}): boolean | undefined {
  if (repository.archived) return false;
  return typeof repository.permissions?.push === 'boolean'
    ? repository.permissions.push
    : undefined;
}

export function repositoryReadOnlyReason(repository: Pick<WorkspaceRepository, 'owner' | 'name' | 'canPush' | 'archived'>): string | null {
  if (repository.canPush !== false) return null;
  return repository.archived
    ? `Репозиторій ${repository.owner}/${repository.name} архівовано на GitHub, тому він доступний лише для читання. Локальні зміни збережено в цьому браузері, але зберегти їх на GitHub не вдасться.`
    : `У вас немає доступу на запис до репозиторію ${repository.owner}/${repository.name} (лише читання). Локальні зміни збережено в цьому браузері, але зберегти їх на GitHub не вдасться.`;
}

export interface WorkspaceTab {
  id: string;
  repositoryId: string;
  branch: string;
  /** Format-neutral identity. Legacy snapshots may contain noteId only. */
  documentType?: WorkspaceDocumentType;
  documentId?: string;
  noteId?: string;
  title: string;
  openedAt: number;
}

export function workspaceTabDocumentType(tab: WorkspaceTab): WorkspaceDocumentType {
  return tab.documentType ?? (tab.noteId ? 'note' : 'binary');
}

export function workspaceTabDocumentId(tab: WorkspaceTab): string {
  return tab.documentId ?? tab.noteId ?? '';
}

/**
 * The unauthenticated entry may use only the persistent local workspace.
 * GitHub repositories/tabs stay dormant in storage for re-login with the
 * same account, but must never be projected into a tokenless window.
 */
export function projectLocalWorkspaceSnapshot(
  snapshot: WorkspaceSnapshot,
  localRepositoryId = 'local-workspace',
): WorkspaceSnapshot {
  const repositories = snapshot.repositories.filter(repository => repository.id === localRepositoryId);
  const tabs = snapshot.tabs.filter(tab => tab.repositoryId === localRepositoryId);
  return {
    repositories,
    tabs,
    activeRepositoryId: repositories.length ? localRepositoryId : null,
    activeTabId: tabs.some(tab => tab.id === snapshot.activeTabId)
      ? snapshot.activeTabId
      : tabs[0]?.id ?? null,
    closedTabs: [],
    removedRepositories: (snapshot.removedRepositories ?? [])
      .filter(tombstone => tombstone.id === localRepositoryId),
  };
}

/**
 * Signed-in startup/login priority: GitHub is the primary workspace and the
 * persistent local workspace is secondary. A stale active local selection
 * from before sign-in (or from an explicit local visit in a previous page
 * load) must not become the landing workspace again. Local repositories,
 * tabs and documents are preserved untouched for an explicit switch; when
 * no GitHub repository is connected yet, no repository is active and the
 * caller shows the repository picker/create flow instead of local files.
 */
export function prioritizeGitHubWorkspaceSnapshot(
  snapshot: WorkspaceSnapshot,
  localRepositoryId = 'local-workspace',
): WorkspaceSnapshot {
  const githubRepositories = snapshot.repositories.filter(repository => repository.id !== localRepositoryId);
  if (!githubRepositories.length) {
    return { ...snapshot, activeRepositoryId: null, activeTabId: null };
  }
  const activeGitHubRepository = githubRepositories.find(repository => repository.id === snapshot.activeRepositoryId);
  const chosenRepository = activeGitHubRepository ?? githubRepositories.reduce((latest, repository) => (
    (repository.updatedAt ?? 0) >= (latest.updatedAt ?? 0) ? repository : latest
  ));
  const activeTab = snapshot.tabs.find(tab => tab.id === snapshot.activeTabId);
  const chosenTab = activeTab?.repositoryId === chosenRepository.id
    ? activeTab
    : snapshot.tabs
      .filter(tab => tab.repositoryId === chosenRepository.id)
      .reduce<WorkspaceTab | null>((latest, tab) => (!latest || tab.openedAt >= latest.openedAt ? tab : latest), null);
  return {
    ...snapshot,
    activeRepositoryId: chosenRepository.id,
    activeTabId: chosenTab?.id ?? null,
  };
}

export interface WorkspaceTombstone { id: string; closedAt: number; }

export interface WorkspaceSnapshot {
  repositories: WorkspaceRepository[];
  tabs: WorkspaceTab[];
  activeRepositoryId: string | null;
  activeTabId: string | null;
  /** Shared across browser tabs: prevents stale snapshots resurrecting closed tabs. */
  closedTabs?: WorkspaceTombstone[];
  removedRepositories?: WorkspaceTombstone[];
}

/**
 * Merges the shared part of two workspace snapshots (repositories and tabs).
 * Active repository/tab are per-browser-tab state and always come from
 * `incoming`. Tombstones win over stale copies; a tab reopened after its
 * tombstone (newer openedAt) survives.
 */
export function mergeWorkspaceSnapshots(
  stored: WorkspaceSnapshot | undefined,
  incoming: WorkspaceSnapshot,
): WorkspaceSnapshot {
  if (!stored) return incoming;
  const mergeTombstones = (
    a: WorkspaceTombstone[] = [], b: WorkspaceTombstone[] = [],
  ): WorkspaceTombstone[] => {
    const byId = new Map<string, WorkspaceTombstone>();
    for (const tombstone of [...a, ...b]) {
      const existing = byId.get(tombstone.id);
      if (!existing || tombstone.closedAt > existing.closedAt) byId.set(tombstone.id, tombstone);
    }
    return [...byId.values()];
  };
  const closedTabs = mergeTombstones(stored.closedTabs, incoming.closedTabs);
  const removedRepositories = mergeTombstones(stored.removedRepositories, incoming.removedRepositories);
  const closedAt = new Map(closedTabs.map(t => [t.id, t.closedAt]));
  const removedAt = new Map(removedRepositories.map(t => [t.id, t.closedAt]));

  const repositories = new Map<string, WorkspaceRepository>();
  for (const repository of [...stored.repositories, ...incoming.repositories]) {
    const existing = repositories.get(repository.id);
    if (!existing || (repository.updatedAt ?? 0) >= (existing.updatedAt ?? 0)) {
      repositories.set(repository.id, repository);
    }
  }
  for (const [id, at] of removedAt) {
    const repository = repositories.get(id);
    if (repository && at >= (repository.updatedAt ?? 0)) repositories.delete(id);
  }

  const tabs = new Map<string, WorkspaceTab>();
  for (const tab of [...stored.tabs, ...incoming.tabs]) {
    const existing = tabs.get(tab.id);
    if (!existing || tab.openedAt >= existing.openedAt) tabs.set(tab.id, tab);
  }
  const mergedTabs = [...tabs.values()]
    .filter(tab => repositories.has(tab.repositoryId))
    .filter(tab => (closedAt.get(tab.id) ?? -1) < tab.openedAt)
    .sort((a, b) => a.openedAt - b.openedAt);

  return {
    repositories: [...repositories.values()],
    tabs: mergedTabs,
    // An explicit null is a real per-window state (signed in, repository
    // picker not chosen yet; or active repository removed). Do not let the
    // shared merge silently reactivate the first tab's repository — that
    // would resurrect the secondary local workspace after GitHub-first
    // startup. Only an invalid non-null selection falls back to a tab.
    activeRepositoryId: incoming.activeRepositoryId === null
      ? null
      : repositories.has(incoming.activeRepositoryId)
        ? incoming.activeRepositoryId : mergedTabs[0]?.repositoryId ?? null,
    activeTabId: incoming.activeTabId === null
      ? null
      : mergedTabs.some(tab => tab.id === incoming.activeTabId)
        ? incoming.activeTabId : mergedTabs[0]?.id ?? null,
    closedTabs: closedTabs.filter(t => !mergedTabs.some(tab => tab.id === t.id)),
    removedRepositories: removedRepositories.filter(t => !repositories.has(t.id)),
  };
}

/** Coordinates global tabs separately from the repository enabled for remote Git operations. */
export class WorkspaceManager {
  private repositories = new Map<string, WorkspaceRepository>();
  private tabs: WorkspaceTab[] = [];
  private activeRepositoryId: string | null = null;
  private activeTabId: string | null = null;
  private closedTabs: WorkspaceTombstone[] = [];
  private removedRepositories: WorkspaceTombstone[] = [];

  constructor(snapshot?: WorkspaceSnapshot) {
    if (!snapshot) return;
    this.repositories = new Map(snapshot.repositories.map(repository => [repository.id, repository]));
    this.tabs = [...snapshot.tabs];
    this.activeRepositoryId = snapshot.activeRepositoryId;
    this.activeTabId = snapshot.activeTabId;
    this.closedTabs = [...(snapshot.closedTabs ?? [])];
    this.removedRepositories = [...(snapshot.removedRepositories ?? [])];
    this.normalize();
  }

  registerRepository(repository: WorkspaceRepository): void {
    this.removedRepositories = this.removedRepositories.filter(t => t.id !== repository.id);
    this.repositories.set(repository.id, { ...repository, updatedAt: repository.updatedAt ?? Date.now() });
    if (!this.activeRepositoryId) this.activeRepositoryId = repository.id;
  }

  removeRepository(repositoryId: string): void {
    const now = Date.now();
    for (const tab of this.tabs.filter(tab => tab.repositoryId === repositoryId)) {
      this.closedTabs = [...this.closedTabs.filter(t => t.id !== tab.id), { id: tab.id, closedAt: now }];
    }
    this.removedRepositories = [
      ...this.removedRepositories.filter(t => t.id !== repositoryId),
      { id: repositoryId, closedAt: now },
    ];
    this.repositories.delete(repositoryId);
    this.tabs = this.tabs.filter(tab => tab.repositoryId !== repositoryId);
    if (this.activeRepositoryId === repositoryId) this.activeRepositoryId = null;
    if (this.activeTabId && !this.tabs.some(tab => tab.id === this.activeTabId)) {
      this.activeTabId = this.tabs[0]?.id ?? null;
    }
  }

  openTab(tab: WorkspaceTab): void {
    if (!this.repositories.has(tab.repositoryId)) throw new Error(`Unknown repository: ${tab.repositoryId}`);
    const existing = this.tabs.find(item => item.id === tab.id);
    if (existing) {
      if (existing.repositoryId !== tab.repositoryId || workspaceTabDocumentType(existing) !== workspaceTabDocumentType(tab) || workspaceTabDocumentId(existing) !== workspaceTabDocumentId(tab)) {
        throw new Error('A tab ID cannot be reused for a different document.');
      }
      this.activeTabId = existing.id;
      return;
    }
    this.closedTabs = this.closedTabs.filter(t => t.id !== tab.id);
    this.tabs.push({ ...tab, documentType: workspaceTabDocumentType(tab), documentId: workspaceTabDocumentId(tab) });
    this.activeTabId = tab.id;
  }

  updateTab(tabId: string, updates: Partial<Pick<WorkspaceTab, 'title' | 'branch'>>): void {
    const index = this.tabs.findIndex(tab => tab.id === tabId);
    if (index < 0) throw new Error(`Unknown tab: ${tabId}`);
    this.tabs[index] = { ...this.tabs[index], ...updates };
  }

  closeTab(tabId: string): void {
    const index = this.tabs.findIndex(tab => tab.id === tabId);
    if (index < 0) return;
    this.tabs.splice(index, 1);
    this.closedTabs = [
      ...this.closedTabs.filter(t => t.id !== tabId),
      { id: tabId, closedAt: Date.now() },
    ];
    if (this.activeTabId === tabId) {
      this.activeTabId = this.tabs[Math.min(index, this.tabs.length - 1)]?.id ?? null;
    }
  }

  selectTab(tabId: string): void {
    if (!this.tabs.some(tab => tab.id === tabId)) throw new Error(`Unknown tab: ${tabId}`);
    this.activeTabId = tabId;
  }

  activateRepository(repositoryId: string): void {
    if (!this.repositories.has(repositoryId)) throw new Error(`Unknown repository: ${repositoryId}`);
    this.activeRepositoryId = repositoryId;
    const activeTab = this.tabs.find(tab => tab.id === this.activeTabId);
    if (activeTab?.repositoryId !== repositoryId) {
      // Landing in a workspace means landing in its document too, not
      // leaving the previous workspace's tab on screen above its tree.
      // Other repositories' tabs stay open and preserved.
      this.activeTabId = this.tabs
        .filter(tab => tab.repositoryId === repositoryId)
        .reduce<WorkspaceTab | null>((latest, tab) => (!latest || tab.openedAt >= latest.openedAt ? tab : latest), null)
        ?.id ?? null;
    }
  }

  canUseRemote(repositoryId: string, _operation: RemoteOperation): boolean {
    return this.repositories.has(repositoryId) && this.activeRepositoryId === repositoryId;
  }

  getSnapshot(): WorkspaceSnapshot {
    return {
      repositories: [...this.repositories.values()],
      tabs: [...this.tabs],
      activeRepositoryId: this.activeRepositoryId,
      activeTabId: this.activeTabId,
      closedTabs: [...this.closedTabs],
      removedRepositories: [...this.removedRepositories],
    };
  }

  private normalize(): void {
    this.tabs = this.tabs.filter(tab => this.repositories.has(tab.repositoryId));
    if (this.activeRepositoryId && !this.repositories.has(this.activeRepositoryId)) this.activeRepositoryId = null;
    if (this.activeTabId && !this.tabs.some(tab => tab.id === this.activeTabId)) {
      this.activeTabId = this.tabs[0]?.id ?? null;
    }
  }
}

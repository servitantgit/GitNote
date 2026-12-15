import { WorkspaceManager, type WorkspaceRepository, type WorkspaceSnapshot, type WorkspaceTab } from '../../core/domain/workspace';

/**
 * Compatibility command facade for the application.
 *
 * WorkspaceManager remains the domain transition engine, but each command
 * applies to the latest Zustand snapshot and publishes the resulting snapshot.
 * No mutable WorkspaceManager instance is retained between commands.
 */
export class WorkspaceSessionCommands {
  constructor(
    private readonly readSnapshot: () => WorkspaceSnapshot | null,
    private readonly publishSnapshot: (snapshot: WorkspaceSnapshot | null) => void,
  ) {}

  getSnapshot(): WorkspaceSnapshot {
    const snapshot = this.readSnapshot();
    if (!snapshot) throw new Error('Workspace session has not been initialized.');
    return snapshot;
  }

  replaceWorkspace(snapshot: WorkspaceSnapshot | null): void {
    this.publishSnapshot(snapshot ? new WorkspaceManager(snapshot).getSnapshot() : null);
  }

  registerRepository(repository: WorkspaceRepository): void {
    this.run(manager => manager.registerRepository(repository));
  }

  removeRepository(repositoryId: string): void {
    this.run(manager => manager.removeRepository(repositoryId));
  }

  openTab(tab: WorkspaceTab): void {
    this.run(manager => manager.openTab(tab));
  }

  updateTab(tabId: string, updates: Partial<Pick<WorkspaceTab, 'title' | 'branch'>>): void {
    this.run(manager => manager.updateTab(tabId, updates));
  }

  closeTab(tabId: string): void {
    this.run(manager => manager.closeTab(tabId));
  }

  selectTab(tabId: string): void {
    this.run(manager => manager.selectTab(tabId));
  }

  activateRepository(repositoryId: string): void {
    this.run(manager => manager.activateRepository(repositoryId));
  }

  canUseRemote(repositoryId: string, operation: 'read' | 'sync' | 'commit' | 'push'): boolean {
    const snapshot = this.readSnapshot();
    return snapshot ? new WorkspaceManager(snapshot).canUseRemote(repositoryId, operation) : false;
  }

  private run(command: (manager: WorkspaceManager) => void): void {
    const manager = new WorkspaceManager(this.readSnapshot() ?? undefined);
    command(manager);
    this.publishSnapshot(manager.getSnapshot());
  }
}

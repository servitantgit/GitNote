import { describe, expect, it, vi } from 'vitest';
import { type WorkspaceRepository, type WorkspaceSnapshot, type WorkspaceTab } from '../../core/domain/workspace';
import { WorkspaceSessionCommands } from './workspace-session-commands';

const repository: WorkspaceRepository = { id: 'repo-a', owner: 'owner', name: 'notes', defaultBranch: 'main' };
const tab: WorkspaceTab = { id: 'note-a', repositoryId: repository.id, branch: 'main', documentType: 'note', documentId: 'note-a', title: 'A', openedAt: 1 };
const initial: WorkspaceSnapshot = { repositories: [repository], tabs: [], activeRepositoryId: repository.id, activeTabId: null };

function setup(snapshot: WorkspaceSnapshot | null = initial) {
  let current = snapshot;
  const publish = vi.fn((next: WorkspaceSnapshot | null) => { current = next; });
  const commands = new WorkspaceSessionCommands(() => current, publish);
  return { commands, publish, read: () => current };
}

describe('WorkspaceSessionCommands', () => {
  it('replaces, normalizes and clears the workspace snapshot', () => {
    const invalid = { ...initial, tabs: [{ ...tab, repositoryId: 'missing' }], activeTabId: tab.id };
    const { commands, publish, read } = setup();

    commands.replaceWorkspace(invalid);
    expect(read()?.tabs).toEqual([]);
    expect(read()?.activeTabId).toBeNull();

    commands.replaceWorkspace(null);
    expect(read()).toBeNull();
    expect(publish).toHaveBeenNthCalledWith(2, null);
  });

  it('applies each command to the latest snapshot and publishes immutable snapshots', () => {
    const { commands, publish, read } = setup();

    commands.openTab(tab);
    commands.updateTab(tab.id, { title: 'Renamed' });
    commands.selectTab(tab.id);

    expect(read()?.tabs).toEqual([{ ...tab, title: 'Renamed' }]);
    expect(read()?.activeTabId).toBe(tab.id);
    expect(publish).toHaveBeenCalledTimes(3);
  });

  it('preserves the WorkspaceManager rule that selecting an inactive tab does not activate its repository', () => {
    const repoB = { ...repository, id: 'repo-b', name: 'other' };
    const tabB = { ...tab, id: 'note-b', repositoryId: repoB.id };
    const snapshot = { ...initial, repositories: [repository, repoB], tabs: [tab, tabB] };
    const { commands, read } = setup(snapshot);

    commands.activateRepository(repository.id);
    commands.selectTab(tabB.id);

    expect(read()?.activeRepositoryId).toBe(repository.id);
    expect(commands.canUseRemote(repository.id, 'push')).toBe(true);
    expect(commands.canUseRemote(repoB.id, 'push')).toBe(false);
  });

  it('preserves validation errors and does not publish a failed command', () => {
    const { commands, publish } = setup();

    expect(() => commands.openTab({ ...tab, repositoryId: 'missing' })).toThrow('Unknown repository');
    expect(publish).not.toHaveBeenCalled();
  });

  it('removes repository tabs without implicitly activating another repository', () => {
    const repoB = { ...repository, id: 'repo-b', name: 'other' };
    const snapshot = { ...initial, repositories: [repository, repoB], tabs: [tab], activeRepositoryId: repository.id };
    const { commands, read } = setup(snapshot);

    commands.removeRepository(repository.id);

    expect(read()?.repositories).toEqual([repoB]);
    expect(read()?.tabs).toEqual([]);
    expect(read()?.activeRepositoryId).toBeNull();
  });

  it('requires an initialized workspace for snapshot reads', () => {
    const { commands } = setup(null);
    expect(() => commands.getSnapshot()).toThrow('not been initialized');
    expect(commands.canUseRemote(repository.id, 'read')).toBe(false);
  });

  it('normalizes restored snapshots using the existing domain rules', () => {
    const invalid = { ...initial, tabs: [{ ...tab, repositoryId: 'missing' }], activeTabId: tab.id };
    const { commands, read } = setup(invalid);

    commands.activateRepository(repository.id);

    expect(read()?.tabs).toEqual([]);
    expect(read()?.activeTabId).toBeNull();
  });
});

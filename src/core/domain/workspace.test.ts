import { describe, expect, it } from 'vitest';
import { githubBranchWorkspaceId, WorkspaceManager, workspaceTabDocumentId, workspaceTabDocumentType, type WorkspaceRepository, type WorkspaceTab } from './workspace';

const repoA: WorkspaceRepository = { id: 'repo-a', owner: 'owner', name: 'notes-a', defaultBranch: 'main' };
const repoB: WorkspaceRepository = { id: 'repo-b', owner: 'owner', name: 'notes-b', defaultBranch: 'develop' };
const tabA: WorkspaceTab = { id: 'tab-a', repositoryId: repoA.id, branch: 'main', noteId: 'note-a', title: 'A', openedAt: 1 };
const tabB: WorkspaceTab = { id: 'tab-b', repositoryId: repoB.id, branch: 'develop', noteId: 'note-b', title: 'B', openedAt: 2 };

describe('WorkspaceManager', () => {
  it('keeps tabs from different repositories open while switching tabs', () => {
    const workspace = new WorkspaceManager();
    workspace.registerRepository(repoA);
    workspace.registerRepository(repoB);
    workspace.openTab(tabA);
    workspace.openTab(tabB);
    workspace.selectTab(tabA.id);
    expect(workspace.getSnapshot().tabs.map(tab => tab.id)).toEqual(['tab-a', 'tab-b']);
    expect(workspace.getSnapshot().activeTabId).toBe(tabA.id);
  });

  it('does not change remote repository focus when selecting an inactive repository tab', () => {
    const workspace = new WorkspaceManager();
    workspace.registerRepository(repoA);
    workspace.registerRepository(repoB);
    workspace.openTab(tabA);
    workspace.openTab(tabB);
    workspace.activateRepository(repoA.id);
    workspace.selectTab(tabB.id);
    expect(workspace.canUseRemote(repoA.id, 'push')).toBe(true);
    expect(workspace.canUseRemote(repoB.id, 'push')).toBe(false);
  });

  it('reactivates remote operations only after explicit repository activation', () => {
    const workspace = new WorkspaceManager();
    workspace.registerRepository(repoA);
    workspace.registerRepository(repoB);
    workspace.activateRepository(repoA.id);
    workspace.activateRepository(repoB.id);
    for (const operation of ['read', 'sync', 'commit', 'push'] as const) {
      expect(workspace.canUseRemote(repoA.id, operation)).toBe(false);
      expect(workspace.canUseRemote(repoB.id, operation)).toBe(true);
    }
  });

  it('does not silently activate another repository when the active one is removed', () => {
    const workspace = new WorkspaceManager();
    workspace.registerRepository(repoA);
    workspace.registerRepository(repoB);
    workspace.activateRepository(repoA.id);
    workspace.removeRepository(repoA.id);
    expect(workspace.getSnapshot().activeRepositoryId).toBeNull();
    expect(workspace.canUseRemote(repoB.id, 'push')).toBe(false);
  });

  it('restores a snapshot and drops tabs whose repository no longer exists', () => {
    const workspace = new WorkspaceManager({
      repositories: [repoA],
      tabs: [tabA, tabB],
      activeRepositoryId: repoB.id,
      activeTabId: tabB.id,
    });
    expect(workspace.getSnapshot().tabs).toEqual([tabA]);
    expect(workspace.getSnapshot().activeRepositoryId).toBeNull();
    expect(workspace.getSnapshot().activeTabId).toBe(tabA.id);
  });

  it('updates a registered repository branch without changing active repository or open tabs', () => {
    const workspace = new WorkspaceManager();
    workspace.registerRepository(repoA);
    workspace.openTab(tabA);
    workspace.registerRepository({ ...repoA, selectedBranch: 'release/2026' });
    expect(workspace.getSnapshot().repositories).toContainEqual({ ...repoA, selectedBranch: 'release/2026' });
    expect(workspace.getSnapshot().activeRepositoryId).toBe(repoA.id);
    expect(workspace.getSnapshot().tabs).toEqual([{ ...tabA, documentType: 'note', documentId: 'note-a' }]);
  });

  it('allows the last tab to close without selecting another tab', () => {
    const workspace = new WorkspaceManager();
    workspace.registerRepository(repoA);
    workspace.openTab(tabA);
    workspace.closeTab(tabA.id);
    expect(workspace.getSnapshot().tabs).toEqual([]);
    expect(workspace.getSnapshot().activeTabId).toBeNull();
  });

  it('updates tab metadata without changing its repository context', () => {
    const workspace = new WorkspaceManager();
    workspace.registerRepository(repoA);
    workspace.openTab(tabA);
    workspace.updateTab(tabA.id, { title: 'Renamed' });
    expect(workspace.getSnapshot().tabs[0]).toMatchObject({ title: 'Renamed', repositoryId: repoA.id, branch: 'main' });
  });

  it('rejects tabs for unknown repositories and conflicting tab IDs', () => {
    const workspace = new WorkspaceManager();
    workspace.registerRepository(repoA);
    expect(() => workspace.openTab(tabB)).toThrow('Unknown repository');
    workspace.openTab(tabA);
    expect(() => workspace.openTab({ ...tabA, noteId: 'different-note' })).toThrow('cannot be reused');
  });
});


describe('format-neutral document tabs', () => {
  const binaryTab: WorkspaceTab = { id: 'binary:doc-1', repositoryId: repoA.id, branch: 'main', documentType: 'binary', documentId: 'doc-1', title: 'Report.docx', openedAt: 3 };
  it('keeps note and binary documents in one ordered tab collection', () => {
    const workspace = new WorkspaceManager(); workspace.registerRepository(repoA); workspace.openTab(tabA); workspace.openTab(binaryTab);
    expect(workspace.getSnapshot().tabs.map(tab => tab.id)).toEqual(['tab-a', 'binary:doc-1']);
    expect(workspaceTabDocumentType(workspace.getSnapshot().tabs[1])).toBe('binary');
    expect(workspaceTabDocumentId(workspace.getSnapshot().tabs[1])).toBe('doc-1');
    expect(workspace.getSnapshot().activeTabId).toBe(binaryTab.id);
  });
  it('reads legacy note-only snapshots without rewriting their stored shape', () => {
    const workspace = new WorkspaceManager({ repositories: [repoA], tabs: [tabA], activeRepositoryId: repoA.id, activeTabId: tabA.id });
    const restored = workspace.getSnapshot().tabs[0];
    expect(workspaceTabDocumentType(restored)).toBe('note');
    expect(workspaceTabDocumentId(restored)).toBe('note-a');
    expect(restored).toEqual(tabA);
  });
  it('rejects reusing a tab ID for a different document type', () => {
    const workspace = new WorkspaceManager(); workspace.registerRepository(repoA); workspace.openTab(tabA);
    expect(() => workspace.openTab({ ...tabA, documentType: 'binary', documentId: 'note-a', noteId: undefined })).toThrow('cannot be reused');
  });
});


describe('GitHub branch workspace identity', () => {
  it('creates a stable, distinct local identity for each branch of the same repository', () => {
    expect(githubBranchWorkspaceId('Owner', 'Notes', 'main')).toBe('github:owner/notes#main');
    expect(githubBranchWorkspaceId('owner', 'notes', 'feature/attachments')).toBe('github:owner/notes#feature%2Fattachments');
    expect(githubBranchWorkspaceId('owner', 'notes', 'main')).not.toBe(githubBranchWorkspaceId('owner', 'notes', 'develop'));
  });
  it('rejects incomplete GitHub branch identities', () => {
    expect(() => githubBranchWorkspaceId('owner', 'notes', '')).toThrow('owner, repository and branch');
  });
});

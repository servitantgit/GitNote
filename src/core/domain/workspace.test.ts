import { describe, expect, it } from 'vitest';
import { githubBranchWorkspaceId, githubRepositoryCanPush, mergeWorkspaceSnapshots, repositoryReadOnlyReason, prioritizeGitHubWorkspaceSnapshot, projectLocalWorkspaceSnapshot, WorkspaceManager, workspaceTabDocumentId, workspaceTabDocumentType, type WorkspaceRepository, type WorkspaceTab } from './workspace';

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

  it('lands in the latest tab of the explicitly activated repository without closing other tabs', () => {
    const workspace = new WorkspaceManager();
    workspace.registerRepository(repoA);
    workspace.registerRepository(repoB);
    workspace.openTab(tabA);
    workspace.openTab(tabB);
    workspace.activateRepository(repoA.id);
    expect(workspace.getSnapshot().activeTabId).toBe(tabA.id);
    expect(workspace.getSnapshot().tabs.map(tab => tab.id)).toEqual(['tab-a', 'tab-b']);
    workspace.closeTab(tabA.id);
    workspace.activateRepository(repoB.id);
    workspace.closeTab(tabB.id);
    workspace.activateRepository(repoA.id);
    expect(workspace.getSnapshot().activeRepositoryId).toBe(repoA.id);
    expect(workspace.getSnapshot().activeTabId).toBeNull();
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
    expect(workspace.getSnapshot().repositories).toContainEqual(expect.objectContaining({ ...repoA, selectedBranch: 'release/2026' }));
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


describe('shared workspace snapshot merge (A-10)', () => {
  const base = {
    repositories: [repoA], tabs: [tabA],
    activeRepositoryId: repoA.id, activeTabId: tabA.id,
  };
  it('unions tabs opened in different browser tabs and keeps incoming active state', () => {
    const other = {
      repositories: [repoA, repoB], tabs: [tabA, tabB],
      activeRepositoryId: repoB.id, activeTabId: tabB.id,
    };
    const merged = mergeWorkspaceSnapshots(other, base);
    expect(merged.tabs.map(tab => tab.id)).toEqual(['tab-a', 'tab-b']);
    expect(merged.repositories.map(repo => repo.id)).toEqual(['repo-a', 'repo-b']);
    // Active selection is per-browser-tab: incoming wins.
    expect(merged.activeTabId).toBe('tab-a');
    expect(merged.activeRepositoryId).toBe('repo-a');
  });

  it('does not resurrect a tab closed in another browser tab', () => {
    const closed = {
      ...base, tabs: [], activeTabId: null,
      closedTabs: [{ id: 'tab-a', closedAt: 10 }],
    };
    const stale = { ...base };
    expect(mergeWorkspaceSnapshots(closed, stale).tabs).toEqual([]);
    // Reopening after the tombstone survives.
    const reopened = { ...base, tabs: [{ ...tabA, openedAt: 11 }] };
    expect(mergeWorkspaceSnapshots(closed, reopened).tabs.map(tab => tab.id)).toEqual(['tab-a']);
  });

  it('records tombstones when closing tabs and removing repositories', () => {
    const workspace = new WorkspaceManager();
    workspace.registerRepository(repoA);
    workspace.openTab(tabA);
    workspace.closeTab(tabA.id);
    expect(workspace.getSnapshot().closedTabs).toEqual([
      expect.objectContaining({ id: 'tab-a' }),
    ]);
    workspace.removeRepository(repoA.id);
    expect(workspace.getSnapshot().removedRepositories).toEqual([
      expect.objectContaining({ id: 'repo-a' }),
    ]);
  });
});

describe('local-only workspace projection', () => {
  it('hides GitHub repositories and tabs from a tokenless window', () => {
    const localRepo: WorkspaceRepository = { id: 'local-workspace', owner: 'local', name: 'Local', defaultBranch: 'main' };
    const localTab: WorkspaceTab = { id: 'note:local', repositoryId: 'local-workspace', branch: 'main', noteId: 'local', title: 'Local', openedAt: 3 };
    const projected = projectLocalWorkspaceSnapshot({
      repositories: [localRepo, repoA], tabs: [localTab, tabA],
      activeRepositoryId: repoA.id, activeTabId: tabA.id,
      closedTabs: [{ id: tabA.id, closedAt: 4 }],
      removedRepositories: [{ id: repoA.id, closedAt: 4 }],
    });
    expect(projected.repositories).toEqual([localRepo]);
    expect(projected.tabs).toEqual([localTab]);
    expect(projected.activeRepositoryId).toBe('local-workspace');
    expect(projected.activeTabId).toBe(localTab.id);
    expect(projected.closedTabs).toEqual([]);
    expect(projected.removedRepositories).toEqual([]);
  });
});


describe('GitHub-first workspace priority', () => {
  const localRepo: WorkspaceRepository = { id: 'local-workspace', owner: 'local', name: 'Local', defaultBranch: 'main', updatedAt: 100 };
  const localTab: WorkspaceTab = { id: 'note:local', repositoryId: 'local-workspace', branch: 'main', noteId: 'local', title: 'Local', openedAt: 100 };

  it('replaces a stale active local workspace with the most recently used GitHub repository and its latest tab', () => {
    const olderGitHub = { ...repoA, updatedAt: 10 };
    const newerGitHub = { ...repoB, updatedAt: 20 };
    const olderTab = { ...tabB, id: 'tab-b-old', openedAt: 2 };
    const newerTab = { ...tabB, id: 'tab-b-new', openedAt: 3 };
    const snapshot = {
      repositories: [localRepo, olderGitHub, newerGitHub],
      tabs: [localTab, tabA, olderTab, newerTab],
      activeRepositoryId: 'local-workspace',
      activeTabId: localTab.id,
      closedTabs: [{ id: 'closed', closedAt: 1 }],
      removedRepositories: [{ id: 'removed', closedAt: 1 }],
    };

    const prioritized = prioritizeGitHubWorkspaceSnapshot(snapshot);

    expect(prioritized.activeRepositoryId).toBe(repoB.id);
    expect(prioritized.activeTabId).toBe(newerTab.id);
    expect(prioritized.repositories).toEqual(snapshot.repositories);
    expect(prioritized.tabs).toEqual(snapshot.tabs);
    expect(prioritized.closedTabs).toEqual(snapshot.closedTabs);
    expect(prioritized.removedRepositories).toEqual(snapshot.removedRepositories);
  });

  it('keeps an already active GitHub repository and a tab from that repository', () => {
    const prioritized = prioritizeGitHubWorkspaceSnapshot({
      repositories: [localRepo, repoA, { ...repoB, updatedAt: 999 }],
      tabs: [localTab, tabA, tabB],
      activeRepositoryId: repoA.id,
      activeTabId: tabA.id,
    });
    expect(prioritized.activeRepositoryId).toBe(repoA.id);
    expect(prioritized.activeTabId).toBe(tabA.id);
  });

  it('does not fall back to local when signed in without a connected GitHub repository', () => {
    const prioritized = prioritizeGitHubWorkspaceSnapshot({
      repositories: [localRepo], tabs: [localTab],
      activeRepositoryId: 'local-workspace', activeTabId: localTab.id,
    });
    expect(prioritized.activeRepositoryId).toBeNull();
    expect(prioritized.activeTabId).toBeNull();
    expect(prioritized.repositories).toEqual([localRepo]);
    expect(prioritized.tabs).toEqual([localTab]);
  });

  it('preserves an explicit null active selection during shared snapshot merge', () => {
    const merged = mergeWorkspaceSnapshots(
      { repositories: [localRepo, repoA], tabs: [localTab, tabA], activeRepositoryId: 'local-workspace', activeTabId: localTab.id },
      { repositories: [localRepo, repoA], tabs: [localTab, tabA], activeRepositoryId: null, activeTabId: null },
    );
    expect(merged.activeRepositoryId).toBeNull();
    expect(merged.activeTabId).toBeNull();
  });
});


describe('repository identity and read-only state', () => {
  it('treats archived and push=false as read-only, missing permissions as unknown', () => {
    expect(githubRepositoryCanPush({ permissions: { push: true } })).toBe(true);
    expect(githubRepositoryCanPush({ permissions: { push: false } })).toBe(false);
    expect(githubRepositoryCanPush({ archived: true, permissions: { push: true } })).toBe(false);
    expect(githubRepositoryCanPush({})).toBeUndefined();
    expect(repositoryReadOnlyReason({ owner: 'owner', name: 'notes', canPush: undefined })).toBeNull();
    expect(repositoryReadOnlyReason({ owner: 'owner', name: 'notes', canPush: false }))
      .toContain('owner/notes (лише читання)');
    expect(repositoryReadOnlyReason({ owner: 'owner', name: 'notes', canPush: false, archived: true }))
      .toContain('архівовано на GitHub');
  });
});

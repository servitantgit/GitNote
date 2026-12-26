import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '../../modules/settings/preferences';
import type { DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceRepository, WorkspaceSnapshot, WorkspaceTab } from '../../core/domain/workspace';
import { initializeApplicationWorkspace, type ApplicationStartupDependencies } from './application-startup';
import { DEMONSTRATION_NOTE_CONTENT, DEMONSTRATION_NOTE_PATH, DEMONSTRATION_NOTE_TITLE } from '../welcome-note';

const localRepository: WorkspaceRepository = {
  id: 'local-workspace',
  owner: 'local',
  name: 'Локальний робочий простір',
  defaultBranch: 'main',
  selectedBranch: 'main',
};

const note: DocumentRecord = {
  id: 'note-1',
  repositoryId: 'local-workspace',
  title: 'Welcome',
  content: 'Content',
  path: 'note-1.md',
  syncState: 'local',
  createdAt: 1,
  updatedAt: 1,
};

function createCommands(initial: WorkspaceSnapshot) {
  let snapshot = initial;
  return {
    replaceWorkspace(next: WorkspaceSnapshot | null) {
      snapshot = next ?? { repositories: [], tabs: [], activeRepositoryId: null, activeTabId: null };
    },
    getSnapshot() {
      return snapshot;
    },
    registerRepository(repository: WorkspaceRepository) {
      snapshot = {
        ...snapshot,
        repositories: [...snapshot.repositories, repository],
        activeRepositoryId: snapshot.activeRepositoryId ?? repository.id,
      };
    },
    closeTab(tabId: string) {
      const tabs = snapshot.tabs.filter(tab => tab.id !== tabId);
      snapshot = {
        ...snapshot,
        tabs,
        activeTabId: snapshot.activeTabId === tabId ? (tabs[0]?.id ?? null) : snapshot.activeTabId,
      };
    },
    openTab(tab: WorkspaceTab) {
      const tabs = [...snapshot.tabs.filter(item => item.id !== tab.id), tab];
      snapshot = { ...snapshot, tabs, activeTabId: tab.id };
    },
  };
}

function createDependencies(overrides: Partial<ApplicationStartupDependencies> = {}) {
  const dependencies: ApplicationStartupDependencies = {
    ensureWorkspaceFolders: vi.fn().mockResolvedValue(undefined),
    loadNotes: vi.fn().mockResolvedValue([note]),
    loadWorkspace: vi.fn().mockResolvedValue(undefined),
    loadBinaryMetadata: vi.fn().mockResolvedValue([]),
    loadPreferences: vi.fn().mockResolvedValue(DEFAULT_PREFERENCES),
    createWelcomeNote: vi.fn(() => note),
    updateWelcomeNote: vi.fn(async (existing, title, content) => ({ ...existing, title, content, updatedAt: existing.updatedAt + 1 })),
    createDocument: vi.fn().mockResolvedValue(undefined),
    listWorkspaceTree: vi.fn().mockResolvedValue([]),
    readBinaryDocument: vi.fn(),
    persistWorkspace: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  return dependencies;
}

describe('initializeApplicationWorkspace', () => {
  it('hydrates Zustand, registers the local repository and opens the first note on a new workspace', async () => {
    const commands = createCommands({
      repositories: [],
      tabs: [],
      activeRepositoryId: null,
      activeTabId: null,
    });
    const dependencies = createDependencies();

    const result = await initializeApplicationWorkspace(commands, dependencies);

    expect(result?.notes).toEqual([note]);
    expect(commands.getSnapshot().repositories).toEqual([localRepository]);
    expect(commands.getSnapshot().tabs).toMatchObject([
      { id: 'note:note-1', documentType: 'note', documentId: 'note-1' },
    ]);
    expect(dependencies.persistWorkspace).toHaveBeenCalledOnce();
  });

  it('updates the existing first note in place with the demonstration title and content', async () => {
    const legacyNote: DocumentRecord = {
      ...note,
      title: 'Моя перша нотатка',
      content: 'Старий текст нотатки',
      path: 'note-1.md',
    };
    const commands = createCommands({
      repositories: [],
      tabs: [],
      activeRepositoryId: null,
      activeTabId: null,
    });
    const restoredTab: WorkspaceTab = {
      id: 'note:note-1', repositoryId: 'local-workspace', branch: 'main', documentType: 'note',
      documentId: legacyNote.id, noteId: legacyNote.id, title: 'Моя перша нотатка', openedAt: 1,
    };
    const dependencies = createDependencies({
      loadNotes: vi.fn().mockResolvedValue([legacyNote]),
      loadWorkspace: vi.fn().mockResolvedValue({
        repositories: [localRepository], tabs: [restoredTab],
        activeRepositoryId: 'local-workspace', activeTabId: restoredTab.id,
      }),
    });

    const result = await initializeApplicationWorkspace(commands, dependencies);

    expect(dependencies.updateWelcomeNote).toHaveBeenCalledWith(
      legacyNote,
      DEMONSTRATION_NOTE_TITLE,
      DEMONSTRATION_NOTE_CONTENT,
    );
    expect(dependencies.createWelcomeNote).not.toHaveBeenCalled();
    expect(dependencies.createDocument).not.toHaveBeenCalled();
    expect(result?.notes).toHaveLength(1);
    expect(result?.notes[0]).toMatchObject({
      id: legacyNote.id,
      path: legacyNote.path,
      title: DEMONSTRATION_NOTE_TITLE,
      content: DEMONSTRATION_NOTE_CONTENT,
    });
    expect(commands.getSnapshot().activeTabId).toBe(`note:${legacyNote.id}`);
    expect(commands.getSnapshot().tabs[0].title).toBe(DEMONSTRATION_NOTE_TITLE);
  });

  it('renames the untouched demo note from its legacy UUID file name', async () => {
    const demoNote: DocumentRecord = {
      ...note, id: '34fe2eb4-20a5-442c-950b-b26eb72ad094',
      title: DEMONSTRATION_NOTE_TITLE, content: DEMONSTRATION_NOTE_CONTENT,
      path: '34fe2eb4-20a5-442c-950b-b26eb72ad094.md',
    };
    const commands = createCommands({ repositories: [], tabs: [], activeRepositoryId: null, activeTabId: null });
    const renameDemonstrationNoteFile = vi.fn(async (existing: DocumentRecord) => ({ ...existing, path: DEMONSTRATION_NOTE_PATH }));
    const dependencies = createDependencies({
      loadNotes: vi.fn().mockResolvedValue([demoNote]),
      renameDemonstrationNoteFile,
    });
    const result = await initializeApplicationWorkspace(commands, dependencies);
    expect(renameDemonstrationNoteFile).toHaveBeenCalledWith(demoNote);
    expect(result?.notes[0].path).toBe(DEMONSTRATION_NOTE_PATH);
  });

  it('does not rename a demo note the user has edited', async () => {
    const edited: DocumentRecord = {
      ...note, id: '34fe2eb4-20a5-442c-950b-b26eb72ad094',
      title: DEMONSTRATION_NOTE_TITLE, content: 'Мої власні записи',
      path: '34fe2eb4-20a5-442c-950b-b26eb72ad094.md',
    };
    const commands = createCommands({ repositories: [], tabs: [], activeRepositoryId: null, activeTabId: null });
    const renameDemonstrationNoteFile = vi.fn();
    const dependencies = createDependencies({
      loadNotes: vi.fn().mockResolvedValue([edited]),
      renameDemonstrationNoteFile,
    });
    await initializeApplicationWorkspace(commands, dependencies);
    expect(renameDemonstrationNoteFile).not.toHaveBeenCalled();
  });

  it('removes restored local tabs whose documents no longer exist', async () => {
    const validTab: WorkspaceTab = {
      id: 'note:note-1',
      repositoryId: 'local-workspace',
      branch: 'main',
      documentType: 'note',
      documentId: 'note-1',
      noteId: 'note-1',
      title: 'Welcome',
      openedAt: 1,
    };
    const staleTab: WorkspaceTab = { ...validTab, id: 'note:missing', documentId: 'missing', noteId: 'missing' };
    const commands = createCommands({
      repositories: [localRepository],
      tabs: [validTab, staleTab],
      activeRepositoryId: 'local-workspace',
      activeTabId: 'note:missing',
    });
    const dependencies = createDependencies({
      loadWorkspace: vi.fn().mockResolvedValue(commands.getSnapshot()),
    });

    await initializeApplicationWorkspace(commands, dependencies);

    expect(commands.getSnapshot().tabs.map(tab => tab.id)).toEqual(['note:note-1']);
    expect(commands.getSnapshot().activeTabId).toBe('note:note-1');
  });

  it('does not publish workspace state when startup is cancelled during loading', async () => {
    const commands = createCommands({
      repositories: [],
      tabs: [],
      activeRepositoryId: null,
      activeTabId: null,
    });
    const dependencies = createDependencies();
    const result = await initializeApplicationWorkspace(commands, dependencies, { isCancelled: () => true });

    expect(result).toBeNull();
    expect(commands.getSnapshot().repositories).toEqual([]);
    expect(dependencies.createDocument).not.toHaveBeenCalled();
    expect(dependencies.persistWorkspace).not.toHaveBeenCalled();
  });

  it('creates and persists the welcome note when the document store is empty', async () => {
    const commands = createCommands({
      repositories: [],
      tabs: [],
      activeRepositoryId: null,
      activeTabId: null,
    });
    const dependencies = createDependencies({
      loadNotes: vi.fn().mockResolvedValue([]),
    });

    const result = await initializeApplicationWorkspace(commands, dependencies);

    expect(dependencies.createWelcomeNote).toHaveBeenCalledOnce();
    expect(dependencies.createDocument).toHaveBeenCalledWith(note);
    expect(result?.notes).toEqual([note]);
    expect(commands.getSnapshot().activeTabId).toBe('note:note-1');
  });
  it('publishes loaded workspace data before reporting a persistence failure', async () => {
    const commands = createCommands({
      repositories: [],
      tabs: [],
      activeRepositoryId: null,
      activeTabId: null,
    });
    const persistenceError = new Error('Workspace persistence failed');
    const onPreferencesLoaded = vi.fn();
    const onWorkspaceLoaded = vi.fn();
    const dependencies = createDependencies({
      persistWorkspace: vi.fn().mockRejectedValue(persistenceError),
    });

    await expect(initializeApplicationWorkspace(commands, dependencies, {
      onPreferencesLoaded,
      onWorkspaceLoaded,
    })).rejects.toBe(persistenceError);

    expect(onPreferencesLoaded).toHaveBeenCalledWith(DEFAULT_PREFERENCES);
    expect(onWorkspaceLoaded).toHaveBeenCalledWith(expect.objectContaining({
      notes: [note],
      fileNodes: [],
    }));
  });

});

describe('GitHub-first startup priority', () => {
  const githubRepository: WorkspaceRepository = {
    id: 'github:owner/notes#main', owner: 'owner', name: 'notes',
    defaultBranch: 'main', selectedBranch: 'main', updatedAt: 20,
  };
  const localTab: WorkspaceTab = {
    id: 'note:note-1', repositoryId: 'local-workspace', branch: 'main',
    documentType: 'note', documentId: 'note-1', noteId: 'note-1', title: 'Welcome', openedAt: 10,
  };
  const githubTab: WorkspaceTab = {
    id: 'note:github-note', repositoryId: githubRepository.id, branch: 'main',
    documentType: 'note', documentId: 'github-note', noteId: 'github-note', title: 'GitHub', openedAt: 5,
  };
  const staleLocalSnapshot: WorkspaceSnapshot = {
    repositories: [localRepository, githubRepository],
    tabs: [localTab, githubTab],
    activeRepositoryId: 'local-workspace',
    activeTabId: localTab.id,
  };

  it('lands in GitHub, not stale local, on signed-in startup and lists the GitHub tree', async () => {
    const commands = createCommands(staleLocalSnapshot);
    const dependencies = createDependencies({
      preferGitHubWorkspace: true,
      loadWorkspace: vi.fn().mockResolvedValue(staleLocalSnapshot),
      listWorkspaceTree: vi.fn().mockResolvedValue([{ id: 'github-file' } as never]),
    });

    const result = await initializeApplicationWorkspace(commands, dependencies);

    expect(commands.getSnapshot().activeRepositoryId).toBe(githubRepository.id);
    expect(commands.getSnapshot().activeTabId).toBe(githubTab.id);
    expect(commands.getSnapshot().tabs).toEqual([localTab, githubTab]);
    expect(dependencies.listWorkspaceTree).toHaveBeenCalledWith(githubRepository.id);
    expect(result?.fileNodes).toEqual([{ id: 'github-file' }]);
  });

  it('keeps local active on signed-out startup', async () => {
    const commands = createCommands(staleLocalSnapshot);
    const dependencies = createDependencies({
      preferGitHubWorkspace: false,
      loadWorkspace: vi.fn().mockResolvedValue(staleLocalSnapshot),
    });

    await initializeApplicationWorkspace(commands, dependencies);

    expect(commands.getSnapshot().activeRepositoryId).toBe('local-workspace');
    expect(commands.getSnapshot().activeTabId).toBe(localTab.id);
    expect(dependencies.listWorkspaceTree).toHaveBeenCalledWith('local-workspace');
  });

  it('leaves no repository active on signed-in startup without GitHub, preserving local tabs for explicit entry', async () => {
    const localOnlySnapshot: WorkspaceSnapshot = {
      repositories: [localRepository], tabs: [localTab],
      activeRepositoryId: 'local-workspace', activeTabId: localTab.id,
    };
    const commands = createCommands(localOnlySnapshot);
    const dependencies = createDependencies({
      preferGitHubWorkspace: true,
      loadWorkspace: vi.fn().mockResolvedValue(localOnlySnapshot),
    });

    await initializeApplicationWorkspace(commands, dependencies);

    expect(commands.getSnapshot().activeRepositoryId).toBeNull();
    expect(commands.getSnapshot().activeTabId).toBeNull();
    expect(commands.getSnapshot().repositories).toEqual([localRepository]);
    expect(commands.getSnapshot().tabs).toEqual([localTab]);
    expect(dependencies.listWorkspaceTree).toHaveBeenCalledWith('');
  });
});

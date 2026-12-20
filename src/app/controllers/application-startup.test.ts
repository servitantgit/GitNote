import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from '../../modules/settings/preferences';
import type { DocumentRecord } from '../../core/domain/document-source';
import type { WorkspaceRepository, WorkspaceSnapshot, WorkspaceTab } from '../../core/domain/workspace';
import { DEMONSTRATION_NOTE_CONTENT } from '../welcome-note';
import { initializeApplicationWorkspace, type ApplicationStartupDependencies } from './application-startup';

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
  title: 'Демонстраційна вкладка',
  content: DEMONSTRATION_NOTE_CONTENT,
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
    openTab(tab: WorkspaceTab) { snapshot = { ...snapshot, tabs: [...snapshot.tabs, tab], activeTabId: tab.id }; },
    closeTab(tabId: string) {
      const tabs = snapshot.tabs.filter(tab => tab.id !== tabId);
      snapshot = {
        ...snapshot,
        tabs,
        activeTabId: snapshot.activeTabId === tabId ? (tabs[0]?.id ?? null) : snapshot.activeTabId,
      };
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
    updateWelcomeNote: vi.fn(async (legacy, title, content) => ({ ...legacy, title, content, updatedAt: legacy.updatedAt + 1 })),
    createDocument: vi.fn().mockResolvedValue(undefined),
    listWorkspaceTree: vi.fn().mockResolvedValue([]),
    readBinaryDocument: vi.fn(),
    persistWorkspace: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  return dependencies;
}

describe('initializeApplicationWorkspace', () => {
  it('opens the demonstration tab when no saved workspace exists', async () => {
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
    expect(commands.getSnapshot().tabs).toEqual([expect.objectContaining({
      id: 'note:note-1',
      title: 'Демонстраційна вкладка',
      documentId: 'note-1',
    })]);
    expect(commands.getSnapshot().activeTabId).toBe('note:note-1');
    expect(dependencies.persistWorkspace).toHaveBeenCalledOnce();
  });

  it('creates and opens a dedicated demonstration note when user documents already exist', async () => {
    const userNote: DocumentRecord = { ...note, id: 'user-note', title: 'My notes', path: 'user-note.md' };
    const demo: DocumentRecord = { ...note, id: 'demo-note', path: 'demo-note.md' };
    const commands = createCommands({ repositories: [], tabs: [], activeRepositoryId: null, activeTabId: null });
    const dependencies = createDependencies({
      loadNotes: vi.fn().mockResolvedValue([userNote]),
      createWelcomeNote: vi.fn(() => demo),
    });

    const result = await initializeApplicationWorkspace(commands, dependencies);

    expect(dependencies.createDocument).toHaveBeenCalledWith(demo);
    expect(result?.notes).toEqual([userNote, demo]);
    expect(commands.getSnapshot().tabs).toEqual([expect.objectContaining({
      id: 'note:demo-note',
      documentId: 'demo-note',
      title: 'Демонстраційна вкладка',
    })]);
  });


  it('migrates an untouched legacy welcome note and updates its restored tab title', async () => {
    const legacy: DocumentRecord = {
      ...note,
      title: 'Моя перша нотатка',
      content: '# Моя перша нотатка\n\nGitNotes — робочий простір для нотаток і документів із Git-контролем версій.\n\n- Source: редагування Markdown\n- Live: Source і Preview поруч із синхронізованою прокруткою\n- Preview: режим читання',
    };
    const savedTab: WorkspaceTab = {
      id: 'note:note-1', repositoryId: 'local-workspace', branch: 'main', documentType: 'note',
      documentId: 'note-1', noteId: 'note-1', title: 'Моя перша нотатка', openedAt: 1,
    };
    const commands = createCommands({
      repositories: [localRepository], tabs: [savedTab], activeRepositoryId: 'local-workspace', activeTabId: savedTab.id,
    });
    const dependencies = createDependencies({
      loadNotes: vi.fn().mockResolvedValue([legacy]),
      loadWorkspace: vi.fn().mockResolvedValue(commands.getSnapshot()),
    });

    const result = await initializeApplicationWorkspace(commands, dependencies);

    expect(dependencies.updateWelcomeNote).toHaveBeenCalledWith(
      legacy,
      'Демонстраційна вкладка',
      expect.stringContaining('Цю вкладку можна безпечно закрити.'),
    );
    expect(result?.notes[0]).toMatchObject({ title: 'Демонстраційна вкладка' });
    expect(result?.notes[0].content).toContain('Цю вкладку можна безпечно закрити.');
    expect(commands.getSnapshot().tabs[0]).toMatchObject({ title: 'Демонстраційна вкладка' });
  });

  it('migrates the existing legacy welcome note in place even when its old body differs', async () => {
    const legacy: DocumentRecord = {
      ...note,
      title: 'Моя перша нотатка',
      content: '# Моя перша нотатка\n\nМій власний текст',
    };
    const commands = createCommands({ repositories: [], tabs: [], activeRepositoryId: null, activeTabId: null });
    const dependencies = createDependencies({ loadNotes: vi.fn().mockResolvedValue([legacy]) });

    const result = await initializeApplicationWorkspace(commands, dependencies);

    expect(dependencies.updateWelcomeNote).toHaveBeenCalledWith(
      legacy,
      'Демонстраційна вкладка',
      expect.stringContaining('Цю вкладку можна безпечно закрити.'),
    );
    expect(dependencies.createWelcomeNote).not.toHaveBeenCalled();
    expect(dependencies.createDocument).not.toHaveBeenCalled();
    expect(result?.notes).toHaveLength(1);
    expect(result?.notes[0]).toMatchObject({
      id: legacy.id,
      title: 'Демонстраційна вкладка',
      content: DEMONSTRATION_NOTE_CONTENT,
    });
    expect(commands.getSnapshot().tabs).toEqual([expect.objectContaining({
      id: `note:${legacy.id}`,
      documentId: legacy.id,
      title: 'Демонстраційна вкладка',
    })]);
  });

  it('keeps an intentionally empty saved tab strip empty', async () => {
    const commands = createCommands({
      repositories: [localRepository],
      tabs: [],
      activeRepositoryId: 'local-workspace',
      activeTabId: null,
    });
    const dependencies = createDependencies({
      loadWorkspace: vi.fn().mockResolvedValue(commands.getSnapshot()),
    });

    await initializeApplicationWorkspace(commands, dependencies);

    expect(commands.getSnapshot().tabs).toEqual([]);
    expect(commands.getSnapshot().activeTabId).toBeNull();
    expect(dependencies.createDocument).not.toHaveBeenCalled();
  });

  it('removes restored local tabs whose documents no longer exist', async () => {
    const validTab: WorkspaceTab = {
      id: 'note:note-1',
      repositoryId: 'local-workspace',
      branch: 'main',
      documentType: 'note',
      documentId: 'note-1',
      noteId: 'note-1',
      title: 'Демонстраційна вкладка',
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
    expect(commands.getSnapshot().tabs).toEqual([expect.objectContaining({ id: 'note:note-1', title: 'Демонстраційна вкладка' })]);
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

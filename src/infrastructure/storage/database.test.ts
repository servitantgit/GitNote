import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitNotesDatabase, DATABASE_NAME, WORKSPACE_SESSION_GENERATION_STORAGE_KEY } from './database';
import { planWorkspaceSearchIndexMigration } from './database';

beforeEach(() => {
  localStorage.removeItem(WORKSPACE_SESSION_GENERATION_STORAGE_KEY);
});

afterEach(() => {
  localStorage.removeItem(WORKSPACE_SESSION_GENERATION_STORAGE_KEY);
});

describe('workspace-scoped search index migration', () => {
  it('associates existing search rows with their document workspace and removes orphans', () => {
    const migration = planWorkspaceSearchIndexMigration([
      { id: 'local-note', grams: ['lo', 'loc'] },
      { id: 'remote-note', grams: ['re', 'rem'] },
      { id: 'orphan', grams: ['st', 'sta'] },
    ], [
      { id: 'local-note', repositoryId: 'local-workspace' },
      { id: 'remote-note', repositoryId: 'github:owner/repo#main' },
    ]);

    expect(migration.updates).toEqual([
      {
        id: 'local-note',
        repositoryId: 'local-workspace',
        workspaceGrams: [
          JSON.stringify(['local-workspace', 'lo']),
          JSON.stringify(['local-workspace', 'loc']),
        ],
      },
      {
        id: 'remote-note',
        repositoryId: 'github:owner/repo#main',
        workspaceGrams: [
          JSON.stringify(['github:owner/repo#main', 're']),
          JSON.stringify(['github:owner/repo#main', 'rem']),
        ],
      },
    ]);
    expect(migration.orphanIds).toEqual(['orphan']);
  });
});

describe('single active workspace database', () => {
  it('uses one shared workspace database namespace', () => {
    expect(DATABASE_NAME).toBe('gitnote-local');
    const database = new GitNotesDatabase(DATABASE_NAME);
    expect(database.tables.map(table => table.name)).toContain('mutationLocks');
    expect(database.tables.map(table => table.name)).toContain('remotePathOperations');
    expect(database.tables.map(table => table.name)).toContain('workspaceLinkIndex');
    expect(database.tables.map(table => table.name)).toContain('workspaceLinkDependencies');
    expect(database.tables.map(table => table.name)).toContain('workspaceLinkIndexVersions');
    expect(() => database.assertSessionOpen()).not.toThrow();
    database.lockWrites();
    expect(() => database.assertSessionOpen()).toThrow('GitNotes session is closing.');
    database.unlockWrites();
    expect(() => database.assertSessionOpen()).toThrow('GitNotes session is closing.');
    const freshSession = new GitNotesDatabase(DATABASE_NAME);
    expect(() => freshSession.assertSessionOpen()).not.toThrow();
    freshSession.close();
    database.close();
  });
});

describe('logout session generation fence', () => {
  it('invalidates other database handles when logout advances the shared generation', () => {
    const name = 'gitnote-test-session-generation';
    const currentSession = new GitNotesDatabase(name);
    const staleSession = new GitNotesDatabase(name);

    try {
      expect(() => currentSession.assertSessionOpen()).not.toThrow();
      expect(() => staleSession.assertSessionOpen()).not.toThrow();

      currentSession.lockWrites();

      expect(() => staleSession.assertSessionOpen()).toThrow('GitNotes session is closing.');
      expect(() => currentSession.assertSessionOpen()).toThrow('GitNotes session is closing.');

      currentSession.unlockWrites();
      // Unlocking the local flag cannot revive the old generation.
      expect(() => currentSession.assertSessionOpen()).toThrow('GitNotes session is closing.');

      const nextSession = new GitNotesDatabase(name);
      try {
        expect(() => nextSession.assertSessionOpen()).not.toThrow();
        expect(() => staleSession.assertSessionOpen()).toThrow('GitNotes session is closing.');
      } finally {
        nextSession.close();
      }
    } finally {
      currentSession.close();
      staleSession.close();
    }
  });
});

describe('logout workspace cleanup', () => {
  it('clears every workspace table and resets only workspace-scoped persisted preferences', async () => {
    const database = new GitNotesDatabase('gitnote-test-logout-cleanup');
    const preferences = {
      theme: 'dark' as const,
      density: 'compact' as const,
      defaultMode: 'source' as const,
      editorFontSize: 17,
      lineWrapping: false,
      lineNumbers: false,
      tabWidth: 2,
      indentationStyle: 'spaces' as const,
      spellcheck: true,
      backgroundSearchIndexing: false,
      outlineOpenByDefault: true,
      minimapOpenByDefault: true,
      restoreTabs: true,
      rememberSidebarState: true,
      sidebarOpen: false,
      fileTreeSort: 'default' as const,
    };
    const stored = { id: 'default', value: preferences, updatedAt: 1 };
    const workspaceTables = database.tables.filter(table => table.name !== 'settings');
    const clearSpies = workspaceTables.map(table => vi.spyOn(table, 'clear').mockResolvedValue(undefined));
    const settingsGet = vi.spyOn(database.settings, 'get').mockResolvedValue(stored);
    const settingsPut = vi.spyOn(database.settings, 'put').mockResolvedValue('default');
    const settingsClear = vi.spyOn(database.settings, 'clear').mockResolvedValue(undefined);
    const transaction = vi.spyOn(database, 'transaction').mockImplementation((async (...args: unknown[]) => {
      const callback = args.at(-1) as (transaction: object) => Promise<void>;
      return callback({});
    }) as typeof database.transaction);

    try {
      database.lockWrites();
      await database.clearWorkspaceData();

      expect(transaction).toHaveBeenCalledOnce();
      expect(transaction).toHaveBeenCalledWith(
        'rw',
        expect.arrayContaining([...workspaceTables, database.settings]),
        expect.any(Function),
      );
      expect(clearSpies).toHaveLength(workspaceTables.length);
      for (const clear of clearSpies) expect(clear).toHaveBeenCalledOnce();
      expect(settingsGet).toHaveBeenCalledWith('default');
      expect(settingsPut).toHaveBeenCalledWith({
        ...stored,
        value: { ...preferences, restoreTabs: false },
        updatedAt: expect.any(Number),
      });
      expect(settingsClear).toHaveBeenCalledOnce();
    } finally {
      database.close();
    }
  });
});

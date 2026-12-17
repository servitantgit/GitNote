import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitNotesDatabase, DATABASE_NAME, WORKSPACE_SESSION_GENERATION_STORAGE_KEY } from './database';
import { createSearchGrams, createWorkspaceSearchGrams } from '../../modules/search/search-index';

beforeEach(() => {
  localStorage.removeItem(WORKSPACE_SESSION_GENERATION_STORAGE_KEY);
});

afterEach(() => {
  localStorage.removeItem(WORKSPACE_SESSION_GENERATION_STORAGE_KEY);
});

describe('workspace-scoped search index migration', () => {
  it('associates existing search rows with their document workspace and removes orphans', async () => {
    const name = 'gitnote-test-search-workspace-migration';
    const legacy = new Dexie(name);
    legacy.version(14).stores({
      notes: 'id, repositoryId',
      binaryDocuments: 'id, repositoryId',
      searchDocuments: 'id, documentType, sourceUpdatedAt, *grams',
    });
    await legacy.open();
    await legacy.table('notes').bulkAdd([
      { id: 'local-note', repositoryId: 'local-workspace' },
      { id: 'remote-note', repositoryId: 'github:owner/repo#main' },
    ]);
    await legacy.table('searchDocuments').bulkAdd([
      { id: 'local-note', documentType: 'note', sourceUpdatedAt: 1, grams: createSearchGrams('shared phrase') },
      { id: 'remote-note', documentType: 'note', sourceUpdatedAt: 1, grams: createSearchGrams('shared phrase') },
      { id: 'orphan', documentType: 'note', sourceUpdatedAt: 1, grams: createSearchGrams('stale') },
    ]);
    legacy.close();

    const database = new GitNotesDatabase(name);
    try {
      await database.open();
      const local = await database.searchDocuments.get('local-note');
      const remote = await database.searchDocuments.get('remote-note');
      expect(local?.repositoryId).toBe('local-workspace');
      expect(local?.workspaceGrams).toEqual(createWorkspaceSearchGrams('local-workspace', 'shared phrase'));
      expect(remote?.repositoryId).toBe('github:owner/repo#main');
      expect(remote?.workspaceGrams).toEqual(createWorkspaceSearchGrams('github:owner/repo#main', 'shared phrase'));
      expect(await database.searchDocuments.get('orphan')).toBeUndefined();
      expect(database.searchDocuments.schema.indexes.map(index => index.name)).toContain('repositoryId');
      expect(database.searchDocuments.schema.indexes.map(index => index.name)).toContain('workspaceGrams');
    } finally {
      database.close();
      await Dexie.delete(name);
    }
  });
});

describe('single active workspace database', () => {
  it('uses one shared workspace database namespace', () => {
    expect(DATABASE_NAME).toBe('gitnote-local');
    const database = new GitNotesDatabase(DATABASE_NAME);
    expect(database.tables.map(table => table.name)).toContain('mutationLocks');
    expect(database.tables.map(table => table.name)).toContain('remotePathOperations');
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
      outlineOpenByDefault: true,
      minimapOpenByDefault: true,
      restoreTabs: true,
      rememberSidebarState: true,
      sidebarOpen: false,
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

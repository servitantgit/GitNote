import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitNotesDatabase, DATABASE_NAME, WORKSPACE_SESSION_GENERATION_STORAGE_KEY } from './database';

beforeEach(() => {
  localStorage.removeItem(WORKSPACE_SESSION_GENERATION_STORAGE_KEY);
});

afterEach(() => {
  localStorage.removeItem(WORKSPACE_SESSION_GENERATION_STORAGE_KEY);
});

describe('single active workspace database', () => {
  it('uses one shared workspace database namespace', () => {
    expect(DATABASE_NAME).toBe('gitnote-local');
    const database = new GitNotesDatabase(DATABASE_NAME);
    expect(database.tables.map(table => table.name)).toContain('mutationLocks');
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
  it('rejects writes from another database handle after logout invalidates the shared generation', async () => {
    const name = 'gitnote-test-session-generation';
    const currentSession = new GitNotesDatabase(name);
    const staleSession = new GitNotesDatabase(name);
    await currentSession.open();
    await staleSession.open();

    try {
      await staleSession.notes.put({
        id: 'before-logout',
        repositoryId: 'github:owner/repo#main',
        title: 'Before logout',
        content: 'Existing content',
        path: 'before.md',
        syncState: 'clean',
        createdAt: 1,
        updatedAt: 1,
      });

      currentSession.lockWrites();

      expect(() => staleSession.assertSessionOpen()).toThrow('GitNotes session is closing.');
      await expect(staleSession.notes.put({
        id: 'after-logout',
        repositoryId: 'github:owner/repo#main',
        title: 'Late write',
        content: 'Must be rejected',
        path: 'late.md',
        syncState: 'local',
        createdAt: 2,
        updatedAt: 2,
      })).rejects.toThrow('GitNotes session is closing.');

      currentSession.unlockWrites();
      expect(() => currentSession.assertSessionOpen()).toThrow('GitNotes session is closing.');

      const nextSession = new GitNotesDatabase(name);
      expect(() => nextSession.assertSessionOpen()).not.toThrow();
      nextSession.close();
    } finally {
      currentSession.close();
      staleSession.close();
      await currentSession.delete();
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

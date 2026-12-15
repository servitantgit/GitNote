import { describe, expect, it, vi } from 'vitest';
import { GitNotesDatabase, DATABASE_NAME } from './database';

describe('single active workspace database', () => {
  it('uses one shared workspace database namespace', () => {
    expect(DATABASE_NAME).toBe('gitnote-local');
    const database = new GitNotesDatabase(DATABASE_NAME);
    expect(database.tables.map(table => table.name)).toContain('mutationLocks');
    expect(() => database.assertSessionOpen()).not.toThrow();
    database.lockWrites();
    expect(() => database.assertSessionOpen()).toThrow('GitNotes session is closing.');
    database.unlockWrites();
    expect(() => database.assertSessionOpen()).not.toThrow();
    database.close();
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

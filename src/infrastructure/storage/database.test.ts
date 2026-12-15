import { describe, expect, it, vi } from 'vitest';
import { createAccountDatabase, createAccountDatabaseSession, GitNotesDatabase, LEGACY_DATABASE_NAME, type GitNotesDatabase } from './database';
import { createLocalDocumentSources } from './local-document-source';

describe('account database factory', () => {
  it('creates a database namespace from a verified positive numeric account ID', () => {
    const database = createAccountDatabase(296985294);

    expect(database.name).toBe('gitnote-account-296985294');
    expect(database.isOpen()).toBe(false);
    expect(database.tables.map(table => table.name)).toEqual([
      'drafts', 'notes', 'workspaces', 'fileNodes', 'binaryDocuments',
      'searchDocuments', 'settings', 'noteAttachments', 'remoteFiles', 'remoteManifests',
    ]);
    database.close();
  });

  it('keeps different accounts in different database namespaces', () => {
    const first = createAccountDatabase(101);
    const second = createAccountDatabase(202);

    expect(first.name).not.toBe(second.name);
    expect(first.name).toBe('gitnote-account-101');
    expect(second.name).toBe('gitnote-account-202');
    first.close();
    second.close();
  });

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects invalid account ID %s',
    accountId => {
      expect(() => createAccountDatabase(accountId)).toThrow(
        'A verified positive GitHub account ID is required.',
      );
    },
  );

  it('creates a frozen session bound to exactly one account database', () => {
    const session = createAccountDatabaseSession(101);
    const close = vi.spyOn(session.database, 'close');

    expect(Object.isFrozen(session)).toBe(true);
    expect(session.accountId).toBe(101);
    expect(session.databaseName).toBe('gitnote-account-101');
    expect(session.database.name).toBe(session.databaseName);

    session.close();
    expect(close).toHaveBeenCalledOnce();
  });

  it('creates independent session handles for different accounts', () => {
    const first = createAccountDatabaseSession(101);
    const second = createAccountDatabaseSession(202);

    expect(first.database).not.toBe(second.database);
    expect(first.databaseName).not.toBe(second.databaseName);
    first.close();
    expect(second.database.isOpen()).toBe(false);
    second.close();
  });

  it('rejects invalid IDs before creating an account session', () => {
    expect(() => createAccountDatabaseSession(0)).toThrow(
      'A verified positive GitHub account ID is required.',
    );
  });

  it('keeps the existing unscoped database name explicitly separate', () => {
    expect(LEGACY_DATABASE_NAME).toBe('gitnote-local');
    const accountDatabase = createAccountDatabase(101);
    expect(accountDatabase.name).not.toBe(LEGACY_DATABASE_NAME);
    accountDatabase.close();
  });
});


describe('account-bound document adapters', () => {
  it('keeps text and binary document operations inside the injected database handle', async () => {
    const createDatabaseHandle = () => {
      const notes = new Map<string, { id: string; content: string; [key: string]: unknown }>();
      const binaryDocuments = new Map<string, { id: string; content: Blob; [key: string]: unknown }>();
      return {
        notes: {
          add: async (record: { id: string; content: string; [key: string]: unknown }) => { notes.set(record.id, record); },
          get: async (id: string) => notes.get(id),
        },
        binaryDocuments: {
          add: async (record: { id: string; content: Blob; [key: string]: unknown }) => { binaryDocuments.set(record.id, record); },
          get: async (id: string) => binaryDocuments.get(id),
        },
      } as unknown as GitNotesDatabase;
    };
    const first = createLocalDocumentSources(createDatabaseHandle());
    const second = createLocalDocumentSources(createDatabaseHandle());
    const meta = {
      id: 'shared-document-id',
      repositoryId: 'owner/repository:main',
      title: 'Shared ID',
      syncState: 'clean' as const,
      createdAt: 1,
      updatedAt: 1,
    };

    await first.documentSource.create(meta, 'account 101');
    await second.documentSource.create(meta, 'account 202');

    expect((await first.documentSource.read(meta.id)).content).toBe('account 101');
    expect((await second.documentSource.read(meta.id)).content).toBe('account 202');

    const binaryMeta = {
      ...meta,
      id: 'shared-binary-id',
      mediaType: 'application/octet-stream',
      size: 3,
    };
    await first.binaryDocumentSource.create({ ...binaryMeta, content: new Blob(['one']) });
    await second.binaryDocumentSource.create({ ...binaryMeta, content: new Blob(['second']) });

    expect((await first.binaryDocumentSource.read(binaryMeta.id)).content.size).toBe(3);
    expect((await second.binaryDocumentSource.read(binaryMeta.id)).content.size).toBe(6);
  });
});


describe('logout workspace cleanup', () => {
  it('clears workspace records and resets only workspace-scoped persisted preferences', async () => {
    const database = new GitNotesDatabase('gitnote-test-logout-cleanup');
    await database.open();

    try {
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
      await database.settings.put({ id: 'default', value: preferences, updatedAt: 1 });
      await database.drafts.put({
        id: 'draft-1', repositoryId: 'owner/repo:main', path: 'note.md', content: 'unsaved', updatedAt: 1,
      });

      database.lockWrites();
      await database.clearWorkspaceData();

      expect(await database.drafts.count()).toBe(0);
      expect(await database.settings.get('default')).toMatchObject({
        id: 'default',
        value: { ...preferences, restoreTabs: false },
      });
      await expect(database.drafts.put({
        id: 'late-write', repositoryId: 'owner/repo:main', path: 'late.md', content: 'late', updatedAt: 2,
      })).rejects.toThrow('GitNotes session is closing. This write was rejected.');
    } finally {
      database.unlockWrites();
      await database.delete();
    }
  });
});

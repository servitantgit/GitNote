import { describe, expect, it, vi } from 'vitest';
import { createAccountDatabase, createAccountDatabaseSession, LEGACY_DATABASE_NAME } from './database';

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

import { describe, expect, it } from 'vitest';
import { createAccountDatabase, LEGACY_DATABASE_NAME } from './database';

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

  it('keeps the existing unscoped database name explicitly separate', () => {
    expect(LEGACY_DATABASE_NAME).toBe('gitnote-local');
    const accountDatabase = createAccountDatabase(101);
    expect(accountDatabase.name).not.toBe(LEGACY_DATABASE_NAME);
    accountDatabase.close();
  });
});

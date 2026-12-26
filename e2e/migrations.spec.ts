import { expect, test, type Page } from '@playwright/test';
import { openLocalWorkspace } from './local-workspace';
const databaseName = 'gitnote-local';
const repositoryId = 'local-workspace';

async function seedLegacyDatabase(
  page: Page,
  version: 1 | 2 | 3 | 4 | 6 | 11 | 13 | 14,
  data: {
    notes?: Array<Record<string, unknown>>;
    draft?: Record<string, unknown>;
    workspace?: Record<string, unknown>;
    fileNodes?: Array<Record<string, unknown>>;
    binaryDocuments?: Array<Record<string, unknown>>;
    remoteFiles?: Array<Record<string, unknown>>;
    remoteManifests?: Array<Record<string, unknown>>;
    mutationLocks?: Array<Record<string, unknown>>;
    searchDocuments?: Array<Record<string, unknown>>;
  } = {},
) {
  // IndexedDB is unavailable on about:blank because it has an opaque origin.
  // Use an inert document served on the app's origin without booting the app.
  await page.route('**/__playwright_seed__', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><body></body></html>',
  }));
  await page.goto('/__playwright_seed__');
  await page.evaluate(({ databaseName, version, data }) => new Promise<void>((resolve, reject) => {
    // Dexie maps schema version 1.0 to native IndexedDB version 10, 2.0 to 20, etc.
    // Seed the same native version used by a real database created through Dexie.
    const request = indexedDB.open(databaseName, version * 10);
    request.onupgradeneeded = () => {
      const db = request.result;
      const drafts = db.createObjectStore('drafts', { keyPath: 'id' });
      for (const index of ['repositoryId', 'path', 'updatedAt']) drafts.createIndex(index, index);

      if (version >= 2) {
        const notes = db.createObjectStore('notes', { keyPath: 'id' });
        for (const index of ['repositoryId', 'title', 'createdAt', 'updatedAt']) notes.createIndex(index, index);
        if (version >= 4) {
          notes.createIndex('path', 'path');
          notes.createIndex('syncState', 'syncState');
        }
        for (const note of data.notes ?? []) notes.add(note);
      }

      if (version >= 3) {
        const workspaces = db.createObjectStore('workspaces', { keyPath: 'id' });
        workspaces.createIndex('updatedAt', 'updatedAt');
        if (data.workspace) workspaces.add(data.workspace);
      }
      if (version >= 5) {
        const nodes = db.createObjectStore('fileNodes', { keyPath: 'id' });
        nodes.createIndex('repositoryId', 'repositoryId');
        nodes.createIndex('[repositoryId+path]', ['repositoryId', 'path']);
        nodes.createIndex('[repositoryId+parentPath]', ['repositoryId', 'parentPath']);
        nodes.createIndex('[repositoryId+kind]', ['repositoryId', 'kind']);
        nodes.createIndex('documentId', 'documentId');
        for (const node of data.fileNodes ?? []) nodes.add(node);
      }

      if (version >= 6) {
        const binaries = db.createObjectStore('binaryDocuments', { keyPath: 'id' });
        for (const index of ['repositoryId', 'title', 'createdAt', 'updatedAt', 'path', 'syncState']) {
          binaries.createIndex(index, index);
        }
        for (const document of data.binaryDocuments ?? []) {
          binaries.add({
            ...document,
            content: new Blob(['legacy binary payload'], { type: String(document.mediaType ?? 'application/octet-stream') }),
          });
        }
      }


      if (version >= 7) {
        const search = db.createObjectStore('searchDocuments', { keyPath: 'id' });
        search.createIndex('documentType', 'documentType');
        search.createIndex('sourceUpdatedAt', 'sourceUpdatedAt');
        search.createIndex('grams', 'grams', { multiEntry: true });
        for (const document of data.searchDocuments ?? []) search.add(document);
      }
      if (version >= 8) db.createObjectStore('settings', { keyPath: 'id' });
      if (version >= 9) {
        const attachments = db.createObjectStore('noteAttachments', { keyPath: 'id' });
        attachments.createIndex('noteId', 'noteId');
        attachments.createIndex('createdAt', 'createdAt');
      }
      if (version >= 10) {
        const remoteFiles = db.createObjectStore('remoteFiles', { keyPath: 'id' });
        for (const index of ['repositoryId', 'path', 'documentId']) remoteFiles.createIndex(index, index);
        for (const record of data.remoteFiles ?? []) remoteFiles.add(record);
      }
      if (version >= 12) {
        const manifests = db.createObjectStore('remoteManifests', { keyPath: 'id' });
        for (const index of ['repositoryId', 'branch', 'headSha', 'capturedAt']) manifests.createIndex(index, index);
        for (const record of data.remoteManifests ?? []) manifests.add(record);
      }
      if (version >= 13) {
        const locks = db.createObjectStore('mutationLocks', { keyPath: 'id' });
        locks.createIndex('expiresAt', 'expiresAt');
        for (const record of data.mutationLocks ?? []) locks.add(record);
      }
      if (version >= 14) {
        const operations = db.createObjectStore('remotePathOperations', { keyPath: 'id' });
        operations.createIndex('repositoryId', 'repositoryId');
        operations.createIndex('sourcePath', 'sourcePath');
        operations.createIndex('currentPath', 'currentPath');
        operations.createIndex('updatedAt', 'updatedAt');
        operations.createIndex('[repositoryId+sourcePath]', ['repositoryId', 'sourcePath']);
        operations.createIndex('[repositoryId+currentPath]', ['repositoryId', 'currentPath']);
      }
      if (data.draft) drafts.add(data.draft);
    };
    request.onsuccess = () => {
      const db = request.result;
      if (db.version !== version * 10) {
        db.close();
        reject(new Error(`Expected native IndexedDB version ${version * 10}, received ${db.version}.`));
        return;
      }
      db.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  }), { databaseName, version, data });
}

async function readDatabase(page: Page) {
  return page.evaluate(databaseName => new Promise<{
    nativeVersion: number;
    mutationLocksStoreExists: boolean;
    mutationLocks: Array<Record<string, unknown>>;
    remotePathOperationsStoreExists: boolean;
    remotePathOperations: Array<Record<string, unknown>>;
    drafts: Array<Record<string, unknown>>;
    notes: Array<Record<string, unknown>>;
    nodes: Array<Record<string, unknown>>;
    binaryDocuments: Array<{ id: string; repositoryId: string; title: string; mediaType: string; contentSize: number }>;
    remoteFiles: Array<Record<string, unknown>>;
    remoteManifests: Array<Record<string, unknown>>;
    searchIndex?: { count: number; indexes: Array<{ name: string; multiEntry: boolean }>; rows: Array<Record<string, unknown>> };
    workspace?: Record<string, unknown>;
  }>((resolve, reject) => {
    const request = indexedDB.open(databaseName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const stores = ['drafts', 'notes', 'fileNodes', 'workspaces', 'binaryDocuments', 'searchDocuments', 'settings', 'noteAttachments', 'remoteFiles', 'remoteManifests', 'remotePathOperations', 'mutationLocks'].filter(name => db.objectStoreNames.contains(name));
      const result: {
        nativeVersion: number;
        mutationLocksStoreExists: boolean;
        mutationLocks: Array<Record<string, unknown>>;
        remotePathOperationsStoreExists: boolean;
        remotePathOperations: Array<Record<string, unknown>>;
        drafts: Array<Record<string, unknown>>;
        notes: Array<Record<string, unknown>>;
        nodes: Array<Record<string, unknown>>;
        binaryDocuments: Array<{ id: string; repositoryId: string; title: string; mediaType: string; contentSize: number }>;
        remoteFiles: Array<Record<string, unknown>>;
        remoteManifests: Array<Record<string, unknown>>;
        searchIndex?: { count: number; indexes: Array<{ name: string; multiEntry: boolean }>; rows: Array<Record<string, unknown>> };
        workspace?: Record<string, unknown>;
      } = {
        nativeVersion: db.version,
        mutationLocksStoreExists: db.objectStoreNames.contains('mutationLocks'),
        mutationLocks: [],
        remotePathOperationsStoreExists: db.objectStoreNames.contains('remotePathOperations'),
        remotePathOperations: [],
        drafts: [], notes: [], nodes: [], binaryDocuments: [], remoteFiles: [], remoteManifests: [],
      };
      const transaction = db.transaction(stores, 'readonly');
      if (stores.includes('drafts')) transaction.objectStore('drafts').getAll().onsuccess = event => {
        result.drafts = (event.target as IDBRequest).result;
      };
      if (stores.includes('notes')) transaction.objectStore('notes').getAll().onsuccess = event => {
        result.notes = (event.target as IDBRequest).result;
      };
      if (stores.includes('fileNodes')) transaction.objectStore('fileNodes').getAll().onsuccess = event => {
        result.nodes = (event.target as IDBRequest).result;
      };
      if (stores.includes('workspaces')) transaction.objectStore('workspaces').get('default').onsuccess = event => {
        result.workspace = (event.target as IDBRequest).result;
      };
      if (stores.includes('binaryDocuments')) transaction.objectStore('binaryDocuments').getAll().onsuccess = event => {
        result.binaryDocuments = ((event.target as IDBRequest).result as Array<Record<string, unknown>>).map(document => ({
          id: String(document.id),
          repositoryId: String(document.repositoryId),
          title: String(document.title),
          mediaType: String(document.mediaType),
          contentSize: (document.content as Blob).size,
        }));
      };
      if (stores.includes('remoteFiles')) transaction.objectStore('remoteFiles').getAll().onsuccess = event => {
        result.remoteFiles = (event.target as IDBRequest).result;
      };
      if (stores.includes('remoteManifests')) transaction.objectStore('remoteManifests').getAll().onsuccess = event => {
        result.remoteManifests = (event.target as IDBRequest).result;
      };
      if (stores.includes('mutationLocks')) transaction.objectStore('mutationLocks').getAll().onsuccess = event => {
        result.mutationLocks = (event.target as IDBRequest).result;
      };
      if (stores.includes('remotePathOperations')) transaction.objectStore('remotePathOperations').getAll().onsuccess = event => {
        result.remotePathOperations = (event.target as IDBRequest).result;
      };
      if (stores.includes('searchDocuments')) {
        const store = transaction.objectStore('searchDocuments');
        result.searchIndex = {
          count: 0,
          indexes: Array.from(store.indexNames).map(name => ({ name, multiEntry: store.index(name).multiEntry })),
          rows: [],
        };
        store.count().onsuccess = event => { result.searchIndex!.count = (event.target as IDBRequest<number>).result; };
        store.getAll().onsuccess = event => { result.searchIndex!.rows = (event.target as IDBRequest).result; };
      }
      transaction.oncomplete = () => {
        db.close();
        resolve(result);
      };
      transaction.onerror = () => reject(transaction.error);
    };
  }), databaseName);
}


test('upgrades a version 6 database with search and remote baseline stores without changing existing data', async ({ page }) => {
  const noteId = 'legacy-note-v6';
  const binaryId = 'legacy-binary-v6';
  await seedLegacyDatabase(page, 6, {
    notes: [{
      id: noteId,
      repositoryId,
      title: 'Version six note',
      content: 'Existing Markdown content must survive',
      path: 'Notes/version-six.md',
      syncState: 'dirty',
      baseSha: 'legacy-base-sha',
      createdAt: 600,
      updatedAt: 700,
    }],
    fileNodes: [
      {
        id: 'legacy-v6-note-node',
        repositoryId,
        path: 'Notes/version-six.md',
        parentPath: 'Notes',
        name: 'version-six.md',
        kind: 'file',
        documentId: noteId,
        createdAt: 600,
        updatedAt: 700,
      },
      {
        id: 'legacy-v6-binary-node',
        repositoryId,
        path: 'Documents/keep.txt',
        parentPath: 'Documents',
        name: 'keep.txt',
        kind: 'file',
        documentId: binaryId,
        createdAt: 610,
        updatedAt: 710,
      },
    ],
    binaryDocuments: [{
      id: binaryId,
      repositoryId,
      title: 'keep.txt',
      mediaType: 'text/plain',
      size: 21,
      syncState: 'clean',
      createdAt: 610,
      updatedAt: 710,
      path: 'Documents/keep.txt',
    }],
  });

  await openLocalWorkspace(page);
  // One name: header shows the file name, not the legacy stored title.
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('version-six');
  const stored = await readDatabase(page);
  expect(stored.nativeVersion).toBe(160);
  expect(stored.remotePathOperationsStoreExists).toBe(true);
  expect(stored.mutationLocksStoreExists).toBe(true);
  expect(stored.mutationLocks).toEqual([]);
  expect(stored.notes).toContainEqual(expect.objectContaining({
    id: noteId,
    content: 'Existing Markdown content must survive',
    path: 'Notes/version-six.md',
    syncState: 'dirty',
    baseSha: 'legacy-base-sha',
  }));
  expect(stored.nodes).toContainEqual(expect.objectContaining({
    id: 'legacy-v6-note-node',
    documentId: noteId,
    path: 'Notes/version-six.md',
  }));
  expect(stored.nodes).toContainEqual(expect.objectContaining({
    id: 'legacy-v6-binary-node',
    documentId: binaryId,
    path: 'Documents/keep.txt',
  }));
  expect(stored.binaryDocuments).toContainEqual(expect.objectContaining({
    id: binaryId,
    title: 'keep.txt',
    mediaType: 'text/plain',
    contentSize: 21,
  }));
  expect(stored.remoteFiles).toEqual([]);
  expect(stored.searchIndex).toEqual(expect.objectContaining({
    count: 0,
    indexes: expect.arrayContaining([
      expect.objectContaining({ name: 'documentType', multiEntry: false }),
      expect.objectContaining({ name: 'sourceUpdatedAt', multiEntry: false }),
      expect.objectContaining({ name: 'grams', multiEntry: true }),
    ]),
  }));
});

test('upgrades a version 1 database without losing existing drafts', async ({ page }) => {
  await seedLegacyDatabase(page, 1, {
    draft: {
      id: 'legacy-draft-v1',
      repositoryId,
      path: 'Notes/draft.md',
      content: 'Draft from schema version 1',
      updatedAt: 100,
    },
  });

  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');
  const stored = await readDatabase(page);
  expect(stored.nativeVersion).toBe(160);
  expect(stored.remotePathOperationsStoreExists).toBe(true);
  expect(stored.mutationLocksStoreExists).toBe(true);
  expect(stored.mutationLocks).toEqual([]);
  expect(stored.remoteFiles).toEqual([]);
  expect(stored.drafts).toContainEqual(expect.objectContaining({
    id: 'legacy-draft-v1',
    content: 'Draft from schema version 1',
  }));
  expect(stored.notes.length).toBe(1);
  expect(stored.nodes).toContainEqual(expect.objectContaining({ kind: 'folder', path: 'Notes' }));
});

test('upgrades version 2 notes into VFS files without changing document IDs or content', async ({ page }) => {
  await seedLegacyDatabase(page, 2, {
    notes: [{
      id: 'legacy-note-v2',
      repositoryId,
      title: 'Legacy note',
      content: 'Content from schema version 2',
      createdAt: 200,
      updatedAt: 300,
    }],
  });

  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('legacy-note-legacy-n');
  const stored = await readDatabase(page);
  const note = stored.notes.find(item => item.id === 'legacy-note-v2');
  expect(note).toMatchObject({
    id: 'legacy-note-v2',
    content: 'Content from schema version 2',
    path: 'Notes/legacy-note-legacy-n.md',
    syncState: 'local',
  });
  expect(stored.nodes).toContainEqual(expect.objectContaining({
    repositoryId,
    path: note?.path,
    kind: 'file',
    documentId: 'legacy-note-v2',
  }));
});

test('upgrades version 3 while preserving the saved workspace and open tab', async ({ page }) => {
  const noteId = 'legacy-note-v3';
  const snapshot = {
    repositories: [{ id: repositoryId, owner: 'local', name: 'Legacy workspace', defaultBranch: 'main' }],
    tabs: [{ id: `note:${noteId}`, repositoryId, branch: 'main', noteId, title: 'Workspace note', openedAt: 400 }],
    activeRepositoryId: repositoryId,
    activeTabId: `note:${noteId}`,
  };
  await seedLegacyDatabase(page, 3, {
    notes: [{
      id: noteId,
      repositoryId,
      title: 'Workspace note',
      content: 'Workspace state must survive migration',
      createdAt: 200,
      updatedAt: 300,
    }],
    workspace: { id: 'default', snapshot, updatedAt: 400 },
  });

  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('workspace-note-legacy-n');
  await expect(page.getByRole('button', { name: 'Активний репозиторій' })).toContainText('Legacy workspace');
  const stored = await readDatabase(page);
  // A-10 merge persistence adds empty tombstone collections; the saved
  // repositories, tabs and active selection are preserved unchanged.
  expect(stored.workspace?.snapshot).toEqual({
    ...snapshot, closedTabs: [], removedRepositories: [],
  });
  expect(stored.nodes).toContainEqual(expect.objectContaining({
    path: 'Notes/workspace-note-legacy-n.md',
    documentId: noteId,
    kind: 'file',
  }));
});

test('upgrades version 4 paths safely, resolves duplicate paths and preserves sync metadata', async ({ page }) => {
  await seedLegacyDatabase(page, 4, {
    notes: [
      {
        id: 'legacy-v4-a',
        repositoryId,
        title: 'Legacy A',
        content: 'First document',
        path: 'Archive/legacy.md',
        syncState: 'dirty',
        baseSha: 'base-sha-a',
        createdAt: 100,
        updatedAt: 200,
      },
      {
        id: 'legacy-v4-b',
        repositoryId,
        title: 'Legacy B',
        content: 'Second document',
        path: 'Archive/legacy.md',
        syncState: 'local',
        createdAt: 110,
        updatedAt: 210,
      },
      {
        id: 'legacy-v4-c',
        repositoryId,
        title: 'Traversal',
        content: 'Unsafe legacy path',
        path: 'Notes/../../outside.md',
        syncState: 'conflict',
        baseSha: 'base-sha-c',
        createdAt: 120,
        updatedAt: 220,
      },
    ],
  });

  await openLocalWorkspace(page);
  // The app opens the most recently updated note first; all three records are
  // checked below, so this assertion does not depend on insertion order.
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('traversal-legacy-v4-c');
  const stored = await readDatabase(page);
  const migrated = stored.notes.filter(item => String(item.id).startsWith('legacy-v4-'));
  expect(migrated).toHaveLength(3);
  const paths = migrated.map(item => String(item.path));
  expect(new Set(paths).size).toBe(3);
  expect(paths).toContain('Archive/legacy.md');
  expect(paths.every(path => !path.split('/').includes('..'))).toBe(true);
  expect(migrated.find(item => item.id === 'legacy-v4-a')).toMatchObject({
    syncState: 'dirty',
    baseSha: 'base-sha-a',
  });
  expect(migrated.find(item => item.id === 'legacy-v4-c')).toMatchObject({
    syncState: 'conflict',
    baseSha: 'base-sha-c',
  });
  for (const note of migrated) {
    expect(stored.nodes).toContainEqual(expect.objectContaining({
      repositoryId,
      path: note.path,
      kind: 'file',
      documentId: note.id,
    }));
  }
});


test('upgrades schema v13 to v14 by adding remote path operations without changing branch data', async ({ page }) => {
  const branchRepositoryId = 'github:owner/repo#main';
  const noteId = 'legacy-note-v13';
  const baseline = {
    id: branchRepositoryId + ':README.md', repositoryId: branchRepositoryId, path: 'README.md',
    sha: 'v13-blob-sha', mode: '100644', documentId: noteId, kind: 'note',
  };
  const manifest = {
    id: 'remote-manifest:' + branchRepositoryId + '#main',
    repositoryId: branchRepositoryId, branch: 'main', headSha: 'v13-head', capturedAt: 1300,
    files: [{ path: 'README.md', sha: baseline.sha, size: 24, mode: '100644', kind: 'note' }],
  };
  const mutationLock = { id: 'legacy-lock', owner: 'legacy-owner', expiresAt: 9999999999999 };
  await seedLegacyDatabase(page, 13, {
    notes: [{
      id: noteId, repositoryId: branchRepositoryId, title: 'Version thirteen note',
      content: 'v13 data must survive', path: 'README.md', syncState: 'clean',
      baseSha: baseline.sha, baseMode: '100644', createdAt: 1300, updatedAt: 1400,
    }],
    remoteFiles: [baseline],
    remoteManifests: [manifest],
    mutationLocks: [mutationLock],
  });

  await openLocalWorkspace(page);
  await expect(page.getByRole('button', { name: 'Активний репозиторій' })).toBeVisible();
  const stored = await readDatabase(page);
  expect(stored.nativeVersion).toBe(160);
  expect(stored.remotePathOperationsStoreExists).toBe(true);
  expect(stored.remotePathOperations).toEqual([]);
  expect(stored.notes).toContainEqual(expect.objectContaining({
    id: noteId, content: 'v13 data must survive', path: 'README.md', baseSha: baseline.sha,
  }));
  expect(stored.remoteFiles).toContainEqual(baseline);
  expect(stored.remoteManifests).toContainEqual(manifest);
  expect(stored.mutationLocks).toContainEqual(mutationLock);
});

test('upgrades schema v14 search rows to workspace-scoped index entries without losing documents', async ({ page }) => {
  const localId = 'legacy-local-search-v14';
  const remoteId = 'legacy-remote-search-v14';
  const localRepositoryId = 'local-workspace';
  const remoteRepositoryId = 'github:owner/notes#main';
  const sharedGrams = ['sh', 'sha', 'ha', 'har'];
  await seedLegacyDatabase(page, 14, {
    notes: [
      {
        id: localId, repositoryId: localRepositoryId, title: 'Local search note',
        content: 'shared phrase in local workspace', path: 'Notes/local-search.md',
        syncState: 'local', createdAt: 1400, updatedAt: 1400,
      },
      {
        id: remoteId, repositoryId: remoteRepositoryId, title: 'Remote search note',
        content: 'shared phrase in GitHub workspace', path: 'remote-search.md',
        syncState: 'clean', baseSha: 'remote-search-sha', createdAt: 1410, updatedAt: 1410,
      },
    ],
    searchDocuments: [
      { id: localId, documentType: 'note', title: 'Local search note', path: 'Notes/local-search.md', format: 'markdown', text: 'shared phrase in local workspace', grams: sharedGrams, sourceUpdatedAt: 1400 },
      { id: remoteId, documentType: 'note', title: 'Remote search note', path: 'remote-search.md', format: 'markdown', text: 'shared phrase in GitHub workspace', grams: sharedGrams, sourceUpdatedAt: 1410 },
      { id: 'legacy-orphan-search-v14', documentType: 'note', title: 'Orphan', text: 'stale text', grams: ['st', 'sta'], sourceUpdatedAt: 1420 },
    ],
  });

  await openLocalWorkspace(page);
  await expect(page.getByRole('button', { name: 'Активний репозиторій' })).toBeVisible();
  const stored = await readDatabase(page);
  expect(stored.nativeVersion).toBe(160);
  expect(stored.notes).toContainEqual(expect.objectContaining({
    id: localId, content: 'shared phrase in local workspace', repositoryId: localRepositoryId,
  }));
  expect(stored.notes).toContainEqual(expect.objectContaining({
    id: remoteId, content: 'shared phrase in GitHub workspace', repositoryId: remoteRepositoryId,
    baseSha: 'remote-search-sha',
  }));
  expect(stored.searchIndex).toEqual(expect.objectContaining({
    count: 2,
    indexes: expect.arrayContaining([
      expect.objectContaining({ name: 'repositoryId', multiEntry: false }),
      expect.objectContaining({ name: 'workspaceGrams', multiEntry: true }),
    ]),
  }));
  expect(stored.searchIndex?.rows).toContainEqual(expect.objectContaining({
    id: localId,
    repositoryId: localRepositoryId,
    workspaceGrams: sharedGrams.map(gram => JSON.stringify([localRepositoryId, gram])),
  }));
  expect(stored.searchIndex?.rows).toContainEqual(expect.objectContaining({
    id: remoteId,
    repositoryId: remoteRepositoryId,
    workspaceGrams: sharedGrams.map(gram => JSON.stringify([remoteRepositoryId, gram])),
  }));
  expect(stored.searchIndex?.rows.some(row => row.id === 'legacy-orphan-search-v14')).toBe(false);
});

test('adds remote manifest and mutation lock stores to schema version 11 without changing existing repository data', async ({ page }) => {
  const noteId = 'legacy-note-v11';
  const baseline = { id: 'legacy-remote-file-v11', repositoryId: 'github:owner/repo#main', path: 'README.md',
    sha: 'existing-blob-sha', mode: '100644', documentId: noteId, kind: 'note' };
  await seedLegacyDatabase(page, 11, {
    notes: [{ id: noteId, repositoryId: baseline.repositoryId, title: 'Version eleven note',
      content: 'Existing content must remain intact', path: 'README.md', syncState: 'clean',
      baseSha: baseline.sha, createdAt: 1100, updatedAt: 1200 }],
    remoteFiles: [baseline],
  });

  await openLocalWorkspace(page);
  await expect(page.getByRole('button', { name: 'Активний репозиторій' })).toBeVisible();
  const stored = await readDatabase(page);
  expect(stored.nativeVersion).toBe(160);
  expect(stored.remotePathOperationsStoreExists).toBe(true);
  expect(stored.mutationLocksStoreExists).toBe(true);
  expect(stored.mutationLocks).toEqual([]);
  expect(stored.notes).toContainEqual(expect.objectContaining({ id: noteId,
    content: 'Existing content must remain intact', path: 'README.md', syncState: 'clean', baseSha: baseline.sha }));
  expect(stored.remoteFiles).toContainEqual(baseline);
  expect(stored.remoteManifests).toEqual([]);

  const manifest = { id: 'remote-manifest:github:owner/repo#main#main', repositoryId: 'github:owner/repo#main',
    branch: 'main', headSha: 'manifest-head', capturedAt: 1300,
    files: [{ path: 'README.md', sha: baseline.sha, size: 42, mode: '100644', kind: 'note' }] };
  await page.evaluate(async ({ databaseName, manifest }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('remoteManifests', 'readwrite');
      transaction.objectStore('remoteManifests').put(manifest);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
  }, { databaseName, manifest });
  await page.reload();
  expect((await readDatabase(page)).remoteManifests).toContainEqual(manifest);
});

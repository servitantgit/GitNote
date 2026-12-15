import Dexie, { type EntityTable } from 'dexie';
import type { WorkspaceSnapshot } from '../../core/domain/workspace';
import type { RemoteFileBaseline } from '../../core/domain/working-tree';
import type { RemoteRepositoryManifest } from '../../core/domain/remote-manifest';
import type { BinaryDocumentRecord, DocumentAttachmentRecord, DocumentRecord } from '../../core/domain/document-source';
import { normalizeWorkspacePath, type WorkspaceFileNode } from '../../core/domain/workspace-file-system';
import { DEFAULT_PREFERENCES, retainDevicePreferencesAfterLogout, type AppPreferences } from '../../modules/settings/preferences';

export interface LocalDraft {
  id: string;
  repositoryId: string;
  path: string;
  content: string;
  updatedAt: number;
}

export type LocalNote = DocumentRecord;

interface StoredWorkspace {
  id: string;
  snapshot: WorkspaceSnapshot;
  updatedAt: number;
}

interface StoredPreferences { id: string; value: AppPreferences; updatedAt: number; }

export interface StoredRemoteRepositoryManifest extends RemoteRepositoryManifest { id: string; }

export interface LocalSearchDocument {
  id: string;
  documentType: 'note' | 'binary';
  title: string;
  path?: string;
  format: string;
  text: string;
  /** Unique lower-case bigrams and trigrams used by the multi-entry IndexedDB index. */
  grams: string[];
  /** Source document timestamp used to detect stale extracted text. */
  sourceUpdatedAt: number;
}

export const LEGACY_DATABASE_NAME = 'gitnote-local';

export class GitNotesDatabase extends Dexie {
  private writesLocked = false;
  private readonly cleanupTransactions = new WeakSet<object>();
  drafts!: EntityTable<LocalDraft, 'id'>;
  notes!: EntityTable<LocalNote, 'id'>;
  workspaces!: EntityTable<StoredWorkspace, 'id'>;
  fileNodes!: EntityTable<WorkspaceFileNode, 'id'>;
  binaryDocuments!: EntityTable<BinaryDocumentRecord, 'id'>;
  searchDocuments!: EntityTable<LocalSearchDocument, 'id'>;
  settings!: EntityTable<StoredPreferences, 'id'>;
  noteAttachments!: EntityTable<DocumentAttachmentRecord, 'id'>;
  remoteFiles!: EntityTable<RemoteFileBaseline, 'id'>;
  remoteManifests!: EntityTable<StoredRemoteRepositoryManifest, 'id'>;

  constructor(databaseName: string) {
    super(databaseName);
    this.version(1).stores({ drafts: 'id, repositoryId, path, updatedAt' });
    this.version(2).stores({
      drafts: 'id, repositoryId, path, updatedAt',
      notes: 'id, repositoryId, title, createdAt, updatedAt',
    });
    this.version(3).stores({
      drafts: 'id, repositoryId, path, updatedAt',
      notes: 'id, repositoryId, title, createdAt, updatedAt',
      workspaces: 'id, updatedAt',
    });
    this.version(4).stores({
      drafts: 'id, repositoryId, path, updatedAt',
      notes: 'id, repositoryId, title, createdAt, updatedAt, path, syncState',
      workspaces: 'id, updatedAt',
    }).upgrade(transaction => transaction.table('notes').toCollection().modify(note => {
      if (!note.syncState) note.syncState = 'local';
    }));
    this.version(5).stores({
      drafts: 'id, repositoryId, path, updatedAt',
      notes: 'id, repositoryId, title, createdAt, updatedAt, path, syncState',
      workspaces: 'id, updatedAt',
      fileNodes: 'id, repositoryId, [repositoryId+path], [repositoryId+parentPath], [repositoryId+kind], documentId',
    }).upgrade(async transaction => {
      const notesTable = transaction.table('notes');
      const nodesTable = transaction.table('fileNodes');
      const notes = await notesTable.toArray();
      const folders = new Map<string, WorkspaceFileNode>();
      const occupied = new Set<string>();
      const now = Date.now();

      for (const note of notes) {
        const repositoryId = note.repositoryId;
        const title = typeof note.title === 'string' && note.title.trim() ? note.title.trim() : 'Без назви';
        const slug = title.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'note';
        const rawPath = typeof note.path === 'string' && note.path.trim()
          ? note.path
          : `Notes/${slug}-${String(note.id).slice(0, 8)}.md`;
        let path: string;
        try {
          path = normalizeWorkspacePath(rawPath);
          if (!path) throw new Error('Empty document path.');
        } catch {
          path = `Notes/${slug}-${String(note.id)}.md`;
        }
        let key = `${repositoryId}:${path}`;
        if (occupied.has(key)) path = `Notes/${slug}-${String(note.id)}.md`;
        key = `${repositoryId}:${path}`;
        let collisionSuffix = 1;
        while (occupied.has(key)) {
          path = `Notes/${slug}-${String(note.id)}-${collisionSuffix}.md`;
          key = `${repositoryId}:${path}`;
          collisionSuffix += 1;
        }
        occupied.add(key);

        const segments = path.split('/');
        let parentPath = '';
        for (const segment of segments.slice(0, -1)) {
          const folderPath = parentPath ? `${parentPath}/${segment}` : segment;
          const folderKey = `${repositoryId}:${folderPath}`;
          if (!folders.has(folderKey)) {
            const folder: WorkspaceFileNode = {
              id: `migration-folder:${repositoryId}:${folderPath}`,
              repositoryId,
              path: folderPath,
              parentPath,
              name: segment,
              kind: 'folder',
              createdAt: now,
              updatedAt: now,
            };
            folders.set(folderKey, folder);
          }
          parentPath = folderPath;
        }

        const file: WorkspaceFileNode = {
          id: `migration-file:${note.id}`,
          repositoryId,
          path,
          parentPath,
          name: segments[segments.length - 1],
          kind: 'file',
          documentId: note.id,
          createdAt: note.createdAt ?? now,
          updatedAt: note.updatedAt ?? now,
        };
        note.path = path;
        if (!note.syncState) note.syncState = 'local';
        await notesTable.put(note);
        await nodesTable.put(file);
      }

      if (folders.size) await nodesTable.bulkPut([...folders.values()]);
    });
    this.version(6).stores({
      drafts: 'id, repositoryId, path, updatedAt',
      notes: 'id, repositoryId, title, createdAt, updatedAt, path, syncState',
      workspaces: 'id, updatedAt',
      fileNodes: 'id, repositoryId, [repositoryId+path], [repositoryId+parentPath], [repositoryId+kind], documentId',
      binaryDocuments: 'id, repositoryId, title, createdAt, updatedAt, path, syncState',
    });
    this.version(7).stores({
      drafts: 'id, repositoryId, path, updatedAt', notes: 'id, repositoryId, title, createdAt, updatedAt, path, syncState',
      workspaces: 'id, updatedAt', fileNodes: 'id, repositoryId, [repositoryId+path], [repositoryId+parentPath], [repositoryId+kind], documentId',
      binaryDocuments: 'id, repositoryId, title, createdAt, updatedAt, path, syncState', searchDocuments: 'id, documentType, sourceUpdatedAt, *grams',
    });
    this.version(8).stores({
      drafts: 'id, repositoryId, path, updatedAt', notes: 'id, repositoryId, title, createdAt, updatedAt, path, syncState',
      workspaces: 'id, updatedAt', fileNodes: 'id, repositoryId, [repositoryId+path], [repositoryId+parentPath], [repositoryId+kind], documentId',
      binaryDocuments: 'id, repositoryId, title, createdAt, updatedAt, path, syncState', searchDocuments: 'id, documentType, sourceUpdatedAt, *grams', settings: 'id',
    });
    this.version(9).stores({
      drafts: 'id, repositoryId, path, updatedAt', notes: 'id, repositoryId, title, createdAt, updatedAt, path, syncState',
      workspaces: 'id, updatedAt', fileNodes: 'id, repositoryId, [repositoryId+path], [repositoryId+parentPath], [repositoryId+kind], documentId',
      binaryDocuments: 'id, repositoryId, title, createdAt, updatedAt, path, syncState', searchDocuments: 'id, documentType, sourceUpdatedAt, *grams',
      settings: 'id', noteAttachments: 'id, noteId, createdAt',
    });
    this.version(10).stores({
      drafts: 'id, repositoryId, path, updatedAt', notes: 'id, repositoryId, title, createdAt, updatedAt, path, syncState',
      workspaces: 'id, updatedAt', fileNodes: 'id, repositoryId, [repositoryId+path], [repositoryId+parentPath], [repositoryId+kind], documentId',
      binaryDocuments: 'id, repositoryId, title, createdAt, updatedAt, path, syncState', searchDocuments: 'id, documentType, sourceUpdatedAt, *grams',
      settings: 'id', noteAttachments: 'id, noteId, createdAt', remoteFiles: 'id, repositoryId, path, documentId',
    });
    this.version(11).stores({
      drafts: 'id, repositoryId, path, updatedAt', notes: 'id, repositoryId, title, createdAt, updatedAt, path, syncState',
      workspaces: 'id, updatedAt', fileNodes: 'id, repositoryId, [repositoryId+path], [repositoryId+parentPath], [repositoryId+kind], documentId',
      binaryDocuments: 'id, repositoryId, title, createdAt, updatedAt, path, syncState', searchDocuments: 'id, documentType, sourceUpdatedAt, *grams',
      settings: 'id', noteAttachments: 'id, noteId, createdAt', remoteFiles: 'id, repositoryId, path, documentId',
    });
    this.version(12).stores({
      drafts: 'id, repositoryId, path, updatedAt', notes: 'id, repositoryId, title, createdAt, updatedAt, path, syncState',
      workspaces: 'id, updatedAt', fileNodes: 'id, repositoryId, [repositoryId+path], [repositoryId+parentPath], [repositoryId+kind], documentId',
      binaryDocuments: 'id, repositoryId, title, createdAt, updatedAt, path, syncState', searchDocuments: 'id, documentType, sourceUpdatedAt, *grams',
      settings: 'id', noteAttachments: 'id, noteId, createdAt', remoteFiles: 'id, repositoryId, path, documentId',
      remoteManifests: 'id, repositoryId, branch, headSha, capturedAt',
    });

    // A logout lock blocks every Dexie mutation, including writes that resume
    // after an awaited network/compression operation. The cleanup transaction
    // is the only transaction allowed to delete the cache while the lock is held.
    for (const table of this.tables) {
      table.hook('creating', (_key, _value, transaction) => this.assertWriteAllowed(transaction));
      table.hook('updating', (_changes, _key, _value, transaction) => this.assertWriteAllowed(transaction));
      table.hook('deleting', (_key, _value, transaction) => this.assertWriteAllowed(transaction));
    }
  }

  lockWrites(): void {
    this.writesLocked = true;
  }

  unlockWrites(): void {
    this.writesLocked = false;
  }

  async clearWorkspaceData(): Promise<void> {
    const workspaceTables = this.tables.filter(table => table.name !== 'settings');
    await this.transaction('rw', [...workspaceTables, this.settings], async transaction => {
      this.cleanupTransactions.add(transaction);
      try {
        await Promise.all(workspaceTables.map(table => table.clear()));
        const storedPreferences = await this.settings.get('default');
        if (storedPreferences) {
          await this.settings.put({
            ...storedPreferences,
            value: retainDevicePreferencesAfterLogout(storedPreferences.value),
            updatedAt: Date.now(),
          });
        }
      } finally {
        this.cleanupTransactions.delete(transaction);
      }
    });
  }

  private assertWriteAllowed(transaction: object): void {
    if (this.writesLocked && !this.cleanupTransactions.has(transaction)) {
      throw new Error('GitNotes session is closing. This write was rejected.');
    }
  }
}

/**
 * Create an isolated persistence namespace for one verified GitHub account.
 * Call only after /user has validated the immutable numeric account ID.
 * The returned handle is intentionally explicit; callers must not redirect it
 * to another account while asynchronous operations are in flight.
 */
export function createAccountDatabase(accountId: number): GitNotesDatabase {
  if (!Number.isSafeInteger(accountId) || accountId <= 0) {
    throw new RangeError('A verified positive GitHub account ID is required.');
  }
  return new GitNotesDatabase(`gitnote-account-${accountId}`);
}

/**
 * Immutable account-bound handle passed explicitly to storage consumers.
 * Closing this session closes only its own Dexie instance.
 */
export interface AccountDatabaseSession {
  readonly accountId: number;
  readonly databaseName: string;
  readonly database: GitNotesDatabase;
  close(): void;
}

/** Create a session only after the account ID has been verified against GitHub /user. */
export function createAccountDatabaseSession(accountId: number): AccountDatabaseSession {
  const accountDatabase = createAccountDatabase(accountId);
  return Object.freeze({
    accountId,
    databaseName: accountDatabase.name,
    database: accountDatabase,
    close: () => accountDatabase.close(),
  });
}

/** Legacy unassigned database. Keep for compatibility/quarantine only during migration. */
export const database = new GitNotesDatabase(LEGACY_DATABASE_NAME);

export const draftStore = {
  async save(draft: LocalDraft): Promise<void> { await database.drafts.put(draft); },
  async get(id: string): Promise<LocalDraft | undefined> { return database.drafts.get(id); },
  async listForRepository(repositoryId: string): Promise<LocalDraft[]> {
    return database.drafts.where('repositoryId').equals(repositoryId).toArray();
  },
  async remove(id: string): Promise<void> { await database.drafts.delete(id); },
};

/** Local-first note storage. This store never contacts GitHub. */
export const noteStore = {
  async list(repositoryId: string): Promise<LocalNote[]> {
    return database.notes.where('repositoryId').equals(repositoryId).sortBy('updatedAt').then(notes => notes.reverse());
  },
  async get(id: string): Promise<LocalNote | undefined> { return database.notes.get(id); },
  async save(note: LocalNote): Promise<void> { await database.notes.put(note); },
  async remove(id: string): Promise<void> {
    await database.transaction('rw', database.notes, database.noteAttachments, async () => {
      await database.notes.delete(id);
      const attachmentIds = await database.noteAttachments.where('noteId').equals(id).primaryKeys();
      await database.noteAttachments.bulkDelete(attachmentIds);
    });
  },
};

/** Persists open tabs and repository workspace state locally. */
export const workspaceStore = {
  async get(): Promise<WorkspaceSnapshot | undefined> { return (await database.workspaces.get('default'))?.snapshot; },
  async save(snapshot: WorkspaceSnapshot): Promise<void> { await database.workspaces.put({ id: 'default', snapshot, updatedAt: Date.now() }); },
};

export const settingsStore = {
  async get(): Promise<AppPreferences> {
    const stored = await database.settings.get('default');
    return { ...DEFAULT_PREFERENCES, ...stored?.value };
  },
  async save(value: AppPreferences): Promise<void> { await database.settings.put({ id: 'default', value, updatedAt: Date.now() }); },
};

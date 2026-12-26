import Dexie, { type EntityTable } from 'dexie';
import { mergeWorkspaceSnapshots, projectLocalWorkspaceSnapshot, type WorkspaceSnapshot } from '../../core/domain/workspace';
import type { RemoteFileBaseline } from '../../core/domain/working-tree';
import type { RemoteRepositoryManifest } from '../../core/domain/remote-manifest';
import type { RemotePathOperation } from '../../core/domain/remote-path-operations';
import type { BinaryDocumentRecord, DocumentAttachmentRecord, DocumentRecord } from '../../core/domain/document-source';
import { normalizeWorkspacePath, type WorkspaceFileNode } from '../../core/domain/workspace-file-system';
import { normalizePreferences, retainDevicePreferencesAfterLogout, type AppPreferences } from '../../modules/settings/preferences';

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

export interface GitHubMutationLockRecord { id: string; owner: string; expiresAt: number; }
export interface WorkspaceLinkIndexRecord {
  id: string;
  repositoryId: string;
  branch: string;
  path: string;
  sourceVersion: string;
  targets: string[];
  indexedAt: number;
}

export interface WorkspaceLinkDependencyRecord {
  id: string;
  repositoryId: string;
  branch: string;
  targetPath: string;
  sourcePath: string;
  sourceVersion: string;
}

export interface WorkspaceLinkIndexVersionRecord {
  id: string;
  repositoryId: string;
  branch: string;
  manifestVersion: string;
  /** Local indexed-set generation; changes atomically with documents+index. */
  generation?: number;
  status: 'building' | 'ready' | 'stale';
  updatedAt: number;
}


export interface LocalSearchDocument {
  id: string;
  repositoryId: string;
  workspaceGrams: string[];
  documentType: 'note' | 'binary';
  title: string;
  path?: string;
  format: string;
  text: string;
  /** Unique lower-case bigrams and trigrams used by the multi-entry IndexedDB index. */
  grams: string[];
  /** Source document timestamp used to detect stale extracted text. */
  sourceUpdatedAt: number;
  /** Blob SHA for remote-only documents indexed without materializing them. */
  sourceSha?: string;
}

export interface WorkspaceSearchIndexMigrationPlan {
  updates: Array<{ id: string; repositoryId: string; workspaceGrams: string[] }>;
  orphanIds: string[];
}

/** Pure migration planner so workspace ownership can be tested without IndexedDB. */
export function planWorkspaceSearchIndexMigration(
  searchRows: Array<{ id: string; grams?: string[] }>,
  documents: Array<{ id: string; repositoryId: string }>,
): WorkspaceSearchIndexMigrationPlan {
  const repositoryByDocumentId = new Map(documents.map(document => [document.id, document.repositoryId]));
  const updates: WorkspaceSearchIndexMigrationPlan['updates'] = [];
  const orphanIds: string[] = [];
  for (const row of searchRows) {
    const repositoryId = repositoryByDocumentId.get(row.id);
    if (!repositoryId) {
      orphanIds.push(row.id);
      continue;
    }
    const grams = Array.isArray(row.grams) ? row.grams : [];
    updates.push({
      id: row.id,
      repositoryId,
      workspaceGrams: grams.map(gram => JSON.stringify([repositoryId, gram])),
    });
  }
  return { updates, orphanIds };
}

export const DATABASE_NAME = 'gitnote-local';
export const WORKSPACE_SESSION_GENERATION_STORAGE_KEY = 'gitnotes:workspace-session-generation';

function readWorkspaceSessionGeneration(): number | null {
  try {
    if (typeof window === 'undefined') return 0;
    const stored = window.localStorage.getItem(WORKSPACE_SESSION_GENERATION_STORAGE_KEY);
    if (stored === null) return 0;
    const generation = Number(stored);
    return Number.isSafeInteger(generation) && generation >= 0 ? generation : null;
  } catch {
    return null;
  }
}

function writeWorkspaceSessionGeneration(generation: number): void {
  try {
    if (typeof window === 'undefined') throw new Error('Browser storage is unavailable.');
    window.localStorage.setItem(WORKSPACE_SESSION_GENERATION_STORAGE_KEY, String(generation));
  } catch {
    throw new Error('GitNotes could not invalidate the previous browser session safely.');
  }
}

export class GitNotesDatabase extends Dexie {
  private writesLocked = false;
  private readonly sessionGeneration: number | null;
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
  remotePathOperations!: EntityTable<RemotePathOperation, 'id'>;
  mutationLocks!: EntityTable<GitHubMutationLockRecord, 'id'>;
  workspaceLinkIndex!: EntityTable<WorkspaceLinkIndexRecord, 'id'>;
  workspaceLinkDependencies!: EntityTable<WorkspaceLinkDependencyRecord, 'id'>;
  workspaceLinkIndexVersions!: EntityTable<WorkspaceLinkIndexVersionRecord, 'id'>;

  constructor(databaseName: string) {
    super(databaseName);
    this.sessionGeneration = readWorkspaceSessionGeneration();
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
    this.version(13).stores({
      drafts: 'id, repositoryId, path, updatedAt', notes: 'id, repositoryId, title, createdAt, updatedAt, path, syncState',
      workspaces: 'id, updatedAt', fileNodes: 'id, repositoryId, [repositoryId+path], [repositoryId+parentPath], [repositoryId+kind], documentId',
      binaryDocuments: 'id, repositoryId, title, createdAt, updatedAt, path, syncState', searchDocuments: 'id, documentType, sourceUpdatedAt, *grams',
      settings: 'id', noteAttachments: 'id, noteId, createdAt', remoteFiles: 'id, repositoryId, path, documentId',
      remoteManifests: 'id, repositoryId, branch, headSha, capturedAt', mutationLocks: 'id, expiresAt',
    });

    // Remote-only path operations are an overlay on the branch manifest. They
    // preserve immutable source metadata and never require a document record.
    this.version(14).stores({
      drafts: 'id, repositoryId, path, updatedAt', notes: 'id, repositoryId, title, createdAt, updatedAt, path, syncState',
      workspaces: 'id, updatedAt', fileNodes: 'id, repositoryId, [repositoryId+path], [repositoryId+parentPath], [repositoryId+kind], documentId',
      binaryDocuments: 'id, repositoryId, title, createdAt, updatedAt, path, syncState', searchDocuments: 'id, documentType, sourceUpdatedAt, *grams',
      settings: 'id', noteAttachments: 'id, noteId, createdAt', remoteFiles: 'id, repositoryId, path, documentId',
      remoteManifests: 'id, repositoryId, branch, headSha, capturedAt',
      remotePathOperations: 'id, repositoryId, sourcePath, currentPath, updatedAt, [repositoryId+sourcePath], [repositoryId+currentPath]',
      mutationLocks: 'id, expiresAt',
    });

    // Search records are workspace-scoped. Reassociate existing index rows
    // with their owning document and discard orphaned rows during upgrade.
    this.version(15).stores({
      drafts: 'id, repositoryId, path, updatedAt', notes: 'id, repositoryId, title, createdAt, updatedAt, path, syncState',
      workspaces: 'id, updatedAt', fileNodes: 'id, repositoryId, [repositoryId+path], [repositoryId+parentPath], [repositoryId+kind], documentId',
      binaryDocuments: 'id, repositoryId, title, createdAt, updatedAt, path, syncState',
      searchDocuments: 'id, repositoryId, documentType, sourceUpdatedAt, *grams, *workspaceGrams',
      settings: 'id', noteAttachments: 'id, noteId, createdAt', remoteFiles: 'id, repositoryId, path, documentId',
      remoteManifests: 'id, repositoryId, branch, headSha, capturedAt',
      remotePathOperations: 'id, repositoryId, sourcePath, currentPath, updatedAt, [repositoryId+sourcePath], [repositoryId+currentPath]',
      mutationLocks: 'id, expiresAt',
    }).upgrade(async transaction => {
      const [searchRows, notes, binaries] = await Promise.all([
        transaction.table('searchDocuments').toArray(),
        transaction.table('notes').toArray(),
        transaction.table('binaryDocuments').toArray(),
      ]);
      const migration = planWorkspaceSearchIndexMigration(
        searchRows as Array<{ id: string; grams?: string[] }>,
        [...notes, ...binaries] as Array<{ id: string; repositoryId: string }>,
      );
      const searchTable = transaction.table('searchDocuments');
      for (const id of migration.orphanIds) await searchTable.delete(id);
      for (const row of migration.updates) {
        await searchTable.update(row.id, {
          repositoryId: row.repositoryId,
          workspaceGrams: row.workspaceGrams,
        });
      }
    });

    // Persistent Markdown link dependencies are isolated by repository and branch.
    this.version(16).stores({
      drafts: 'id, repositoryId, path, updatedAt', notes: 'id, repositoryId, title, createdAt, updatedAt, path, syncState, [repositoryId+path]',
      workspaces: 'id, updatedAt', fileNodes: 'id, repositoryId, [repositoryId+path], [repositoryId+parentPath], [repositoryId+kind], documentId',
      binaryDocuments: 'id, repositoryId, title, createdAt, updatedAt, path, syncState',
      searchDocuments: 'id, repositoryId, documentType, sourceUpdatedAt, *grams, *workspaceGrams',
      settings: 'id', noteAttachments: 'id, noteId, createdAt', remoteFiles: 'id, repositoryId, path, documentId',
      remoteManifests: 'id, repositoryId, branch, headSha, capturedAt',
      remotePathOperations: 'id, repositoryId, sourcePath, currentPath, updatedAt, [repositoryId+sourcePath], [repositoryId+currentPath]',
      mutationLocks: 'id, expiresAt',
      workspaceLinkIndex: 'id, repositoryId, branch, path, [repositoryId+branch], [repositoryId+branch+path]',
      workspaceLinkDependencies: 'id, repositoryId, branch, targetPath, sourcePath, sourceVersion, [repositoryId+branch], [repositoryId+branch+targetPath], [repositoryId+branch+sourcePath]',
      workspaceLinkIndexVersions: 'id, repositoryId, branch, manifestVersion, status, updatedAt, [repositoryId+branch]',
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
    if (this.writesLocked) return;
    this.writesLocked = true;
    const currentGeneration = readWorkspaceSessionGeneration();
    if (currentGeneration === null) {
      throw new Error('GitNotes cannot verify the browser session generation.');
    }
    // A different tab may already have advanced the shared generation.
    if (this.sessionGeneration !== currentGeneration) return;
    writeWorkspaceSessionGeneration(currentGeneration + 1);
  }

  unlockWrites(): void {
    // Unlocking the local flag must not revive a session invalidated in another tab.
    this.writesLocked = false;
  }

  getSessionGeneration(): number | null {
    return this.sessionGeneration;
  }

  isSessionCurrent(generation: number | null = this.sessionGeneration): boolean {
    const currentGeneration = readWorkspaceSessionGeneration();
    return generation !== null && currentGeneration !== null && generation === currentGeneration;
  }

  assertSessionOpen(): void {
    if (this.writesLocked || !this.isSessionCurrent()) {
      throw new Error('GitNotes session is closing. This operation was rejected.');
    }
  }

  /**
   * Sign out of GitHub without deleting the persistent local workspace.
   * Every GitHub-scoped cache/working record is removed; local documents,
   * attachments, search/link indexes and device settings remain on device.
   */
  async clearGitHubWorkspaceData(localRepositoryId = 'local-workspace'): Promise<void> {
    const tables = [
      this.drafts, this.notes, this.workspaces, this.fileNodes, this.binaryDocuments,
      this.searchDocuments, this.noteAttachments, this.remoteFiles, this.remoteManifests,
      this.remotePathOperations, this.mutationLocks, this.workspaceLinkIndex,
      this.workspaceLinkDependencies, this.workspaceLinkIndexVersions,
    ];
    await this.transaction('rw', tables, async transaction => {
      this.cleanupTransactions.add(transaction);
      try {
        const githubNotes = await this.notes.where('repositoryId').notEqual(localRepositoryId).toArray();
        const githubNoteIds = new Set(githubNotes.map(note => note.id));
        if (githubNoteIds.size) {
          await this.noteAttachments.where('noteId').anyOf([...githubNoteIds]).delete();
        }
        const repositoryScoped = [
          this.drafts, this.notes, this.fileNodes, this.binaryDocuments, this.searchDocuments,
          this.workspaceLinkIndex, this.workspaceLinkDependencies, this.workspaceLinkIndexVersions,
        ];
        await Promise.all(repositoryScoped.map(table =>
          table.where('repositoryId').notEqual(localRepositoryId).delete()));
        await Promise.all([
          this.remoteFiles.clear(),
          this.remoteManifests.clear(),
          this.remotePathOperations.clear(),
          this.mutationLocks.clear(),
        ]);
        const storedWorkspace = await this.workspaces.get('default');
        if (storedWorkspace) {
          await this.workspaces.put({
            ...storedWorkspace,
            snapshot: projectLocalWorkspaceSnapshot(storedWorkspace.snapshot, localRepositoryId),
            updatedAt: Date.now(),
          });
        }
      } finally {
        this.cleanupTransactions.delete(transaction);
      }
    });
  }

  async clearWorkspaceData(): Promise<void> {
    const workspaceTables = this.tables.filter(table => table.name !== 'settings');
    await this.transaction('rw', [...workspaceTables, this.settings], async transaction => {
      this.cleanupTransactions.add(transaction);
      try {
        await Promise.all(workspaceTables.map(table => table.clear()));
        const storedPreferences = await this.settings.get('default');
        await this.settings.clear();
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
    if (this.cleanupTransactions.has(transaction)) return;
    this.assertSessionOpen();
  }
}

/** Single shared workspace database; account changes are serialized by the logout lifecycle. */
export const database = new GitNotesDatabase(DATABASE_NAME);

export const draftStore = {
  async save(draft: LocalDraft): Promise<void> { await database.drafts.put(draft); },
  async get(id: string): Promise<LocalDraft | undefined> { return database.drafts.get(id); },
  async listForRepository(repositoryId: string): Promise<LocalDraft[]> {
    return database.drafts.where('repositoryId').equals(repositoryId).toArray();
  },
  async remove(id: string): Promise<void> { await database.drafts.delete(id); },
};

/**
 * Persists the shared workspace state (repositories and tabs) locally.
 * Active repository/tab are per-browser-tab state kept in sessionStorage.
 * Saving merges with the stored snapshot inside one transaction instead of
 * last-write-wins, so concurrent browser tabs cannot erase each other.
 */
const ACTIVE_TAB_KEY = 'gitnotes.workspace.active-tab';
const ACTIVE_REPOSITORY_KEY = 'gitnotes.workspace.active-repository';
export const workspaceStore = {
  async get(): Promise<WorkspaceSnapshot | undefined> {
    const stored = (await database.workspaces.get('default'))?.snapshot;
    if (!stored) return undefined;
    let activeTabId = stored.activeTabId;
    let activeRepositoryId = stored.activeRepositoryId;
    try {
      activeTabId = sessionStorage.getItem(ACTIVE_TAB_KEY) ?? activeTabId;
      activeRepositoryId = sessionStorage.getItem(ACTIVE_REPOSITORY_KEY) ?? activeRepositoryId;
    } catch { /* sessionStorage unavailable: fall back to stored active state */ }
    return mergeWorkspaceSnapshots(stored, { ...stored, activeTabId, activeRepositoryId });
  },
  async save(snapshot: WorkspaceSnapshot): Promise<WorkspaceSnapshot> {
    try {
      if (snapshot.activeTabId) sessionStorage.setItem(ACTIVE_TAB_KEY, snapshot.activeTabId);
      else sessionStorage.removeItem(ACTIVE_TAB_KEY);
      if (snapshot.activeRepositoryId) {
        sessionStorage.setItem(ACTIVE_REPOSITORY_KEY, snapshot.activeRepositoryId);
      } else {
        // Explicit no-repository state must erase a stale local selection
        // from before GitHub sign-in in this browser tab.
        sessionStorage.removeItem(ACTIVE_REPOSITORY_KEY);
      }
    } catch { /* per-tab active state is best-effort */ }
    return database.transaction('rw', database.workspaces, async () => {
      const stored = (await database.workspaces.get('default'))?.snapshot;
      const merged = mergeWorkspaceSnapshots(stored, snapshot);
      await database.workspaces.put({ id: 'default', snapshot: merged, updatedAt: Date.now() });
      return merged;
    });
  },
};

export const settingsStore = {
  async get(): Promise<AppPreferences> {
    const stored = await database.settings.get('default');
    return normalizePreferences(stored?.value);
  },
  async save(value: AppPreferences): Promise<void> { await database.settings.put({ id: 'default', value, updatedAt: Date.now() }); },
};

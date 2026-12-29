import {
  documentVersionOf,
  sameDocumentVersion,
  StaleDocumentWriteError,
  type BinaryDocumentRecord,
  type BinaryDocumentSource,
  type DocumentMeta,
  type DocumentVersion,
  type DocumentWriteResult,
  type MutableDocumentSource,
} from '../../core/domain/document-source';
import { noteTitleFromPath } from '../../core/domain/workspace-rename';
import { workspacePathName } from '../../core/domain/workspace-file-system';
import { database, type GitNotesDatabase } from './database';
import { indexWorkspaceMarkdownNote, removeWorkspaceMarkdownIndexNote } from './workspace-link-index-store';

/** IndexedDB implementation. It never performs network or Git operations. */
export class LocalIndexedDbDocumentSource implements MutableDocumentSource {
  constructor(private readonly database: GitNotesDatabase) {}

  async list(): Promise<DocumentMeta[]> {
    const notes = await this.database.notes.orderBy('updatedAt').reverse().toArray();
    return notes.map(({ content: _content, ...meta }) => ({ ...meta, title: noteTitleFromPath(meta.path, meta.title || 'Без назви') }));
  }

  async read(id: string): Promise<{ content: string; baseSha?: string }> {
    const note = await this.database.notes.get(id);
    if (!note) throw new Error(`Document not found: ${id}`);
    return { content: note.content, baseSha: note.baseSha };
  }

  async write(id: string, content: string, expected: DocumentVersion): Promise<DocumentWriteResult> {
    return this.writeNote(id, { content }, expected);
  }

  async writeNote(
    id: string,
    updates: { content?: string; title?: string; cleanBaseline?: boolean },
    expected: DocumentVersion,
  ): Promise<DocumentWriteResult> {
    const db = this.database;
    const tables = db === database
      ? [db.notes, db.workspaceLinkIndex, db.workspaceLinkDependencies, db.workspaceLinkIndexVersions, db.remoteManifests]
      : [db.notes];
    return db.transaction('rw', tables, async () => {
      const note = await db.notes.get(id);
      if (!note || !sameDocumentVersion(documentVersionOf(note), expected)) {
        throw new StaleDocumentWriteError(id, expected, note ?? null);
      }
      if (updates.content !== undefined) note.content = updates.content;
      // One name: a path-backed note's title is its file name. A separate
      // title write can never diverge from the path again.
      note.title = noteTitleFromPath(note.path, updates.title ?? note.title);
      // baseSha belongs to the stored record: a stale window must never roll
      // back the baseline another window committed.
      note.syncState = note.syncState === 'conflict'
        ? 'conflict'
        : updates.cleanBaseline
          ? (note.baseSha ? 'clean' : 'local')
          : note.baseSha ? 'dirty' : 'local';
      note.updatedAt = Math.max(Date.now(), note.updatedAt + 1);
      await db.notes.put(note);
      if (db === database) await indexWorkspaceMarkdownNote(note);
      return { version: documentVersionOf(note) };
    });
  }

  async remove(id: string): Promise<void> {
    const note = await this.database.notes.get(id);
    if (this.database === database) {
      await database.transaction(
        'rw', [database.notes, database.noteAttachments, database.workspaceLinkIndex,
          database.workspaceLinkDependencies, database.workspaceLinkIndexVersions,
          database.remoteManifests],
        async () => {
          await database.notes.delete(id);
          const attachmentIds = await database.noteAttachments.where('noteId').equals(id).primaryKeys();
          await database.noteAttachments.bulkDelete(attachmentIds);
          if (note?.path) await removeWorkspaceMarkdownIndexNote(note.repositoryId, note.path);
        },
      );
    } else {
      await this.database.transaction('rw', this.database.notes, this.database.noteAttachments, async () => {
        await this.database.notes.delete(id);
        const attachmentIds = await this.database.noteAttachments.where('noteId').equals(id).primaryKeys();
        await this.database.noteAttachments.bulkDelete(attachmentIds);
      });
    }
  }

  async create(meta: DocumentMeta, content: string): Promise<void> {
    const note = { ...meta, title: noteTitleFromPath(meta.path, meta.title || 'Без назви'), content };
    if (this.database === database) {
      await database.transaction(
        'rw', database.notes, database.workspaceLinkIndex,
        database.workspaceLinkDependencies, database.workspaceLinkIndexVersions,
        database.remoteManifests,
        async () => {
          await database.notes.add(note);
          await indexWorkspaceMarkdownNote(note);
        },
      );
    } else {
      await this.database.notes.add(note);
    }
  }

}

/** The single active workspace uses one shared local document database. */
export const documentSource: MutableDocumentSource = new LocalIndexedDbDocumentSource(database);

/** IndexedDB storage for binary documents; content stays as a Blob, never decoded as text. */
export class LocalIndexedDbBinaryDocumentSource implements BinaryDocumentSource {
  constructor(private readonly database: GitNotesDatabase) {}

  async list(): Promise<Omit<BinaryDocumentRecord, 'content'>[]> {
    const documents = await this.database.binaryDocuments.orderBy('updatedAt').reverse().toArray();
    return documents.map(({ content: _content, ...meta }) => ({ ...meta, title: meta.path ? workspacePathName(meta.path) : meta.title }));
  }

  async read(id: string): Promise<BinaryDocumentRecord> {
    const document = await this.database.binaryDocuments.get(id);
    if (!document) throw new Error(`Binary document not found: ${id}`);
    return document.path ? { ...document, title: workspacePathName(document.path) } : document;
  }

  async write(id: string, content: Blob, expected: DocumentVersion): Promise<DocumentWriteResult> {
    const db = this.database;
    return db.transaction('rw', db.binaryDocuments, async () => {
      const document = await db.binaryDocuments.get(id);
      if (!document || !sameDocumentVersion(documentVersionOf(document), expected)) {
        throw new StaleDocumentWriteError(id, expected, document ?? null);
      }
      document.content = content;
      document.size = content.size;
      document.mediaType = content.type || document.mediaType;
      document.syncState = document.syncState === 'conflict' ? 'conflict' : document.baseSha ? 'dirty' : 'local';
      document.updatedAt = Math.max(Date.now(), document.updatedAt + 1);
      await db.binaryDocuments.put(document);
      return { version: documentVersionOf(document) };
    });
  }

  async remove(id: string): Promise<void> {
    await this.database.binaryDocuments.delete(id);
  }

  async create(document: BinaryDocumentRecord): Promise<void> {
    await this.database.binaryDocuments.add(document.path ? { ...document, title: workspacePathName(document.path) } : document);
  }
}

export const binaryDocumentSource: BinaryDocumentSource = new LocalIndexedDbBinaryDocumentSource(database);

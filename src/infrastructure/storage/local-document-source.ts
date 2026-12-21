import type { BinaryDocumentRecord, BinaryDocumentSource, DocumentMeta, MutableDocumentSource } from '../../core/domain/document-source';
import { database, type GitNotesDatabase } from './database';
import { indexWorkspaceMarkdownNote, removeWorkspaceMarkdownIndexNote } from './workspace-link-index-store';

/** IndexedDB implementation. It never performs network or Git operations. */
export class LocalIndexedDbDocumentSource implements MutableDocumentSource {
  constructor(private readonly database: GitNotesDatabase) {}

  async list(): Promise<DocumentMeta[]> {
    const notes = await this.database.notes.orderBy('updatedAt').reverse().toArray();
    return notes.map(({ content: _content, ...meta }) => meta);
  }

  async read(id: string): Promise<{ content: string; baseSha?: string }> {
    const note = await this.database.notes.get(id);
    if (!note) throw new Error(`Document not found: ${id}`);
    return { content: note.content, baseSha: note.baseSha };
  }

  async write(id: string, content: string, baseSha?: string): Promise<{ sha?: string }> {
    const note = await this.database.notes.get(id);
    if (!note) throw new Error(`Document not found: ${id}`);
    note.content = content;
    if (baseSha !== undefined) note.baseSha = baseSha;
    // This adapter represents local storage, not a remote Git working tree.
    note.syncState = note.syncState === 'conflict' ? 'conflict' : note.baseSha ? 'dirty' : 'local';
    note.updatedAt = Math.max(Date.now(), note.updatedAt + 1);
    if (this.database === database) {
      await database.transaction(
        'rw', database.notes, database.workspaceLinkIndex,
        database.workspaceLinkDependencies, database.workspaceLinkIndexVersions,
        database.remoteManifests,
        async () => {
          await database.notes.put(note);
          await indexWorkspaceMarkdownNote(note);
        },
      );
    } else {
      await this.database.notes.put(note);
    }
    return {};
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
    const note = { ...meta, content };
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

  async rename(id: string, title: string): Promise<void> {
    const note = await this.database.notes.get(id);
    if (!note) throw new Error(`Document not found: ${id}`);
    note.title = title;
    note.updatedAt = Math.max(Date.now(), note.updatedAt + 1);
    await this.database.notes.put(note);
  }
}

/** The single active workspace uses one shared local document database. */
export const documentSource: MutableDocumentSource = new LocalIndexedDbDocumentSource(database);

/** IndexedDB storage for binary documents; content stays as a Blob, never decoded as text. */
export class LocalIndexedDbBinaryDocumentSource implements BinaryDocumentSource {
  constructor(private readonly database: GitNotesDatabase) {}

  async list(): Promise<Omit<BinaryDocumentRecord, 'content'>[]> {
    const documents = await this.database.binaryDocuments.orderBy('updatedAt').reverse().toArray();
    return documents.map(({ content: _content, ...meta }) => meta);
  }

  async read(id: string): Promise<BinaryDocumentRecord> {
    const document = await this.database.binaryDocuments.get(id);
    if (!document) throw new Error(`Binary document not found: ${id}`);
    return document;
  }

  async write(id: string, content: Blob, baseSha?: string): Promise<{ sha?: string }> {
    const document = await this.database.binaryDocuments.get(id);
    if (!document) throw new Error(`Binary document not found: ${id}`);
    document.content = content;
    document.size = content.size;
    document.mediaType = content.type || document.mediaType;
    if (baseSha !== undefined) document.baseSha = baseSha;
    document.syncState = document.syncState === 'conflict' ? 'conflict' : document.baseSha ? 'dirty' : 'local';
    document.updatedAt = Math.max(Date.now(), document.updatedAt + 1);
    await this.database.binaryDocuments.put(document);
    return {};
  }

  async remove(id: string): Promise<void> {
    await this.database.binaryDocuments.delete(id);
  }

  async create(document: BinaryDocumentRecord): Promise<void> {
    await this.database.binaryDocuments.add(document);
  }
}

export const binaryDocumentSource: BinaryDocumentSource = new LocalIndexedDbBinaryDocumentSource(database);

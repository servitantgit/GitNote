export type DocumentSyncState = 'local' | 'clean' | 'dirty' | 'conflict';

export interface DocumentMeta {
  id: string;
  repositoryId: string;
  title: string;
  /** Repository-relative document path. Local-only documents do not have one. */
  path?: string;
  /** Blob SHA and Git file mode of the remote version this document was based on. */
  baseSha?: string;
  baseMode?: '100644' | '100755';
  syncState: DocumentSyncState;
  createdAt: number;
  updatedAt: number;
}

export interface DocumentRecord extends DocumentMeta {
  content: string;
}

export interface DocumentRead {
  content: string;
  baseSha?: string;
}

/**
 * Optimistic-concurrency token for one stored document. `updatedAt` alone is
 * not enough: a GitHub commit in another window changes baseSha/syncState
 * without bumping it, and a rename/move changes path.
 */
export interface DocumentVersion {
  updatedAt: number;
  baseSha?: string;
  syncState: DocumentSyncState;
  path?: string;
}

export function documentVersionOf(meta: DocumentMeta): DocumentVersion {
  return {
    updatedAt: meta.updatedAt,
    baseSha: meta.baseSha,
    syncState: meta.syncState,
    path: meta.path,
  };
}

export function sameDocumentVersion(a: DocumentVersion, b: DocumentVersion): boolean {
  return a.updatedAt === b.updatedAt
    && a.baseSha === b.baseSha
    && a.syncState === b.syncState
    && a.path === b.path;
}

/**
 * A write was based on a stale snapshot: another window changed (or deleted)
 * the stored document first. Nothing was written; `current` is the stored
 * record to recover from, or null when the document no longer exists.
 */
export class StaleDocumentWriteError extends Error {
  readonly documentId: string;
  readonly expected: DocumentVersion;
  readonly current: DocumentRecord | BinaryDocumentRecord | null;

  constructor(
    documentId: string,
    expected: DocumentVersion,
    current: DocumentRecord | BinaryDocumentRecord | null,
  ) {
    super(current
      ? 'Документ змінено в іншому вікні. Вашу версію ще не збережено.'
      : 'Документ видалено в іншому вікні. Вашу версію ще не збережено.');
    this.name = 'StaleDocumentWriteError';
    this.documentId = documentId;
    this.expected = expected;
    this.current = current;
  }
}

export interface DocumentWriteResult {
  /** Stored version after the write; the next edit must expect exactly this. */
  version: DocumentVersion;
}

/** The editor and workspace depend on this contract, not on IndexedDB or GitHub. */
export interface DocumentSource {
  list(): Promise<DocumentMeta[]>;
  read(id: string): Promise<DocumentRead>;
  write(id: string, content: string, expected: DocumentVersion): Promise<DocumentWriteResult>;
  remove(id: string): Promise<void>;
}

/** Local application lifecycle operations not needed by a read/write-only source. */
export interface MutableDocumentSource extends DocumentSource {
  create(meta: DocumentMeta, content: string): Promise<void>;
  /** Content and title in one compare-and-swap write. */
  writeNote(
    id: string,
    updates: {
      content?: string;
      title?: string;
      /**
       * The caller verified the content equals the committed baseline
       * (captured clean content or matching Git blob SHA), so the stored
       * record returns to clean instead of dirty. Conflict is never cleared.
       */
      cleanBaseline?: boolean;
    },
    expected: DocumentVersion,
  ): Promise<DocumentWriteResult>;
}

/** Attachment paths are relative to the directory containing their parent document. */
export interface DocumentAttachmentMeta {
  id: string;
  noteId: string;
  /** Path relative to the parent note's directory. */
  path: string;
  mediaType: string;
  size: number;
  createdAt: number;
  updatedAt: number;
}

export interface DocumentAttachmentRecord extends DocumentAttachmentMeta {
  name: string;
  content: Blob;
}

/** Binary documents are stored separately from editable text notes. */
export interface BinaryDocumentRecord extends DocumentMeta {
  content: Blob;
  mediaType: string;
  size: number;
}

/** Storage contract for binary workspace documents. */
export interface BinaryDocumentSource {
  list(): Promise<Omit<BinaryDocumentRecord, 'content'>[]>;
  read(id: string): Promise<BinaryDocumentRecord>;
  write(id: string, content: Blob, expected: DocumentVersion): Promise<DocumentWriteResult>;
  remove(id: string): Promise<void>;
  create(document: BinaryDocumentRecord): Promise<void>;
}


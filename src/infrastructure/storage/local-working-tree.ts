import type { DocumentRecord } from '../../core/domain/document-source';
import { buildWorkingTree, type WorkingTreeChange, type WorkingTreeDocument } from '../../core/domain/working-tree';
import { remotePathOperationsToWorkingTreeChanges } from '../../core/domain/remote-path-operations';
import { database } from './database';

/**
 * Reads one repository's immutable Git baseline and compares it with its current
 * local documents. Notes may be supplied by the UI so unsaved editor changes
 * are reflected immediately; binary records are read from IndexedDB in full,
 * not only from currently open tabs.
 */
export async function readWorkingTree(
  repositoryId: string,
  currentNotes?: DocumentRecord[],
): Promise<WorkingTreeChange[]> {
  const [baseline, storedNotes, binaries, pathOperations] = await Promise.all([
    database.remoteFiles.where('repositoryId').equals(repositoryId).toArray(),
    currentNotes
      ? Promise.resolve(currentNotes.filter(note => note.repositoryId === repositoryId))
      : database.notes.where('repositoryId').equals(repositoryId).toArray(),
    database.binaryDocuments.where('repositoryId').equals(repositoryId).toArray(),
    database.remotePathOperations.where('repositoryId').equals(repositoryId).toArray(),
  ]);

  const documents: WorkingTreeDocument[] = [
    ...storedNotes.flatMap(note => note.path ? [{
      id: note.id,
      path: note.path,
      kind: 'note' as const,
      syncState: note.syncState,
      baseSha: note.baseSha,
    }] : []),
    ...binaries.flatMap(document => document.path ? [{
      id: document.id,
      path: document.path,
      kind: 'binary' as const,
      syncState: document.syncState,
      baseSha: document.baseSha,
    }] : []),
  ];

  return [...buildWorkingTree(baseline, documents), ...remotePathOperationsToWorkingTreeChanges(pathOperations)]
    .sort((a, b) => a.path.localeCompare(b.path) || a.kind.localeCompare(b.kind));
}

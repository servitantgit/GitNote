export interface RemoteFileBaseline {
  id: string;
  repositoryId: string;
  path: string;
  sha: string;
  mode: '100644' | '100755';
  documentId: string;
  kind: 'note' | 'binary';
}

export type WorkingTreeChangeKind = 'added' | 'modified' | 'deleted' | 'renamed';

export interface WorkingTreeDocument {
  id: string;
  path: string;
  kind: 'note' | 'binary';
  syncState: 'local' | 'clean' | 'dirty' | 'conflict';
  baseSha?: string;
}

export interface WorkingTreeChange {
  id: string;
  kind: WorkingTreeChangeKind;
  documentId?: string;
  documentKind: 'note' | 'binary';
  path: string;
  previousPath?: string;
  baseSha?: string;
  baseMode?: '100644' | '100755';
  remoteOnly?: boolean;
  modifiedAfterRename?: boolean;
}

/**
 * Compares the local repository snapshot with the immutable imported Git tree.
 * It never performs storage or network operations; callers supply one repository only.
 */
export function buildWorkingTree(
  baseline: RemoteFileBaseline[],
  documents: WorkingTreeDocument[],
): WorkingTreeChange[] {
  const documentsById = new Map(documents.map(document => [document.id, document]));
  // A document can temporarily have more than one baseline row after a remote
  // path move (older versions could leave the previous path behind). Compare it
  // against the row matching its current path, and never emit two changes for
  // the same document.
  const baselineByDocument = new Map<string, RemoteFileBaseline>();
  for (const file of baseline) {
    const current = documentsById.get(file.documentId);
    const existing = baselineByDocument.get(file.documentId);
    if (!existing || (current && file.path === current.path && existing.path !== current.path)) {
      baselineByDocument.set(file.documentId, file);
    }
  }
  const normalizedBaseline = [...baselineByDocument.values()];
  const changes: WorkingTreeChange[] = [];

  for (const original of normalizedBaseline) {
    const current = documentsById.get(original.documentId);
    if (!current) {
      changes.push({
        id: `deleted:${original.documentId}`,
        kind: 'deleted',
        documentKind: original.kind,
        path: original.path,
        baseSha: original.sha,
        documentId: original.documentId,
      });
      continue;
    }
    const modified = current.syncState === 'dirty' || current.syncState === 'conflict'
      || (current.baseSha !== undefined && current.baseSha !== original.sha);
    if (current.path !== original.path) {
      changes.push({
        id: `renamed:${original.documentId}`,
        kind: 'renamed',
        documentKind: current.kind,
        path: current.path,
        previousPath: original.path,
        baseSha: original.sha,
        documentId: current.id,
        modifiedAfterRename: modified,
      });
    } else if (modified) {
      changes.push({
        id: `modified:${original.documentId}`,
        kind: 'modified',
        documentKind: current.kind,
        path: current.path,
        baseSha: original.sha,
        documentId: current.id,
      });
    }
  }

  for (const document of documents) {
    if (baselineByDocument.has(document.id)) continue;
    changes.push({
      id: `added:${document.id}`,
      kind: 'added',
      documentKind: document.kind,
      path: document.path,
      documentId: document.id,
    });
  }

  return changes.sort((a, b) => a.path.localeCompare(b.path) || a.kind.localeCompare(b.kind));
}

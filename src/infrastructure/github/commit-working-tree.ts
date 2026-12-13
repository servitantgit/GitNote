import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import { buildWorkingTree, type RemoteFileBaseline, type WorkingTreeChange } from '../../core/domain/working-tree';
import type { GitHubClient, GitHubCommitResult, GitHubTreeChange } from './github-client';
import { blobToBase64, utf8ToBase64 } from './github-client';
import { database } from '../storage/database';
type CommitDocument = (DocumentRecord & { kind: 'note' }) | (BinaryDocumentRecord & { kind: 'binary' });
export interface PlannedCommitDocument { id: string; kind: 'note' | 'binary'; path: string; mode: '100644' | '100755'; updatedAt: number; contentSnapshot?: string; }
export interface WorkingTreeCommitPlan { changes: GitHubTreeChange[]; documents: PlannedCommitDocument[]; }
export async function buildWorkingTreeCommitPlan(changes: WorkingTreeChange[], baseline: RemoteFileBaseline[], documents: CommitDocument[]): Promise<WorkingTreeCommitPlan> {
  const baselineById = new Map(baseline.map(file => [file.documentId, file]));
  const documentsById = new Map(documents.map(document => [document.id, document]));
  const operations: GitHubTreeChange[] = [];
  const committedDocuments: PlannedCommitDocument[] = [];
  const destinationPaths = new Set(changes.filter(change => change.kind !== 'deleted').map(change => change.path));
  for (const change of changes) {
    const original = change.documentId ? baselineById.get(change.documentId) : undefined;
    if (change.kind === 'deleted') {
      if (!change.baseSha) throw new Error(`Missing remote base SHA for deleted file "${change.path}".`);
      if (!destinationPaths.has(change.path)) operations.push({ path: change.path, action: 'delete' });
      continue;
    }
    const document = change.documentId ? documentsById.get(change.documentId) : undefined;
    if (!document || !document.path) throw new Error(`Local document is missing for "${change.path}".`);
    if (document.syncState === 'conflict') throw new Error(`Resolve the conflict for "${change.path}" before committing.`);
    const mode = original?.mode ?? document.baseMode ?? '100644';
    if (mode !== '100644' && mode !== '100755') throw new Error(`Unsupported Git file mode for "${change.path}".`);
    if (change.kind === 'renamed' && !change.modifiedAfterRename) {
      if (!original?.sha) throw new Error(`Missing original Git blob for moved file "${change.previousPath ?? change.path}".`);
      operations.push({ path: change.path, action: 'reuse', blobSha: original.sha, mode });
    } else {
      const contentBase64 = document.kind === 'note' ? utf8ToBase64(document.content) : await blobToBase64(document.content);
      operations.push({ path: change.path, action: 'write', contentBase64, mode });
    }
    if (change.kind === 'renamed') {
      if (!change.previousPath) throw new Error(`Missing previous path for moved file "${change.path}".`);
      if (!destinationPaths.has(change.previousPath)) operations.push({ path: change.previousPath, action: 'delete' });
    }
    committedDocuments.push({ id: document.id, kind: document.kind, path: change.path, mode, updatedAt: document.updatedAt,
      ...(document.kind === 'note' ? { contentSnapshot: document.content } : {}) });
  }
  return { changes: operations, documents: committedDocuments };
}
export async function buildDocumentCommitPlan(
  documentId: string,
  baseline: RemoteFileBaseline[],
  documents: CommitDocument[],
): Promise<WorkingTreeCommitPlan> {
  const changes = buildWorkingTree(baseline, documents.map(document => ({
    id: document.id, path: document.path ?? '', kind: document.kind,
    syncState: document.syncState, baseSha: document.baseSha,
  })).filter(document => document.path)).filter(change => change.documentId === documentId);
  if (!changes.length) return { changes: [], documents: [] };
  return buildWorkingTreeCommitPlan(changes, baseline, documents);
}

export async function commitWorkspaceDocument(
  client: GitHubClient,
  repositoryId: string,
  branch: string,
  expectedHead: string,
  documentId: string,
  message: string,
): Promise<{ commit: GitHubCommitResult; document: PlannedCommitDocument & { baseSha: string } } | null> {
  if (!expectedHead) throw new Error('The imported Git branch head is unknown. Refresh the repository before saving.');
  const [baseline, notes, binaries] = await Promise.all([
    database.remoteFiles.where('repositoryId').equals(repositoryId).toArray(),
    database.notes.where('repositoryId').equals(repositoryId).toArray(),
    database.binaryDocuments.where('repositoryId').equals(repositoryId).toArray(),
  ]);
  const documents: CommitDocument[] = [
    ...notes.map(note => ({ ...note, kind: 'note' as const })),
    ...binaries.map(document => ({ ...document, kind: 'binary' as const })),
  ];
  const target = documents.find(document => document.id === documentId);
  if (!target || !target.path) throw new Error('The document is no longer present in the local workspace.');
  if (target.syncState === 'conflict') throw new Error(`Resolve the conflict for "${target.path}" before saving.`);
  const plan = await buildDocumentCommitPlan(documentId, baseline, documents);
  if (!plan.changes.length || !plan.documents.length) return null;

  const commit = await client.commitChanges(branch, message, plan.changes, expectedHead);
  const shaByPath = new Map(commit.files.map(file => [file.path, file.sha]));
  const snapshot = plan.documents[0];
  const baseSha = shaByPath.get(snapshot.path);
  if (!baseSha) throw new Error(`GitHub did not return the saved blob SHA for "${snapshot.path}".`);
  const updatedBaseline: RemoteFileBaseline = {
    id: `${repositoryId}:${snapshot.path}`, repositoryId, path: snapshot.path,
    sha: baseSha, mode: snapshot.mode, documentId: snapshot.id, kind: snapshot.kind,
  };
  const deletedPaths = new Set(plan.changes.filter(change => change.action === 'delete').map(change => change.path));
  await database.transaction('rw', database.remoteFiles, database.notes, database.binaryDocuments, async () => {
    const currentBaseline = await database.remoteFiles.where('repositoryId').equals(repositoryId).toArray();
    const removeIds = currentBaseline
      .filter(file => deletedPaths.has(file.path) || (file.documentId === documentId && file.path !== snapshot.path))
      .map(file => file.id);
    if (removeIds.length) await database.remoteFiles.bulkDelete(removeIds);
    await database.remoteFiles.put(updatedBaseline);
    if (snapshot.kind === 'note') {
      const record = await database.notes.get(documentId);
      if (record) {
        record.baseSha = baseSha;
        record.baseMode = snapshot.mode;
        record.syncState = record.updatedAt === snapshot.updatedAt && record.path === snapshot.path ? 'clean' : 'dirty';
        await database.notes.put(record);
      }
    } else {
      const record = await database.binaryDocuments.get(documentId);
      if (record) {
        record.baseSha = baseSha;
        record.baseMode = snapshot.mode;
        record.syncState = record.updatedAt === snapshot.updatedAt && record.path === snapshot.path ? 'clean' : 'dirty';
        await database.binaryDocuments.put(record);
      }
    }
  });
  return { commit, document: { ...snapshot, baseSha } };
}

export async function commitWorkingTree(client: GitHubClient, repositoryId: string, branch: string, expectedHead: string, message: string): Promise<{ commit: GitHubCommitResult; changeCount: number; documents: Array<PlannedCommitDocument & { baseSha: string }> }> {
  if (!expectedHead) throw new Error('The imported Git branch head is unknown. Refresh the repository before committing.');
  const [baseline, notes, binaries] = await Promise.all([
    database.remoteFiles.where('repositoryId').equals(repositoryId).toArray(),
    database.notes.where('repositoryId').equals(repositoryId).toArray(),
    database.binaryDocuments.where('repositoryId').equals(repositoryId).toArray(),
  ]);
  const documents: CommitDocument[] = [...notes.map(note => ({ ...note, kind: 'note' as const })), ...binaries.map(document => ({ ...document, kind: 'binary' as const }))];
  const conflict = documents.find(document => document.syncState === 'conflict');
  if (conflict) throw new Error(`Resolve the conflict for "${conflict.path ?? conflict.title}" before committing.`);
  const changes = buildWorkingTree(baseline, documents.map(document => ({
    id: document.id, path: document.path ?? '', kind: document.kind, syncState: document.syncState, baseSha: document.baseSha,
  })).filter(document => document.path));
  if (!changes.length) throw new Error('There are no local changes to commit.');
  const plan = await buildWorkingTreeCommitPlan(changes, baseline, documents);
  const commit = await client.commitChanges(branch, message, plan.changes, expectedHead);
  const shaByPath = new Map(commit.files.map(file => [file.path, file.sha]));
  const deletedPaths = new Set(plan.changes.filter(change => change.action === 'delete').map(change => change.path));
  const baselineUpdates: RemoteFileBaseline[] = plan.documents.map(document => {
    const sha = shaByPath.get(document.path);
    if (!sha) throw new Error(`GitHub did not return the committed blob SHA for "${document.path}".`);
    return { id: `${repositoryId}:${document.path}`, repositoryId, path: document.path, sha, mode: document.mode, documentId: document.id, kind: document.kind };
  });
  await database.transaction('rw', database.remoteFiles, database.notes, database.binaryDocuments, async () => {
    const currentBaseline = await database.remoteFiles.where('repositoryId').equals(repositoryId).toArray();
    const removeIds = currentBaseline.filter(file => deletedPaths.has(file.path)).map(file => file.id);
    if (removeIds.length) await database.remoteFiles.bulkDelete(removeIds);
    for (const update of baselineUpdates) {
      const existing = currentBaseline.find(file => file.documentId === update.documentId);
      if (existing && existing.id !== update.id) await database.remoteFiles.delete(existing.id);
    }
    await database.remoteFiles.bulkPut(baselineUpdates);
    for (const snapshot of plan.documents) {
      const baselineUpdate = baselineUpdates.find(file => file.documentId === snapshot.id);
      if (!baselineUpdate) continue;
      if (snapshot.kind === 'note') {
        const record = await database.notes.get(snapshot.id);
        if (!record) continue;
        record.baseSha = baselineUpdate.sha; record.baseMode = baselineUpdate.mode;
        record.syncState = record.updatedAt === snapshot.updatedAt && record.path === snapshot.path ? 'clean' : 'dirty';
        await database.notes.put(record);
      } else {
        const record = await database.binaryDocuments.get(snapshot.id);
        if (!record) continue;
        record.baseSha = baselineUpdate.sha; record.baseMode = baselineUpdate.mode;
        record.syncState = record.updatedAt === snapshot.updatedAt && record.path === snapshot.path ? 'clean' : 'dirty';
        await database.binaryDocuments.put(record);
      }
    }
  });
  return { commit, changeCount: changes.length, documents: plan.documents.map(document => {
    const baseSha = shaByPath.get(document.path);
    if (!baseSha) throw new Error(`Missing committed SHA for "${document.path}".`);
    return { ...document, baseSha };
  }) };
}

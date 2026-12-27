import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import { buildWorkingTree, type RemoteFileBaseline, type WorkingTreeChange } from '../../core/domain/working-tree';
import { remotePathOperationsToWorkingTreeChanges } from '../../core/domain/remote-path-operations';
import { createRemoteRepositoryManifest } from '../../core/domain/remote-manifest';
import { classifySensitiveWorkspacePath } from '../../core/domain/sensitive-path';
import {
  classifyGitHubFileSize,
  githubBlockedFileSizeMessage,
  type GitHubFileSizeCandidate,
} from '../../core/domain/github-file-size';
import type { GitHubClient, GitHubCommitResult, GitHubTreeChange } from './github-client';
import { blobToBase64, utf8ToBase64 } from './github-client';
import { database } from '../storage/database';
import { remoteManifestId } from '../storage/remote-manifest-store';
type CommitDocument = (DocumentRecord & { kind: 'note' }) | (BinaryDocumentRecord & { kind: 'binary' });
export interface PlannedCommitDocument { id: string; kind: 'note' | 'binary'; path: string; mode: '100644' | '100755'; size: number; updatedAt: number; contentSnapshot?: string; }
export interface WorkingTreeCommitPlan { changes: GitHubTreeChange[]; documents: PlannedCommitDocument[]; }
export async function buildWorkingTreeCommitPlan(changes: WorkingTreeChange[], baseline: RemoteFileBaseline[], documents: CommitDocument[]): Promise<WorkingTreeCommitPlan> {
  // Invariant behind the UI guard: .git internals never enter a commit tree.
  const gitInternal = changes.filter(change =>
    change.kind !== 'deleted' && classifySensitiveWorkspacePath(change.path) === 'git-internal');
  if (gitInternal.length > 0) {
    throw new Error(`Шляхи .git не можна зберегти на GitHub: ${gitInternal.map(change => change.path).join(', ')}`);
  }
  const baselineById = new Map(baseline.map(file => [file.documentId, file]));
  const documentsById = new Map(documents.map(document => [document.id, document]));
  const operations: GitHubTreeChange[] = [];
  const committedDocuments: PlannedCommitDocument[] = [];
  const destinationPaths = new Set(changes.filter(change => change.kind !== 'deleted').map(change => change.path));
  // Invariant behind the UI preflight: a write above GitHub's 100 MiB
  // regular-repository limit fails here, by name, before any base64
  // encoding or API call. Rename-only blob reuse and deletions stay
  // allowed even for an existing large blob.
  const blockedWrites: GitHubFileSizeCandidate[] = [];
  for (const change of changes) {
    if (change.kind === 'deleted' || change.remoteOnly) continue;
    if (change.kind === 'renamed' && !change.modifiedAfterRename) continue;
    const document = change.documentId ? documentsById.get(change.documentId) : undefined;
    if (!document) continue;
    const size = document.kind === 'note'
      ? new TextEncoder().encode(document.content).byteLength
      : document.content.size;
    if (classifyGitHubFileSize(size) === 'blocked') {
      blockedWrites.push({ path: change.path, size });
    }
  }
  if (blockedWrites.length > 0) {
    throw new Error(githubBlockedFileSizeMessage(blockedWrites));
  }
  for (const change of changes) {
    const original = change.documentId ? baselineById.get(change.documentId) : undefined;
    if (change.kind === 'deleted') {
      if (!change.baseSha) throw new Error(`Missing remote base SHA for deleted file "${change.path}".`);
      if (!destinationPaths.has(change.path)) operations.push({ path: change.path, action: 'delete' });
      continue;
    }
    if (change.remoteOnly) {
      if (change.kind !== 'renamed' || !change.previousPath || !change.baseSha || !change.baseMode) {
        throw new Error(`Invalid remote-only path operation for "${change.path}".`);
      }
      operations.push({ path: change.path, action: 'reuse', blobSha: change.baseSha, mode: change.baseMode });
      if (!destinationPaths.has(change.previousPath)) operations.push({ path: change.previousPath, action: 'delete' });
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
    committedDocuments.push({
      id: document.id, kind: document.kind, path: change.path, mode,
      size: document.kind === 'note' ? new TextEncoder().encode(document.content).byteLength : document.content.size,
      updatedAt: document.updatedAt,
      ...(document.kind === 'note' ? { contentSnapshot: document.content } : {}),
    });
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
  const [baseline, notes, binaries, manifests] = await Promise.all([
    database.remoteFiles.where('repositoryId').equals(repositoryId).toArray(),
    database.notes.where('repositoryId').equals(repositoryId).toArray(),
    database.binaryDocuments.where('repositoryId').equals(repositoryId).toArray(),
    database.remoteManifests.where('repositoryId').equals(repositoryId).toArray(),
  ]);
  const manifest = manifests.find(item => item.branch === branch);
  if (manifest && manifest.headSha !== expectedHead) {
    throw new Error('The remote branch manifest is stale. Refresh the repository before saving this document.');
  }
  const documents: CommitDocument[] = [
    ...notes.map(note => ({ ...note, kind: 'note' as const })),
    ...binaries.map(document => ({ ...document, kind: 'binary' as const })),
  ];
  const target = documents.find(document => document.id === documentId);
  if (!target || !target.path) throw new Error('The document is no longer present in the local workspace.');
  if (target.syncState === 'conflict') throw new Error(`Resolve the conflict for "${target.path}" before saving.`);
  const originalBaseline = baseline.find(file => file.documentId === documentId);
  if (manifest && originalBaseline) {
    const manifestSource = manifest.files.find(file => file.path === originalBaseline.path);
    if (!manifestSource || manifestSource.sha !== originalBaseline.sha || manifestSource.mode !== originalBaseline.mode
      || manifestSource.kind !== originalBaseline.kind) {
      throw new Error(`The remote branch manifest no longer matches the saved document baseline for "${originalBaseline.path}". Refresh before saving.`);
    }
  }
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
  const nextManifest = manifest ? (() => {
    const nextFiles = new Map(manifest.files.map(file => [file.path, file] as const));
    for (const path of deletedPaths) nextFiles.delete(path);
    if (originalBaseline) nextFiles.delete(originalBaseline.path);
    nextFiles.set(snapshot.path, {
      path: snapshot.path, sha: baseSha, size: snapshot.size, mode: snapshot.mode, kind: snapshot.kind,
    });
    return createRemoteRepositoryManifest(repositoryId, branch, commit.sha, [...nextFiles.values()], Date.now());
  })() : undefined;

  await database.transaction(
    'rw', database.remoteFiles, database.notes, database.binaryDocuments, database.remoteManifests,
    async () => {
      const currentBaseline = await database.remoteFiles.where('repositoryId').equals(repositoryId).toArray();
      const currentManifest = manifest
        ? await database.remoteManifests.get(remoteManifestId(repositoryId, branch))
        : undefined;
      const manifestStillCurrent = !manifest || currentManifest?.headSha === expectedHead;
      const manifestAlreadyUpdated = Boolean(manifest && currentManifest?.headSha === commit.sha);
      const canReconcile = manifestStillCurrent || manifestAlreadyUpdated;
      if (!canReconcile) return;

      const removeIds = currentBaseline
        .filter(file => deletedPaths.has(file.path) || (file.documentId === documentId && file.id !== updatedBaseline.id))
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
      if (manifest && nextManifest && manifestStillCurrent) {
        await database.remoteManifests.put({
          ...nextManifest, id: remoteManifestId(repositoryId, branch),
        });
      }
    },
  );
  return { commit, document: { ...snapshot, baseSha } };
}

export async function commitWorkingTree(
  client: GitHubClient,
  repositoryId: string,
  branch: string,
  expectedHead: string,
  message: string,
): Promise<{ commit: GitHubCommitResult; changeCount: number; documents: Array<PlannedCommitDocument & { baseSha: string }> }> {
  if (!expectedHead) throw new Error('The imported Git branch head is unknown. Refresh the repository before committing.');
  const [baseline, notes, binaries, pathOperations, manifests] = await Promise.all([
    database.remoteFiles.where('repositoryId').equals(repositoryId).toArray(),
    database.notes.where('repositoryId').equals(repositoryId).toArray(),
    database.binaryDocuments.where('repositoryId').equals(repositoryId).toArray(),
    database.remotePathOperations.where('repositoryId').equals(repositoryId).toArray(),
    database.remoteManifests.where('repositoryId').equals(repositoryId).toArray(),
  ]);
  const manifest = manifests.find(item => item.branch === branch);
  if (pathOperations.length && !manifest) {
    throw new Error('The remote branch manifest is missing. Refresh the repository before committing remote-only changes.');
  }
  if (pathOperations.length && manifest?.headSha !== expectedHead) {
    throw new Error('The remote branch manifest is stale. Refresh the repository before committing remote-only changes.');
  }
  if (manifest) {
    const filesByPath = new Map(manifest.files.map(file => [file.path, file] as const));
    for (const operation of pathOperations) {
      const source = filesByPath.get(operation.sourcePath);
      if (!source || source.sha !== operation.sha || source.mode !== operation.mode
        || source.size !== operation.size || source.kind !== operation.kind) {
        throw new Error(`Remote-only source "${operation.sourcePath}" no longer matches the branch manifest. Refresh and resolve the conflict.`);
      }
    }
  }

  const documents: CommitDocument[] = [
    ...notes.map(note => ({ ...note, kind: 'note' as const })),
    ...binaries.map(document => ({ ...document, kind: 'binary' as const })),
  ];
  const conflict = documents.find(document => document.syncState === 'conflict');
  if (conflict) throw new Error(`Resolve the conflict for "${conflict.path ?? conflict.title}" before committing.`);
  const documentChanges = buildWorkingTree(baseline, documents.map(document => ({
    id: document.id, path: document.path ?? '', kind: document.kind,
    syncState: document.syncState, baseSha: document.baseSha,
  })).filter(document => document.path));
  const changes = [
    ...documentChanges,
    ...remotePathOperationsToWorkingTreeChanges(pathOperations),
  ].sort((a, b) => a.path.localeCompare(b.path) || a.kind.localeCompare(b.kind));
  if (!changes.length) throw new Error('There are no local changes to commit.');
  const plan = await buildWorkingTreeCommitPlan(changes, baseline, documents);
  const commitResult = await client.commitChanges(branch, message, plan.changes, expectedHead);
  const shaByPath = new Map(commitResult.files.map(file => [file.path, file.sha]));
  const deletedPaths = new Set(plan.changes.filter(change => change.action === 'delete').map(change => change.path));
  const baselineUpdates: RemoteFileBaseline[] = plan.documents.map(document => {
    const sha = shaByPath.get(document.path);
    if (!sha) throw new Error(`GitHub did not return the committed blob SHA for "${document.path}".`);
    return {
      id: `${repositoryId}:${document.path}`, repositoryId, path: document.path,
      sha, mode: document.mode, documentId: document.id, kind: document.kind,
    };
  });

  let nextManifest: ReturnType<typeof createRemoteRepositoryManifest> | undefined;
  if (manifest) {
    const nextFiles = new Map(manifest.files.map(file => [file.path, file] as const));
    for (const operation of pathOperations) {
      const source = nextFiles.get(operation.sourcePath);
      if (!source) throw new Error(`Remote-only source "${operation.sourcePath}" disappeared while building the commit snapshot.`);
      nextFiles.delete(operation.sourcePath);
      if (operation.currentPath) nextFiles.set(operation.currentPath, { ...source, path: operation.currentPath });
    }
    for (const change of changes) {
      if (change.kind === 'deleted') nextFiles.delete(change.path);
      if (change.kind === 'renamed' && change.previousPath) nextFiles.delete(change.previousPath);
    }
    for (const document of plan.documents) {
      const original = baseline.find(file => file.documentId === document.id);
      if (original) nextFiles.delete(original.path);
      const sha = shaByPath.get(document.path);
      if (!sha) throw new Error(`Missing committed SHA for "${document.path}".`);
      nextFiles.set(document.path, {
        path: document.path, sha, size: document.size, mode: document.mode, kind: document.kind,
      });
    }
    nextManifest = createRemoteRepositoryManifest(
      repositoryId, branch, commitResult.sha, [...nextFiles.values()], Date.now(),
    );
  }

  await database.transaction(
    'rw', database.remoteFiles, database.notes, database.binaryDocuments,
    database.remoteManifests, database.remotePathOperations,
    async () => {
      const currentManifest = manifest
        ? await database.remoteManifests.get(remoteManifestId(repositoryId, branch))
        : undefined;
      const manifestStillCurrent = !manifest || currentManifest?.headSha === expectedHead;
      const manifestAlreadyUpdated = Boolean(manifest && currentManifest?.headSha === commitResult.sha);
      const canReconcile = manifestStillCurrent || manifestAlreadyUpdated;

      if (canReconcile) {
        const currentBaseline = await database.remoteFiles.where('repositoryId').equals(repositoryId).toArray();
        const removeIds = currentBaseline
          .filter(file => deletedPaths.has(file.path)
            || baselineUpdates.some(update => update.documentId === file.documentId && update.id !== file.id))
          .map(file => file.id);
        if (removeIds.length) await database.remoteFiles.bulkDelete(removeIds);
        if (baselineUpdates.length) await database.remoteFiles.bulkPut(baselineUpdates);

        for (const snapshot of plan.documents) {
          const baselineUpdate = baselineUpdates.find(file => file.documentId === snapshot.id);
          if (!baselineUpdate) continue;
          if (snapshot.kind === 'note') {
            const record = await database.notes.get(snapshot.id);
            if (!record) continue;
            record.baseSha = baselineUpdate.sha;
            record.baseMode = baselineUpdate.mode;
            record.syncState = record.updatedAt === snapshot.updatedAt && record.path === snapshot.path ? 'clean' : 'dirty';
            await database.notes.put(record);
          } else {
            const record = await database.binaryDocuments.get(snapshot.id);
            if (!record) continue;
            record.baseSha = baselineUpdate.sha;
            record.baseMode = baselineUpdate.mode;
            record.syncState = record.updatedAt === snapshot.updatedAt && record.path === snapshot.path ? 'clean' : 'dirty';
            await database.binaryDocuments.put(record);
          }
        }

        if (manifest && nextManifest && manifestStillCurrent) {
          await database.remoteManifests.put({
            ...nextManifest, id: remoteManifestId(repositoryId, branch),
          });
        }
        if (pathOperations.length) {
          await database.remotePathOperations.bulkDelete(pathOperations.map(operation => operation.id));
        }
      }
    },
  );

  return {
    commit: commitResult,
    changeCount: changes.length,
    documents: plan.documents.map(document => {
      const baseSha = shaByPath.get(document.path);
      if (!baseSha) throw new Error(`Missing committed SHA for "${document.path}".`);
      return { ...document, baseSha };
    }),
  };
}

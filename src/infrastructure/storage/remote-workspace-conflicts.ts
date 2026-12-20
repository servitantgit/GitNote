import type { RemoteConflictResolution, RemoteRepositoryChange } from '../../core/domain/remote-repository';
import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import type { RemoteFileBaseline } from '../../core/domain/working-tree';
import type { WorkspaceFileNode } from '../../core/domain/workspace-file-system';
import { normalizeWorkspacePath, validateWorkspaceName, workspacePathName } from '../../core/domain/workspace-file-system';
import type { RemoteWorkspaceImportFile } from './local-workspace-file-system';
import { database } from './database';
import { rewriteWorkspaceMarkdownLinks } from './markdown-workspace-links';
import { indexWorkspaceMarkdownNote, removeWorkspaceMarkdownIndexNote } from './workspace-link-index-store';

export interface RemoteConflictResolutionResult {
  updatedDocumentIds: string[];
  removedDocumentIds: string[];
  createdDocumentIds: string[];
}

/**
 * Resolves one already-inspected remote conflict. This function only mutates
 * IndexedDB; it never writes to GitHub. The caller must verify the remote HEAD
 * before downloading the file and invoking this transaction.
 */
export async function resolveRemoteWorkspaceConflict(
  repositoryId: string,
  change: RemoteRepositoryChange,
  remoteFile: RemoteWorkspaceImportFile | null,
  resolution: RemoteConflictResolution,
): Promise<RemoteConflictResolutionResult> {
  if (!repositoryId.trim()) throw new Error('A repository ID is required.');
  if (!change.conflictsWithLocal) throw new Error('This remote change does not conflict with local work.');
  const path = normalizeWorkspacePath(change.path);
  const previousPath = change.previousPath ? normalizeWorkspacePath(change.previousPath) : path;
  if (!path || path !== change.path || path.split('/').some(segment => validateWorkspaceName(segment) !== segment)
    || !previousPath || previousPath !== (change.previousPath ?? change.path)
    || previousPath.split('/').some(segment => validateWorkspaceName(segment) !== segment)) {
    throw new Error(`Unsafe repository path: ${change.path}`);
  }
  if (change.kind === 'deleted' ? remoteFile !== null : !remoteFile || remoteFile.path !== path) {
    throw new Error('The downloaded remote file does not match the inspected conflict.');
  }
  if (remoteFile && !remoteFile.sha.trim()) throw new Error('The remote file is missing its blob SHA.');
  if (remoteFile && change.remoteSha && remoteFile.sha !== change.remoteSha) {
    throw new Error('The remote blob changed after the conflict was inspected. Check GitHub again.');
  }

  const result: RemoteConflictResolutionResult = {
    updatedDocumentIds: [], removedDocumentIds: [], createdDocumentIds: [],
  };
  const now = Date.now();

  await database.transaction(
    'rw', database.fileNodes, database.notes, database.binaryDocuments, database.remoteFiles, database.noteAttachments,
    async () => {
      const [nodes, notes, binaries, baseline] = await Promise.all([
        database.fileNodes.where('repositoryId').equals(repositoryId).toArray(),
        database.notes.where('repositoryId').equals(repositoryId).toArray(),
        database.binaryDocuments.where('repositoryId').equals(repositoryId).toArray(),
        database.remoteFiles.where('repositoryId').equals(repositoryId).toArray(),
      ]);
      const baselineFile = baseline.find(file => file.path === previousPath);
      if (change.kind === 'added' && baselineFile && !change.previousPath) throw new Error('The remote addition is already present in the local baseline.');
      if (change.kind !== 'added' && !baselineFile) throw new Error('The original remote baseline for this conflict is missing.');

      const noteById = new Map(notes.map(note => [note.id, note]));
      const binaryById = new Map(binaries.map(file => [file.id, file]));
      const nodeById = new Map(nodes.filter(node => node.documentId).map(node => [node.documentId!, node]));
      const nodeByPath = new Map(nodes.map(node => [node.path, node]));
      const folderByPath = new Map(nodes.filter(node => node.kind === 'folder').map(node => [node.path, node]));

      const ensureParentFolders = async (targetPath: string): Promise<string> => {
        const segments = targetPath.split('/');
        let parentPath = '';
        for (const segment of segments.slice(0, -1)) {
          const folderPath = parentPath ? `${parentPath}/${segment}` : segment;
          const existing = nodeByPath.get(folderPath);
          if (existing && existing.kind !== 'folder') throw new Error(`A file blocks the remote folder path: ${folderPath}`);
          if (!folderByPath.has(folderPath)) {
            const folder: WorkspaceFileNode = {
              id: crypto.randomUUID(), repositoryId, path: folderPath, parentPath, name: segment,
              kind: 'folder', createdAt: now, updatedAt: now,
            };
            await database.fileNodes.add(folder);
            nodes.push(folder);
            nodeByPath.set(folderPath, folder);
            folderByPath.set(folderPath, folder);
          }
          parentPath = folderPath;
        }
        return parentPath;
      };

      const removeRecord = async (documentId: string) => {
        if (noteById.has(documentId)) {
          await database.notes.delete(documentId);
          const attachmentIds = await database.noteAttachments.where('noteId').equals(documentId).primaryKeys();
          if (attachmentIds.length) await database.noteAttachments.bulkDelete(attachmentIds);
          noteById.delete(documentId);
        }
        if (binaryById.has(documentId)) {
          await database.binaryDocuments.delete(documentId);
          binaryById.delete(documentId);
        }
        result.removedDocumentIds.push(documentId);
      };

      const createRecord = async (file: RemoteWorkspaceImportFile, existingNode?: WorkspaceFileNode): Promise<string> => {
        const id = crypto.randomUUID();
        const title = workspacePathName(file.path);
        if (file.kind === 'note') {
          const record: DocumentRecord = {
            id, repositoryId, title: title.replace(/\.(md|markdown|mdown|mkd)$/i, '') || title,
            path: file.path, content: file.content, baseSha: file.sha, baseMode: file.mode,
            syncState: 'clean', createdAt: now, updatedAt: now,
          };
          await database.notes.add(record);
          noteById.set(id, record);
        } else {
          const record: BinaryDocumentRecord = {
            id, repositoryId, title, path: file.path, content: file.content,
            mediaType: file.content.type || file.mediaType, size: file.content.size,
            baseSha: file.sha, baseMode: file.mode, syncState: 'clean', createdAt: now, updatedAt: now,
          };
          await database.binaryDocuments.add(record);
          binaryById.set(id, record);
        }
        const parentPath = await ensureParentFolders(file.path);
        const node: WorkspaceFileNode = existingNode
          ? { ...existingNode, path: file.path, parentPath, name: title, documentId: id, updatedAt: now }
          : {
              id: crypto.randomUUID(), repositoryId, path: file.path, parentPath, name: title,
              kind: 'file', documentId: id, createdAt: now, updatedAt: now,
            };
        await database.fileNodes.put(node);
        nodeById.set(id, node);
        nodeByPath.set(file.path, node);
        result.createdDocumentIds.push(id);
        return id;
      };

      const findCurrentDocument = (): { id: string; note?: DocumentRecord; binary?: BinaryDocumentRecord; node?: WorkspaceFileNode } | null => {
        const documentId = baselineFile?.documentId ?? nodeByPath.get(path)?.documentId;
        if (!documentId) return null;
        const note = noteById.get(documentId);
        const binary = binaryById.get(documentId);
        return note || binary ? { id: documentId, note, binary, node: nodeById.get(documentId) } : null;
      };

      const current = findCurrentDocument();
      const currentNode = current?.node ?? nodeByPath.get(path) ?? (baselineFile?.documentId ? nodeById.get(baselineFile.documentId) : undefined);
      if (change.kind === 'added' && (!currentNode || currentNode.kind !== 'file' || !currentNode.documentId)) {
        throw new Error('The local path collision is not a document and cannot be resolved automatically.');
      }
      if (resolution === 'take-remote' && change.kind === 'modified' && currentNode?.kind === 'folder') {
        throw new Error('A local folder occupies this path. Rename or move the folder before accepting the remote file.');
      }

      if (resolution === 'keep-local') {
        if (change.kind === 'deleted') {
          if (baselineFile) await database.remoteFiles.delete(baselineFile.id);
          if (!current && baselineFile?.documentId) result.removedDocumentIds.push(baselineFile.documentId);
          if (current?.note) {
            current.note.baseSha = undefined;
            current.note.baseMode = undefined;
            current.note.syncState = 'local';
            current.note.updatedAt = now;
            await database.notes.put(current.note);
            result.updatedDocumentIds.push(current.id);
          } else if (current?.binary) {
            current.binary.baseSha = undefined;
            current.binary.baseMode = undefined;
            current.binary.syncState = 'local';
            current.binary.updatedAt = now;
            await database.binaryDocuments.put(current.binary);
            result.updatedDocumentIds.push(current.id);
          }
          return;
        }

        if (!remoteFile) throw new Error('A remote file is required for this resolution.');
        const document = current;
        if (!document) {
          if (change.kind === 'modified' && baselineFile) {
            await database.remoteFiles.put({ ...baselineFile, sha: remoteFile.sha, mode: remoteFile.mode });
            if (baselineFile.documentId) result.removedDocumentIds.push(baselineFile.documentId);
            return;
          }
          throw new Error('The local document for this conflict no longer exists.');
        }
        if ((remoteFile.kind === 'note') !== Boolean(document.note)) {
          throw new Error('The local and remote file formats differ. Resolve this format change by replacing the local file explicitly.');
        }
        if (document.note) {
          document.note.baseSha = remoteFile.sha;
          document.note.baseMode = remoteFile.mode;
          document.note.syncState = 'dirty';
          document.note.updatedAt = now;
          await database.notes.put(document.note);
        } else if (document.binary) {
          document.binary.baseSha = remoteFile.sha;
          document.binary.baseMode = remoteFile.mode;
          document.binary.syncState = 'dirty';
          document.binary.updatedAt = now;
          await database.binaryDocuments.put(document.binary);
        }
        const updatedBaseline: RemoteFileBaseline = {
          id: baselineFile?.id ?? `${repositoryId}:${path}`, repositoryId, path,
          sha: remoteFile.sha, mode: remoteFile.mode, documentId: document.id, kind: remoteFile.kind,
        };
        const staleBaselineIds = baseline
          .filter(file => file.documentId === document.id && file.id !== updatedBaseline.id)
          .map(file => file.id);
        if (staleBaselineIds.length) await database.remoteFiles.bulkDelete(staleBaselineIds);
        await database.remoteFiles.put(updatedBaseline);
        result.updatedDocumentIds.push(document.id);
        return;
      }

      if (change.kind === 'deleted') {
        if (current) await removeRecord(current.id);
        else if (baselineFile?.documentId) result.removedDocumentIds.push(baselineFile.documentId);
        if (currentNode?.kind === 'file') {
          await database.fileNodes.delete(currentNode.id);
          nodeByPath.delete(currentNode.path);
          nodeById.delete(currentNode.documentId ?? '');
        }
        if (baselineFile) await database.remoteFiles.delete(baselineFile.id);
        return;
      }

      if (!remoteFile) throw new Error('A remote file is required for this resolution.');
      if (current && (remoteFile.kind === 'note') !== Boolean(current.note)) {
        throw new Error('The remote file format differs from the local document. Automatic format replacement is not supported for this conflict.');
      }

      let targetNode = currentNode;
      if (targetNode && targetNode.path !== path) {
        const occupied = nodeByPath.get(path);
        if (occupied && occupied.id !== targetNode.id) throw new Error(`The remote path is occupied locally: ${path}`);
        const parentPath = await ensureParentFolders(path);
        const pathChanges = new Map([[targetNode.path, path], [baselineFile?.path ?? path, path]]);
        const existingPaths = new Set([...nodes.map(node => node.path), path]);
        for (const note of notes) {
          if (!note.path || note.id === current?.id) continue;
          const rewritten = rewriteWorkspaceMarkdownLinks(note.content, note.path, note.path, pathChanges, existingPaths);
          if (rewritten !== note.content) {
            note.content = rewritten;
            note.syncState = note.syncState === 'conflict' ? 'conflict' : note.baseSha ? 'dirty' : 'local';
            note.updatedAt = now;
            await database.notes.put(note);
            result.updatedDocumentIds.push(note.id);
          }
        }
        nodeByPath.delete(targetNode.path);
        targetNode = {
          ...targetNode, path, parentPath, name: workspacePathName(path), updatedAt: now,
        };
        await database.fileNodes.put(targetNode);
        nodeByPath.set(path, targetNode);
        if (current?.note) {
          current.note.path = path;
          current.note.title = workspacePathName(path).replace(/\.(md|markdown|mdown|mkd)$/i, '') || workspacePathName(path);
        }
        if (current?.binary) {
          current.binary.path = path;
          current.binary.title = workspacePathName(path);
        }
      }

      let documentId = current?.id;
      if (!current && baselineFile?.documentId && !result.removedDocumentIds.includes(baselineFile.documentId)) {
        result.removedDocumentIds.push(baselineFile.documentId);
      }
      if (current) {
        if (current.note && remoteFile.kind === 'note') {
          current.note.content = remoteFile.content;
          current.note.baseSha = remoteFile.sha;
          current.note.baseMode = remoteFile.mode;
          current.note.syncState = 'clean';
          current.note.updatedAt = now;
          await database.notes.put(current.note);
        } else if (current.binary && remoteFile.kind === 'binary') {
          current.binary.content = remoteFile.content;
          current.binary.mediaType = remoteFile.content.type || remoteFile.mediaType;
          current.binary.size = remoteFile.content.size;
          current.binary.baseSha = remoteFile.sha;
          current.binary.baseMode = remoteFile.mode;
          current.binary.syncState = 'clean';
          current.binary.updatedAt = now;
          await database.binaryDocuments.put(current.binary);
        }
        result.updatedDocumentIds.push(current.id);
      } else {
        documentId = await createRecord(remoteFile, targetNode);
      }

      const updatedBaseline: RemoteFileBaseline = {
        id: baselineFile?.id ?? `${repositoryId}:${path}`, repositoryId, path,
        sha: remoteFile.sha, mode: remoteFile.mode, documentId: documentId!, kind: remoteFile.kind,
      };
      const staleBaselineIds = baseline
        .filter(file => file.documentId === documentId && file.id !== updatedBaseline.id)
        .map(file => file.id);
      if (staleBaselineIds.length) await database.remoteFiles.bulkDelete(staleBaselineIds);
      await database.remoteFiles.put(updatedBaseline);
      if (targetNode && targetNode.path === path) {
        targetNode.documentId = documentId;
        targetNode.name = workspacePathName(path);
        targetNode.updatedAt = now;
        await database.fileNodes.put(targetNode);
      }
    },
  );

  if (previousPath !== path) await removeWorkspaceMarkdownIndexNote(repositoryId, previousPath);
  const targetNote = await database.notes.where('[repositoryId+path]').equals([repositoryId, path]).first();
  if (targetNote) await indexWorkspaceMarkdownNote(targetNote);
  else await removeWorkspaceMarkdownIndexNote(repositoryId, path);
  for (const documentId of new Set([...result.updatedDocumentIds, ...result.createdDocumentIds])) {
    const note = await database.notes.get(documentId);
    if (note) await indexWorkspaceMarkdownNote(note);
  }

  return result;
}

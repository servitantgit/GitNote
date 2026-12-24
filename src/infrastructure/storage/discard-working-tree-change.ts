import type { BinaryDocumentRecord, DocumentRecord } from '../../core/domain/document-source';
import { detectDocumentFormat, isPlainTextFormatId } from '../../core/domain/document-format';
import type { WorkingTreeChange } from '../../core/domain/working-tree';
import {
  parentWorkspacePath,
  workspacePathName,
  type WorkspaceFileNode,
} from '../../core/domain/workspace-file-system';
import { database } from './database';
import { workspaceFileSystem } from './local-workspace-file-system';
import { indexWorkspaceMarkdownNote } from './workspace-link-index-store';

export interface DiscardWorkingTreeChangeResult {
  /** Document that no longer exists locally (discarded addition). */
  removedDocumentId?: string;
  /** Document whose content/path was reverted to the published version. */
  updatedDocumentId?: string;
  /** Document recreated from the published version (discarded deletion). */
  restoredDocumentId?: string;
}

/**
 * Discards one unpublished Working Tree change, returning the file to its
 * published (baseline) state. This only mutates IndexedDB; it never writes
 * to GitHub. The caller confirms with the user first and supplies base-blob
 * fetching for modified/deleted materialized files.
 *
 * - added: the local document is removed;
 * - modified: content is replaced with the base blob, syncState clean;
 * - deleted: the document is recreated from the base blob under its
 *   baseline document id (attachments deleted with it are not restored);
 * - renamed: the file is relocated back through the VFS, so Markdown links
 *   and the link index are rewritten back too; content is also reverted
 *   when it changed after the rename;
 * - remote-only deleted/renamed: the pending path operation is dropped and
 *   the tree node restored/moved back, without downloading the file body.
 */
export async function discardWorkingTreeChange(
  repositoryId: string,
  change: WorkingTreeChange,
  fetchBaseBlob: (sha: string) => Promise<Uint8Array>,
): Promise<DiscardWorkingTreeChangeResult> {
  if (!repositoryId.trim()) throw new Error('A repository ID is required.');

  if (change.remoteOnly) {
    if (change.kind === 'renamed' && change.previousPath) {
      const updatedNotePaths = await relocateBack(repositoryId, change.path, change.previousPath);
      await clearPhantomLinkRewrites(repositoryId, updatedNotePaths, fetchBaseBlob);
      return {};
    }
    if (change.kind === 'deleted') {
      await restoreRemoteOnlyNode(repositoryId, change);
      return {};
    }
    throw new Error(`Не вдалося скасувати зміну «${change.path}».`);
  }

  if (change.kind === 'added') {
    await workspaceFileSystem.remove(repositoryId, change.path);
    return { removedDocumentId: change.documentId };
  }

  if (change.kind === 'renamed' && change.previousPath) {
    const updatedNotePaths = await relocateBack(repositoryId, change.path, change.previousPath);
    await clearPhantomLinkRewrites(repositoryId, updatedNotePaths, fetchBaseBlob);
    if (!change.modifiedAfterRename) return { updatedDocumentId: change.documentId };
    // Fall through to content revert at the restored path.
    await revertContent(repositoryId, { ...change, path: change.previousPath }, fetchBaseBlob);
    return { updatedDocumentId: change.documentId };
  }

  if (change.kind === 'modified') {
    await revertContent(repositoryId, change, fetchBaseBlob);
    return { updatedDocumentId: change.documentId };
  }

  if (change.kind === 'deleted') {
    const restoredDocumentId = await restoreDeleted(repositoryId, change, fetchBaseBlob);
    return { restoredDocumentId };
  }

  throw new Error(`Не вдалося скасувати зміну «${change.path}».`);
}

/** Moves a file back to its published path via VFS rename/move primitives. */
async function relocateBack(repositoryId: string, currentPath: string, previousPath: string): Promise<string[]> {
  if (currentPath === previousPath) return [];
  const currentParent = parentWorkspacePath(currentPath);
  const previousParent = parentWorkspacePath(previousPath);
  const updatedNotePaths: string[] = [];
  let path = currentPath;
  if (currentParent !== previousParent) {
    const result = await workspaceFileSystem.move(repositoryId, path, previousParent);
    updatedNotePaths.push(...(result?.updatedNotePaths ?? []));
    path = previousParent ? `${previousParent}/${workspacePathName(currentPath)}` : workspacePathName(currentPath);
  }
  if (path !== previousPath) {
    const result = await workspaceFileSystem.rename(repositoryId, path, workspacePathName(previousPath));
    updatedNotePaths.push(...(result?.updatedNotePaths ?? []));
  }
  return [...new Set(updatedNotePaths)];
}

/**
 * Relocating back rewrites Markdown links in dependent notes and marks them
 * dirty, even when the rewrite returns them byte-identical to the published
 * version. Clear that phantom change: a dependent whose content again equals
 * its base blob is clean, not an unpublished change.
 */
async function clearPhantomLinkRewrites(
  repositoryId: string,
  updatedNotePaths: string[],
  fetchBaseBlob: (sha: string) => Promise<Uint8Array>,
): Promise<void> {
  for (const path of updatedNotePaths) {
    const note = (await database.notes.where('repositoryId').equals(repositoryId).toArray())
      .find(item => item.path === path);
    if (!note || note.syncState !== 'dirty' || !note.baseSha) continue;
    const base = new TextDecoder('utf-8', { fatal: true }).decode(await fetchBaseBlob(note.baseSha));
    if (base !== note.content) continue;
    note.syncState = 'clean';
    note.updatedAt = Date.now();
    await database.notes.put(note);
    await indexWorkspaceMarkdownNote(note);
  }
}

async function restoreRemoteOnlyNode(repositoryId: string, change: WorkingTreeChange): Promise<void> {
  const operationId = change.id.startsWith('remote-path:') ? change.id.slice('remote-path:'.length) : null;
  const now = Date.now();
  await database.transaction('rw', database.fileNodes, database.remotePathOperations, async () => {
    const nodes = await database.fileNodes.where('repositoryId').equals(repositoryId).toArray();
    if (nodes.some(node => node.path === change.path)) {
      throw new Error(`Не вдалося відновити «${change.path}»: шлях уже зайнято.`);
    }
    const parentPath = await ensureParentFolders(repositoryId, nodes, change.path, now);
    if (operationId) await database.remotePathOperations.delete(operationId);
    const node: WorkspaceFileNode = {
      id: crypto.randomUUID(), repositoryId, path: change.path, parentPath,
      name: workspacePathName(change.path), kind: 'file', createdAt: now, updatedAt: now,
    };
    await database.fileNodes.add(node);
  });
}

async function ensureParentFolders(
  repositoryId: string,
  nodes: WorkspaceFileNode[],
  targetPath: string,
  now: number,
): Promise<string> {
  const byPath = new Map(nodes.map(node => [node.path, node]));
  const segments = targetPath.split('/');
  let parentPath = '';
  for (const segment of segments.slice(0, -1)) {
    const folderPath = parentPath ? `${parentPath}/${segment}` : segment;
    const existing = byPath.get(folderPath);
    if (existing && existing.kind !== 'folder') {
      throw new Error(`Не вдалося відновити «${targetPath}»: шлях блокує файл «${folderPath}».`);
    }
    if (!existing) {
      const folder: WorkspaceFileNode = {
        id: crypto.randomUUID(), repositoryId, path: folderPath, parentPath,
        name: segment, kind: 'folder', createdAt: now, updatedAt: now,
      };
      await database.fileNodes.add(folder);
      byPath.set(folderPath, folder);
    }
    parentPath = folderPath;
  }
  return parentPath;
}

async function revertContent(
  repositoryId: string,
  change: WorkingTreeChange,
  fetchBaseBlob: (sha: string) => Promise<Uint8Array>,
): Promise<void> {
  if (!change.documentId || !change.baseSha) {
    throw new Error(`Не вдалося скасувати зміну «${change.path}»: немає базової версії.`);
  }
  const bytes = await fetchBaseBlob(change.baseSha);
  const now = Date.now();
  let revertedNote: DocumentRecord | null = null;
  await database.transaction('rw', database.notes, database.binaryDocuments, async () => {
    if (change.documentKind === 'note') {
      const note = await database.notes.get(change.documentId!);
      if (!note || note.repositoryId !== repositoryId) {
        throw new Error(`Не вдалося скасувати зміну «${change.path}»: файл уже не існує локально.`);
      }
      note.content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      note.path = change.path;
      note.baseSha = change.baseSha;
      note.baseMode = change.baseMode ?? note.baseMode;
      note.syncState = 'clean';
      note.updatedAt = now;
      await database.notes.put(note);
      revertedNote = note;
    } else {
      const binary = await database.binaryDocuments.get(change.documentId!);
      if (!binary || binary.repositoryId !== repositoryId) {
        throw new Error(`Не вдалося скасувати зміну «${change.path}»: файл уже не існує локально.`);
      }
      binary.content = new Blob([bytes.slice().buffer], { type: binary.mediaType });
      binary.size = bytes.length;
      binary.path = change.path;
      binary.baseSha = change.baseSha;
      binary.baseMode = change.baseMode ?? binary.baseMode;
      binary.syncState = 'clean';
      binary.updatedAt = now;
      await database.binaryDocuments.put(binary);
    }
  });
  if (revertedNote) await indexWorkspaceMarkdownNote(revertedNote);
}

async function restoreDeleted(
  repositoryId: string,
  change: WorkingTreeChange,
  fetchBaseBlob: (sha: string) => Promise<Uint8Array>,
): Promise<string> {
  if (!change.baseSha) {
    throw new Error(`Не вдалося відновити «${change.path}»: немає базової версії.`);
  }
  const bytes = await fetchBaseBlob(change.baseSha);
  const now = Date.now();
  const documentId = change.documentId ?? crypto.randomUUID();
  const title = workspacePathName(change.path);
  let restoredNote: DocumentRecord | null = null;
  await database.transaction('rw', database.fileNodes, database.notes, database.binaryDocuments, async () => {
    const nodes = await database.fileNodes.where('repositoryId').equals(repositoryId).toArray();
    if (nodes.some(node => node.path === change.path)) {
      throw new Error(`Не вдалося відновити «${change.path}»: шлях уже зайнято.`);
    }
    if (await database.notes.get(documentId) || await database.binaryDocuments.get(documentId)) {
      throw new Error(`Не вдалося відновити «${change.path}»: документ уже існує локально.`);
    }
    const parentPath = await ensureParentFolders(repositoryId, nodes, change.path, now);
    if (change.documentKind === 'note') {
      const record: DocumentRecord = {
        id: documentId, repositoryId,
        title: title.replace(/\.(md|markdown|mdown|mkd)$/i, '') || title,
        path: change.path,
        content: new TextDecoder('utf-8', { fatal: true }).decode(bytes),
        baseSha: change.baseSha, baseMode: change.baseMode,
        syncState: 'clean', createdAt: now, updatedAt: now,
      };
      await database.notes.add(record);
      restoredNote = record;
    } else {
      const record: BinaryDocumentRecord = {
        id: documentId, repositoryId, title, path: change.path,
        content: new Blob([bytes.slice().buffer], { type: isPlainTextFormatId(detectDocumentFormat(change.path).id) ? 'text/plain' : 'application/octet-stream' }),
        mediaType: isPlainTextFormatId(detectDocumentFormat(change.path).id) ? 'text/plain' : 'application/octet-stream', size: bytes.length,
        baseSha: change.baseSha, baseMode: change.baseMode,
        syncState: 'clean', createdAt: now, updatedAt: now,
      };
      await database.binaryDocuments.add(record);
    }
    const node: WorkspaceFileNode = {
      id: crypto.randomUUID(), repositoryId, path: change.path, parentPath,
      name: title, kind: 'file', documentId, createdAt: now, updatedAt: now,
    };
    await database.fileNodes.add(node);
  });
  if (restoredNote) await indexWorkspaceMarkdownNote(restoredNote);
  return documentId;
}

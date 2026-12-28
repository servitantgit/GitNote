import type { WorkspaceFileNode, WorkspaceFileSystem, WorkspaceRelocationResult } from '../../core/domain/workspace-file-system';
import {
  documentVersionOf,
  sameDocumentVersion,
  StaleDocumentWriteError,
  type BinaryDocumentRecord,
  type DocumentRecord,
  type DocumentVersion,
} from '../../core/domain/document-source';
import type { RemoteFileBaseline } from '../../core/domain/working-tree';
import type { RemotePathOperation } from '../../core/domain/remote-path-operations';
import type { DocumentAttachmentRecord } from '../../core/domain/document-source';
import type { RemoteManifestFile } from '../../core/domain/remote-manifest';
import { createRemotePathOperation, deleteRemotePathOperation, moveRemotePathOperation } from '../../core/domain/remote-path-operations';
import { isSafeLegacyWorkspacePath, normalizeWorkspacePath, parentWorkspacePath, validateWorkspaceName, workspaceNameCollisionKey, workspacePathName } from '../../core/domain/workspace-file-system';
import { noteTitleFromPath } from '../../core/domain/workspace-rename';
import { database } from './database';
import { rewriteWorkspaceMarkdownLinks } from './markdown-workspace-links';
import {
  ensureLocalWorkspaceMarkdownIndex,
  rebuildWorkspaceMarkdownIndex,
  findIndexedWorkspaceMarkdownDependents,
  getWorkspaceMarkdownIndexVersion,
  indexWorkspaceMarkdownNote,
  removeWorkspaceMarkdownIndexNote,
  relocateWorkspaceMarkdownIndexDocument,
  resolveWorkspaceLinkIndexBranch,
  bumpWorkspaceLinkIndexGeneration,
} from './workspace-link-index-store';

export type RemoteWorkspaceImportFile =
  | { path: string; sha: string; mode: '100644' | '100755'; kind: 'note'; content: string }
  | { path: string; sha: string; mode: '100644' | '100755'; kind: 'binary'; content: Blob; mediaType: string };

/** Imports one immutable GitHub snapshot without replacing any existing local repository data. */
export async function importRemoteWorkspaceFiles(
  repositoryId: string,
  files: RemoteWorkspaceImportFile[],
  branch = 'main',
  manifestVersion = files.map(file => file.sha).join('|'),
): Promise<{ noteCount: number; binaryCount: number }> {
  if (!repositoryId.trim()) throw new Error('A repository ID is required.');
  const paths = new Set<string>();
  for (const file of files) {
    const normalized = normalizeWorkspacePath(file.path);
    if (!isSafeLegacyWorkspacePath(file.path)) {
      throw new Error(`Unsafe repository path: ${file.path}`);
    }
    if (!file.sha.trim()) throw new Error(`Missing remote blob SHA for "${normalized}".`);
    if (paths.has(normalized)) throw new Error(`Duplicate repository path: ${normalized}`);
    paths.add(normalized);
  }
  for (const path of paths) {
    const segments = path.split('/');
    for (let index = 1; index < segments.length; index += 1) {
      const parent = segments.slice(0, index).join('/');
      if (paths.has(parent)) throw new Error(`A file cannot also be a parent folder: ${parent}`);
    }
  }

  const now = Date.now();
  const folders = new Map<string, WorkspaceFileNode>();
  const nodes: WorkspaceFileNode[] = [];
  const notes: DocumentRecord[] = [];
  const binaries: BinaryDocumentRecord[] = [];
  const remoteFiles: RemoteFileBaseline[] = [];
  for (const file of files) {
    const segments = file.path.split('/');
    let parentPath = '';
    for (const segment of segments.slice(0, -1)) {
      const folderPath = parentPath ? `${parentPath}/${segment}` : segment;
      if (!folders.has(folderPath)) {
        folders.set(folderPath, {
          id: makeId(), repositoryId, path: folderPath, parentPath, name: segment,
          kind: 'folder', createdAt: now, updatedAt: now,
        });
      }
      parentPath = folderPath;
    }
    const id = makeId();
    const name = segments.at(-1)!;
    nodes.push({
      id: makeId(), repositoryId, path: file.path, parentPath, name, kind: 'file',
      documentId: id, createdAt: now, updatedAt: now,
    });
    remoteFiles.push({
      id: `${repositoryId}:${file.path}`, repositoryId, path: file.path,
      sha: file.sha, mode: file.mode, documentId: id, kind: file.kind,
    });
    if (file.kind === 'note') {
      const title = name.replace(/\.(md|markdown|mdown|mkd)$/i, '') || name;
      notes.push({
        id, repositoryId, title, path: file.path, content: file.content,
        baseSha: file.sha, baseMode: file.mode, syncState: 'clean', createdAt: now, updatedAt: now,
      });
    } else {
      binaries.push({
        id, repositoryId, title: name, path: file.path, content: file.content,
        mediaType: file.content.type || file.mediaType, size: file.content.size,
        baseSha: file.sha, baseMode: file.mode, syncState: 'clean', createdAt: now, updatedAt: now,
      });
    }
  }

  await database.transaction('rw', database.fileNodes, database.notes, database.binaryDocuments, database.remoteFiles, async () => {
    const [existingNodes, existingNotes, existingBinaries, existingRemoteFiles] = await Promise.all([
      database.fileNodes.where('repositoryId').equals(repositoryId).toArray(),
      database.notes.where('repositoryId').equals(repositoryId).toArray(),
      database.binaryDocuments.where('repositoryId').equals(repositoryId).toArray(),
      database.remoteFiles.where('repositoryId').equals(repositoryId).toArray(),
    ]);
    if (existingNodes.length || existingNotes.length || existingBinaries.length) {
      const expectedPaths = new Set([...folders.keys(), ...nodes.map(node => node.path)]);
      const existingPathsMatch = existingNodes.length === expectedPaths.size
        && existingNodes.every(node => expectedPaths.has(node.path));
      const baselineMatches = existingRemoteFiles.length === remoteFiles.length && remoteFiles.every(file => {
        const existing = existingRemoteFiles.find(item => item.path === file.path);
        const existingNode = existingNodes.find(item => item.kind === 'file' && item.path === file.path);
        return existing?.sha === file.sha && existing.mode === file.mode && existing.kind === file.kind
          && existing.documentId === existingNode?.documentId;
      });
      const importedFilesMatch = files.every(file => {
        const node = existingNodes.find(item => item.kind === 'file' && item.path === file.path);
        if (!node?.documentId) return false;
        const record = file.kind === 'note'
          ? existingNotes.find(item => item.id === node.documentId)
          : existingBinaries.find(item => item.id === node.documentId);
        return Boolean(record && record.path === file.path && record.baseSha === file.sha && record.baseMode === file.mode);
      });
      if (existingPathsMatch && existingNotes.length === notes.length && existingBinaries.length === binaries.length && importedFilesMatch && baselineMatches) return;
      throw new Error('This repository already contains local data. Import was stopped to protect it.');
    }
    const allNodes = [...folders.values(), ...nodes];
    if (allNodes.length) await database.fileNodes.bulkAdd(allNodes);
    if (notes.length) await database.notes.bulkAdd(notes);
    if (binaries.length) await database.binaryDocuments.bulkAdd(binaries);
    if (remoteFiles.length) await database.remoteFiles.bulkAdd(remoteFiles);
  });
  const markdownInputs = notes.map(note => ({
    path: note.path ?? '',
    content: note.content,
    sourceVersion: `${note.updatedAt}:${note.baseSha ?? ''}`,
  }));
  await rebuildWorkspaceMarkdownIndex(
    repositoryId, branch, markdownInputs, manifestVersion,
  );
  return { noteCount: notes.length, binaryCount: binaries.length };
}

export interface RemoteMarkdownLinkRewriteFile {
  sourcePath: string;
  currentPath: string;
  sha: string;
  size: number;
  mode: '100644' | '100755';
  content: string;
}

/** Atomically materializes only remote Markdown files whose links changed during a path relocation. */
export async function cacheRemoteMarkdownLinkRewrites(
  repositoryId: string,
  rewrites: RemoteMarkdownLinkRewriteFile[],
  manifestFiles: RemoteManifestFile[],
): Promise<void> {
  if (!repositoryId.trim()) throw new Error('A repository ID is required.');
  if (rewrites.length === 0) return;

  await database.transaction(
    'rw', database.fileNodes, database.notes, database.binaryDocuments,
    database.remoteFiles, database.remotePathOperations,
    async () => {
      const [nodes, notes, binaries, baselines, operations] = await Promise.all([
        database.fileNodes.where('repositoryId').equals(repositoryId).toArray(),
        database.notes.where('repositoryId').equals(repositoryId).toArray(),
        database.binaryDocuments.where('repositoryId').equals(repositoryId).toArray(),
        database.remoteFiles.where('repositoryId').equals(repositoryId).toArray(),
        database.remotePathOperations.where('repositoryId').equals(repositoryId).toArray(),
      ]);
      const manifestByPath = new Map(manifestFiles.map(file => [file.path, file] as const));
      const nodeByPath = new Map(nodes.map(node => [node.path, node] as const));
      const notePaths = new Set(notes.flatMap(note => note.path ? [note.path] : []));
      const binaryPaths = new Set(binaries.flatMap(document => document.path ? [document.path] : []));
      const baselineByPath = new Map(baselines.map(file => [file.path, file] as const));
      const operationBySourcePath = new Map(operations.map(operation => [operation.sourcePath, operation] as const));
      const sourcePaths = new Set<string>();
      const destinationPaths = new Set<string>();

      for (const rewrite of rewrites) {
        const source = manifestByPath.get(rewrite.sourcePath);
        if (!source || source.kind !== 'note' || source.sha !== rewrite.sha
          || source.size !== rewrite.size || source.mode !== rewrite.mode) {
          throw new Error(`Remote Markdown source "${rewrite.sourcePath}" no longer matches the captured manifest.`);
        }
        if (sourcePaths.has(rewrite.sourcePath) || destinationPaths.has(rewrite.currentPath)) {
          throw new Error('The Markdown link rewrite batch contains duplicate paths.');
        }
        sourcePaths.add(rewrite.sourcePath);
        destinationPaths.add(rewrite.currentPath);
        const operation = operationBySourcePath.get(rewrite.sourcePath);
        if ((operation?.currentPath ?? rewrite.sourcePath) !== rewrite.currentPath) {
          throw new Error(`Remote Markdown destination "${rewrite.currentPath}" no longer matches its pending path operation.`);
        }
        if (operation && (operation.sha !== source.sha || operation.mode !== source.mode
          || operation.size !== source.size || operation.kind !== source.kind)) {
          throw new Error(`Remote Markdown source "${rewrite.sourcePath}" changed during link rewriting.`);
        }
        if (!operation && rewrite.currentPath !== rewrite.sourcePath) {
          throw new Error(`Remote Markdown move "${rewrite.sourcePath}" has no pending path operation.`);
        }
        if (baselineByPath.has(rewrite.sourcePath)) {
          throw new Error(`Remote Markdown file "${rewrite.sourcePath}" was materialized while link rewriting was in progress.`);
        }
        const node = nodeByPath.get(rewrite.currentPath);
        if (!node || node.kind !== 'file' || node.documentId) {
          throw new Error(`Remote Markdown workspace node "${rewrite.currentPath}" is no longer remote-only.`);
        }
        if (notePaths.has(rewrite.currentPath) || binaryPaths.has(rewrite.currentPath)) {
          throw new Error(`Local content already occupies "${rewrite.currentPath}".`);
        }
        if (node.parentPath && nodeByPath.get(node.parentPath)?.kind !== 'folder') {
          throw new Error(`Parent folder for "${rewrite.currentPath}" is missing.`);
        }
      }

      const now = Date.now();
      for (const rewrite of rewrites) {
        const node = nodeByPath.get(rewrite.currentPath)!;
        const id = makeId();
        const title = workspacePathName(rewrite.currentPath);
        await database.notes.add({
          id, repositoryId, title: title.replace(/\.(?:md|markdown|mdown|mkd)$/i, '') || title,
          path: rewrite.currentPath, content: rewrite.content, baseSha: rewrite.sha,
          baseMode: rewrite.mode, syncState: 'dirty', createdAt: now, updatedAt: now,
        });
        await database.fileNodes.put({ ...node, documentId: id, updatedAt: now });
        await database.remoteFiles.put({
          id: `${repositoryId}:${rewrite.sourcePath}`, repositoryId,
          path: rewrite.sourcePath, sha: rewrite.sha, mode: rewrite.mode,
          documentId: id, kind: 'note',
        });
        if (operationBySourcePath.has(rewrite.sourcePath)) {
          await database.remotePathOperations.delete(operationBySourcePath.get(rewrite.sourcePath)!.id);
        }
      }
    },
  );
  for (const rewrite of rewrites) {
    if (rewrite.sourcePath !== rewrite.currentPath) {
      await removeWorkspaceMarkdownIndexNote(repositoryId, rewrite.sourcePath);
    }
    await indexWorkspaceMarkdownNote({
      repositoryId, path: rewrite.currentPath, content: rewrite.content,
      updatedAt: Date.now(), baseSha: rewrite.sha,
    });
  }
}

/** Adds one lazily fetched remote file to an existing repository cache without replacing local data. */
export async function cacheRemoteWorkspaceFile(
  repositoryId: string,
  file: RemoteWorkspaceImportFile,
  manifestFile?: RemoteManifestFile,
): Promise<WorkspaceFileNode> {
  if (!repositoryId.trim()) throw new Error('A repository ID is required.');
  const normalized = normalizeWorkspacePath(file.path);
  if (!normalized || normalized !== file.path
    || !isSafeLegacyWorkspacePath(file.path)) {
    throw new Error(`Unsafe repository path: ${file.path}`);
  }
  if (!file.sha.trim()) throw new Error(`Missing remote blob SHA for "${file.path}".`);

  const node = await database.transaction(
    'rw', database.fileNodes, database.notes, database.binaryDocuments, database.remoteFiles, database.remotePathOperations,
    async () => {
      const [nodes, notes, binaries, baselines, pathOperations] = await Promise.all([
        database.fileNodes.where('repositoryId').equals(repositoryId).toArray(),
        database.notes.where('repositoryId').equals(repositoryId).toArray(),
        database.binaryDocuments.where('repositoryId').equals(repositoryId).toArray(),
        database.remoteFiles.where('repositoryId').equals(repositoryId).toArray(),
        database.remotePathOperations.where('repositoryId').equals(repositoryId).toArray(),
      ]);
      if (pathOperations.some(operation => operation.currentPath === null && operation.sourcePath === file.path)) {
        throw new Error(`Remote file "${file.path}" is staged for deletion and cannot be materialized.`);
      }
      const existingNode = nodes.find(node => node.path === file.path);
      if (existingNode) {
        if (existingNode.kind === 'file' && existingNode.documentId) return existingNode;
        if (existingNode.kind === 'folder') throw new Error(`A workspace folder already occupies "${file.path}".`);
        if (!manifestFile) throw new Error(`Remote manifest metadata is required to materialize "${file.path}".`);
      }
      const pathOperation = pathOperations.find(operation => operation.currentPath === file.path);
      const baselinePath = pathOperation?.sourcePath ?? file.path;
      if (pathOperation && (pathOperation.sha !== file.sha || pathOperation.mode !== file.mode
        || pathOperation.kind !== file.kind || pathOperation.size !== manifestFile?.size)) {
        throw new Error(`Moved remote file "${file.path}" no longer matches its original blob metadata.`);
      }
      if (manifestFile && (manifestFile.path !== baselinePath || manifestFile.sha !== file.sha
        || manifestFile.mode !== file.mode || manifestFile.kind !== file.kind)) {
        throw new Error(`Downloaded file "${file.path}" does not match its remote manifest entry.`);
      }
      const baseline = baselines.find(item => item.path === baselinePath);
      if (baseline && (baseline.sha !== file.sha || baseline.mode !== file.mode || baseline.kind !== file.kind)) {
        throw new Error(`Remote file "${file.path}" changed since the local repository baseline. Check GitHub changes before opening it.`);
      }
      if (!baseline && !manifestFile && existingNode) {
        throw new Error(`Remote manifest metadata is required to materialize "${file.path}".`);
      }

      const records = file.kind === 'note' ? notes : binaries;
      const recordById = baseline ? records.find(record => record.id === baseline.documentId) : undefined;
      const recordByPath = records.find(record => record.path === file.path);
      const existingRecord = recordById ?? recordByPath;
      if (existingRecord) {
        if (existingRecord.path !== file.path || existingRecord.syncState === 'local'
          || existingRecord.syncState === 'conflict' || existingRecord.baseSha !== file.sha) {
          throw new Error(`Local data already exists at "${file.path}" and was preserved. Resolve the local change before loading the remote file.`);
        }
        if (baseline && existingRecord.id !== baseline.documentId) {
          throw new Error(`The remote baseline for "${file.path}" points to a different local document.`);
        }
      }

      const now = Date.now();
      const id = existingRecord?.id ?? baseline?.documentId ?? makeId();
      const nodeByPath = new Map(nodes.map(node => [node.path, node]));
      let parentPath = '';
      for (const segment of file.path.split('/').slice(0, -1)) {
        const folderPath = parentPath ? `${parentPath}/${segment}` : segment;
        const parent = nodeByPath.get(folderPath);
        if (parent?.kind === 'file') throw new Error(`A file already occupies parent path "${folderPath}".`);
        if (!parent) {
          const folder: WorkspaceFileNode = {
            id: makeId(), repositoryId, path: folderPath, parentPath, name: segment,
            kind: 'folder', createdAt: now, updatedAt: now,
          };
          await database.fileNodes.add(folder);
          nodeByPath.set(folderPath, folder);
        }
        parentPath = folderPath;
      }

      if (!existingRecord) {
        if (file.kind === 'note') {
          const name = file.path.split('/').at(-1)!;
          await database.notes.add({
            id, repositoryId, title: name.replace(/\.(md|markdown|mdown|mkd)$/i, '') || name,
            path: file.path, content: file.content, baseSha: file.sha, baseMode: file.mode,
            syncState: 'clean', createdAt: now, updatedAt: now,
          });
        } else {
          const name = file.path.split('/').at(-1)!;
          await database.binaryDocuments.add({
            id, repositoryId, title: name, path: file.path, content: file.content,
            mediaType: file.content.type || file.mediaType, size: file.content.size,
            baseSha: file.sha, baseMode: file.mode, syncState: 'clean', createdAt: now, updatedAt: now,
          });
        }
      }

      const node: WorkspaceFileNode = existingNode
        ? { ...existingNode, documentId: id, updatedAt: now }
        : {
          id: makeId(), repositoryId, path: file.path, parentPath,
          name: file.path.split('/').at(-1)!, kind: 'file', documentId: id,
          createdAt: now, updatedAt: now,
        };
      await database.fileNodes.put(node);
      await database.remoteFiles.put({
        id: baseline?.id ?? `${repositoryId}:${baselinePath}`,
        repositoryId, path: baselinePath, sha: file.sha, mode: file.mode, documentId: id, kind: file.kind,
      });
      if (pathOperation) await database.remotePathOperations.delete(pathOperation.id);
      return node;
    },
  );
  if (file.kind === 'note') {
    await indexWorkspaceMarkdownNote({
      repositoryId, path: file.path, content: file.content,
      updatedAt: Date.now(), baseSha: file.sha,
    });
  }
  return node;
}

function makeId(): string {
  return crypto.randomUUID();
}

function assertParentFolder(nodes: WorkspaceFileNode[], parentPath: string): void {
  if (parentPath && !nodes.some(node => node.path === parentPath && node.kind === 'folder')) {
    throw new Error(`Parent folder not found: ${parentPath}`);
  }
}

function nextPath(parentPath: string, name: string): string {
  return parentPath ? `${parentPath}/${name}` : name;
}

function siblingNameCollision(
  nodes: WorkspaceFileNode[],
  parentPath: string,
  name: string,
  excludeNodeIds: ReadonlySet<string> = new Set(),
): WorkspaceFileNode | undefined {
  const key = workspaceNameCollisionKey(name);
  return nodes.find(node => node.parentPath === parentPath
    && !excludeNodeIds.has(node.id)
    && workspaceNameCollisionKey(node.name) === key);
}

function assertNoSiblingNameCollision(
  nodes: WorkspaceFileNode[],
  parentPath: string,
  name: string,
  excludeNodeIds?: ReadonlySet<string>,
): void {
  const collision = siblingNameCollision(nodes, parentPath, name, excludeNodeIds);
  if (collision) {
    throw new Error(collision.name === name
      ? `«${name}» вже існує у цій папці. Виберіть іншу назву.`
      : `У цій папці вже є «${collision.name}». Назви, що відрізняються лише регістром літер або формою Unicode, вважаються однаковими.`);
  }
}

/**
 * A newly created file gets a strict Windows-safe leaf name; its parent may
 * be a legacy remote folder whose own name predates that rule.
 */
function validateNewFilePath(path: string): string {
  const normalized = normalizeWorkspacePath(path);
  if (!normalized) throw new Error('Назва файла не може бути порожньою.');
  const safeName = validateWorkspaceName(workspacePathName(normalized));
  return nextPath(parentWorkspacePath(normalized), safeName);
}

async function assertNoPendingRemoteDeletion(repositoryId: string, paths: Iterable<string>): Promise<void> {
  const destinations = new Set(paths);
  if (destinations.size === 0) return;
  const operations = await database.remotePathOperations.where('repositoryId').equals(repositoryId).toArray();
  const tombstone = operations.find(operation => operation.currentPath === null && destinations.has(operation.sourcePath));
  if (tombstone) {
    throw new Error(`Path "${tombstone.sourcePath}" is reserved by a pending remote deletion. Commit or discard that deletion before reusing the path.`);
  }
}

/** Exact pre-deletion snapshot enabling undo of a file/folder deletion. */
export interface WorkspaceDeletionSnapshot {
  repositoryId: string;
  path: string;
  nodes: WorkspaceFileNode[];
  notes: DocumentRecord[];
  binaries: BinaryDocumentRecord[];
  attachments: DocumentAttachmentRecord[];
  remotePathOperations: RemotePathOperation[];
}

export interface WorkspaceNoteReplacement {
  note: DocumentRecord;
  /** Set only when an explicit import replace converted a binary record. */
  replacedBinaryId?: string;
}

/** IndexedDB-backed virtual file system for the local workspace. */
export class LocalWorkspaceFileSystem implements WorkspaceFileSystem {
  async list(repositoryId: string, parentPath = ''): Promise<WorkspaceFileNode[]> {
    const parent = normalizeWorkspacePath(parentPath);
    return database.fileNodes
      .where('[repositoryId+parentPath]')
      .equals([repositoryId, parent])
      .sortBy('name');
  }

  async createFolder(
    repositoryId: string,
    parentPath: string,
    name: string,
    options: { preserveEmpty?: boolean } = {},
  ): Promise<WorkspaceFileNode> {
    const parent = normalizeWorkspacePath(parentPath);
    const safeName = validateWorkspaceName(name);
    return database.transaction(
      'rw', [database.fileNodes, database.binaryDocuments, database.remotePathOperations],
      async () => {
        const nodes = await database.fileNodes.where('repositoryId').equals(repositoryId).toArray();
        assertParentFolder(nodes, parent);
        assertNoSiblingNameCollision(nodes, parent, safeName);
        const path = nextPath(parent, safeName);
        const markerPath = `${path}/.gitkeep`;
        await assertNoPendingRemoteDeletion(repositoryId, options.preserveEmpty ? [path, markerPath] : [path]);
        const now = Date.now();
        const node: WorkspaceFileNode = {
          id: makeId(), repositoryId, path, parentPath: parent, name: safeName,
          kind: 'folder', createdAt: now, updatedAt: now,
        };
        await database.fileNodes.add(node);
        if (options.preserveEmpty) {
          // Git cannot store an empty folder. The marker is a real Working
          // Tree addition, hidden in the tree, so the folder survives commit
          // and appears on other devices instead of being a local phantom.
          const marker: BinaryDocumentRecord = {
            id: makeId(), repositoryId, title: '.gitkeep', path: markerPath,
            content: new Blob([]), mediaType: 'text/plain', size: 0,
            syncState: 'local', createdAt: now, updatedAt: now,
          };
          await database.binaryDocuments.add(marker);
          await database.fileNodes.add({
            id: makeId(), repositoryId, path: markerPath, parentPath: path, name: '.gitkeep',
            kind: 'file', documentId: marker.id, createdAt: now, updatedAt: now,
          });
        }
        return node;
      },
    );
  }

  async createDocument(document: import('../../core/domain/document-source').DocumentRecord, path: string): Promise<WorkspaceFileNode> {
    const normalized = validateNewFilePath(path);
    if (document.path && validateNewFilePath(document.path) !== normalized) {
      throw new Error('The document path does not match the requested workspace path.');
    }
    const node = await database.transaction(
      'rw', [database.fileNodes, database.notes, database.remotePathOperations,
        database.workspaceLinkIndex, database.workspaceLinkDependencies,
        database.workspaceLinkIndexVersions, database.remoteManifests],
      async () => {
      const nodes = await database.fileNodes.where('repositoryId').equals(document.repositoryId).toArray();
      const parent = parentWorkspacePath(normalized);
      assertParentFolder(nodes, parent);
      assertNoSiblingNameCollision(nodes, parent, workspacePathName(normalized));
      await assertNoPendingRemoteDeletion(document.repositoryId, [normalized]);
      if (await database.notes.get(document.id)) {
        throw new Error(`Document already exists: ${document.id}`);
      }
      const now = Date.now();
      const note = { ...document, title: noteTitleFromPath(normalized), path: normalized, syncState: 'local' as const, updatedAt: now };
      const node: WorkspaceFileNode = {
        id: makeId(), repositoryId: document.repositoryId, path: normalized,
        parentPath: parent, name: workspacePathName(normalized), kind: 'file',
        documentId: document.id, createdAt: document.createdAt, updatedAt: now,
      };
      await database.notes.add(note);
      await database.fileNodes.add(node);
      await indexWorkspaceMarkdownNote(note);
      return node;
    });
    return node;
  }

  async createBinaryDocument(document: BinaryDocumentRecord, path: string): Promise<WorkspaceFileNode> {
    const normalized = validateNewFilePath(path);
    if (document.path && validateNewFilePath(document.path) !== normalized) {
      throw new Error('The document path does not match the requested workspace path.');
    }
    return database.transaction('rw', database.fileNodes, database.notes, database.binaryDocuments, database.remotePathOperations, async () => {
      const nodes = await database.fileNodes.where('repositoryId').equals(document.repositoryId).toArray();
      const parent = parentWorkspacePath(normalized);
      assertParentFolder(nodes, parent);
      assertNoSiblingNameCollision(nodes, parent, workspacePathName(normalized));
      await assertNoPendingRemoteDeletion(document.repositoryId, [normalized]);
      if (await database.notes.get(document.id) || await database.binaryDocuments.get(document.id)) {
        throw new Error(`Document already exists: ${document.id}`);
      }
      const now = Date.now();
      const record = { ...document, title: workspacePathName(normalized), path: normalized, mediaType: document.content.type || document.mediaType, size: document.content.size, syncState: 'local' as const, updatedAt: now };
      const node: WorkspaceFileNode = {
        id: makeId(), repositoryId: document.repositoryId, path: normalized,
        parentPath: parent, name: workspacePathName(normalized), kind: 'file',
        documentId: document.id, createdAt: document.createdAt, updatedAt: now,
      };
      await database.binaryDocuments.add(record);
      await database.fileNodes.add(node);
      return node;
    });
  }

  /**
   * Import replace: overwrite content in place, preserving document identity,
   * tab, GitHub baseline and path operations. Notes are never converted.
   */
  async replaceWorkspaceFile(
    repositoryId: string,
    path: string,
    content: Blob,
    mediaType: string,
    expectedUpdatedAt?: number,
  ): Promise<BinaryDocumentRecord> {
    const normalized = normalizeWorkspacePath(path);
    return database.transaction('rw', [
      database.fileNodes, database.notes, database.binaryDocuments,
      database.remoteFiles, database.remotePathOperations, database.remoteManifests,
    ], async () => {
      const nodes = await database.fileNodes.where('repositoryId').equals(repositoryId).toArray();
      const node = nodes.find(item => item.path === normalized);
      if (!node || node.kind !== 'file') {
        throw new Error(`Не вдалося замінити «${normalized}»: файла вже немає на цьому шляху.`);
      }
      if (node.documentId && await database.notes.get(node.documentId)) {
        throw new Error(`Не вдалося замінити «${normalized}»: це нотатка, імпорт не перетворює її на інший тип файла.`);
      }
      const now = Date.now();
      const existing = node.documentId ? await database.binaryDocuments.get(node.documentId) : undefined;
      if (existing) {
        if (expectedUpdatedAt !== undefined && existing.updatedAt !== expectedUpdatedAt) {
          throw new Error(`Не вдалося замінити «${normalized}»: файл змінився в іншому вікні після перевірки. Нічого не перезаписано.`);
        }
        const replaced: BinaryDocumentRecord = {
          ...existing,
          title: workspacePathName(normalized),
          path: normalized,
          content,
          mediaType: content.type || mediaType || existing.mediaType,
          size: content.size,
          syncState: existing.baseSha ? 'dirty' : 'local',
          updatedAt: Math.max(now, existing.updatedAt + 1),
        };
        await database.binaryDocuments.put(replaced);
        await database.fileNodes.put({ ...node, updatedAt: replaced.updatedAt });
        return replaced;
      }
      const [operations, baselines, manifests] = await Promise.all([
        database.remotePathOperations.where('repositoryId').equals(repositoryId).toArray(),
        database.remoteFiles.where('repositoryId').equals(repositoryId).toArray(),
        database.remoteManifests.where('repositoryId').equals(repositoryId).toArray(),
      ]);
      const operation = operations.find(item => item.currentPath === normalized);
      const sourcePath = operation?.sourcePath ?? normalized;
      const baseline = baselines.find(item => item.path === sourcePath);
      const manifestFile = manifests.flatMap(manifest => manifest.files)
        .find(file => file.path === sourcePath);
      const baseSha = baseline?.sha ?? operation?.sha ?? manifestFile?.sha;
      const baseMode = baseline?.mode ?? operation?.mode ?? manifestFile?.mode;
      const record: BinaryDocumentRecord = {
        id: makeId(),
        repositoryId,
        title: workspacePathName(normalized),
        path: normalized,
        content,
        mediaType: content.type || mediaType || 'application/octet-stream',
        size: content.size,
        ...(baseSha ? { baseSha } : {}),
        ...(baseMode ? { baseMode } : {}),
        syncState: baseSha ? 'dirty' : 'local',
        createdAt: node.createdAt,
        updatedAt: now,
      };
      await database.binaryDocuments.add(record);
      await database.fileNodes.put({ ...node, documentId: record.id, updatedAt: now });
      if (baseSha && baseMode) {
        await database.remoteFiles.put({
          id: baseline?.id ?? `${repositoryId}:${sourcePath}`,
          repositoryId,
          path: baseline?.path ?? sourcePath,
          sha: baseSha,
          mode: baseMode,
          documentId: record.id,
          kind: 'binary',
        });
      }
      if (operation) await database.remotePathOperations.delete(operation.id);
      return record;
    });
  }

  /**
   * Explicit import replace for Markdown. An existing note keeps its id,
   * attachments, tab identity and GitHub baseline; a legacy binary at the
   * same .md path is converted only by this explicit replace. Remote-only
   * notes materialize onto their node with the manifest/operation baseline,
   * so Working Tree reports a modification (or rename + modification), not
   * an unrelated addition.
   */
  async replaceWorkspaceNote(
    repositoryId: string,
    path: string,
    content: string,
    expectedVersion?: DocumentVersion,
  ): Promise<WorkspaceNoteReplacement> {
    const normalized = normalizeWorkspacePath(path);
    return database.transaction('rw', [
      database.fileNodes, database.notes, database.binaryDocuments,
      database.remoteFiles, database.remotePathOperations, database.remoteManifests,
      database.workspaceLinkIndex, database.workspaceLinkDependencies,
      database.workspaceLinkIndexVersions,
    ], async () => {
      const nodes = await database.fileNodes.where('repositoryId').equals(repositoryId).toArray();
      const node = nodes.find(item => item.path === normalized);
      if (!node || node.kind !== 'file') {
        throw new Error(`Не вдалося замінити «${normalized}»: файла вже немає на цьому шляху.`);
      }
      const [existingNote, existingBinary] = node.documentId
        ? await Promise.all([
          database.notes.get(node.documentId),
          database.binaryDocuments.get(node.documentId),
        ])
        : [undefined, undefined];
      const existing = existingNote ?? existingBinary;
      if (expectedVersion && (!existing || !sameDocumentVersion(documentVersionOf(existing), expectedVersion))) {
        if (existing) throw new StaleDocumentWriteError(existing.id, expectedVersion, existing);
        throw new Error(`Не вдалося замінити «${normalized}»: файл змінився в іншому вікні після перевірки. Нічого не перезаписано.`);
      }
      if (existingNote && existingNote.content === content
        && existingNote.path === normalized
        && existingNote.title === noteTitleFromPath(normalized)) {
        return { note: existingNote };
      }

      const [operations, baselines, manifests] = await Promise.all([
        database.remotePathOperations.where('repositoryId').equals(repositoryId).toArray(),
        database.remoteFiles.where('repositoryId').equals(repositoryId).toArray(),
        database.remoteManifests.where('repositoryId').equals(repositoryId).toArray(),
      ]);
      const operation = operations.find(item => item.currentPath === normalized);
      const sourcePath = operation?.sourcePath ?? normalized;
      const baseline = baselines.find(item => item.path === sourcePath)
        ?? (existing ? baselines.find(item => item.documentId === existing.id) : undefined);
      const manifestFile = manifests
        .flatMap(manifest => manifest.files)
        .find(file => file.path === sourcePath);
      const baseSha = existing?.baseSha ?? baseline?.sha ?? operation?.sha ?? manifestFile?.sha;
      const baseMode = existing?.baseMode ?? baseline?.mode ?? operation?.mode ?? manifestFile?.mode;
      const now = Date.now();
      const note: DocumentRecord = {
        id: existingNote?.id ?? makeId(),
        repositoryId,
        title: noteTitleFromPath(normalized),
        path: normalized,
        content,
        ...(baseSha ? { baseSha } : {}),
        ...(baseMode ? { baseMode } : {}),
        syncState: existing?.syncState === 'conflict' ? 'conflict' : baseSha ? 'dirty' : 'local',
        createdAt: existing?.createdAt ?? node.createdAt,
        updatedAt: Math.max(now, (existing?.updatedAt ?? 0) + 1),
      };
      if (existingBinary) await database.binaryDocuments.delete(existingBinary.id);
      if (existingNote) await database.notes.put(note);
      else await database.notes.add(note);
      await database.fileNodes.put({ ...node, documentId: note.id, updatedAt: note.updatedAt });
      if (baseSha && baseMode) {
        await database.remoteFiles.put({
          id: baseline?.id ?? `${repositoryId}:${sourcePath}`,
          repositoryId,
          path: baseline?.path ?? sourcePath,
          sha: baseSha,
          mode: baseMode,
          documentId: note.id,
          kind: 'note',
        });
      }
      if (operation) await database.remotePathOperations.delete(operation.id);
      await indexWorkspaceMarkdownNote(note);
      return {
        note,
        ...(existingBinary ? { replacedBinaryId: existingBinary.id } : {}),
      };
    });
  }

  async registerDocument(repositoryId: string, documentId: string, path: string): Promise<WorkspaceFileNode> {
    const normalized = normalizeWorkspacePath(path);
    if (!normalized) throw new Error('A document path is required.');
    return database.transaction('rw', database.fileNodes, database.notes, database.remotePathOperations, async () => {
      const note = await database.notes.get(documentId);
      if (!note || note.repositoryId !== repositoryId) throw new Error(`Document not found in workspace: ${documentId}`);
      const nodes = await database.fileNodes.where('repositoryId').equals(repositoryId).toArray();
      const parent = parentWorkspacePath(normalized);
      assertParentFolder(nodes, parent);
      assertNoSiblingNameCollision(
        nodes, parent, workspacePathName(normalized),
        new Set(nodes.filter(node => node.documentId === documentId).map(node => node.id)),
      );
      await assertNoPendingRemoteDeletion(repositoryId, [normalized]);
      const existing = nodes.find(node => node.documentId === documentId);
      if (existing && existing.path !== normalized) await database.fileNodes.delete(existing.id);
      const now = Date.now();
      const node: WorkspaceFileNode = {
        id: existing?.id ?? makeId(), repositoryId, path: normalized, parentPath: parent,
        name: workspacePathName(normalized), kind: 'file', documentId,
        createdAt: existing?.createdAt ?? now, updatedAt: now,
      };
      await database.fileNodes.put(node);
      note.path = normalized;
      note.title = noteTitleFromPath(normalized);
      note.syncState = 'local';
      note.updatedAt = now;
      await database.notes.put(note);
      return node;
    });
  }

  async rename(repositoryId: string, path: string, name: string): Promise<WorkspaceRelocationResult> {
    const normalized = normalizeWorkspacePath(path);
    const safeName = validateWorkspaceName(name);
    const parent = parentWorkspacePath(normalized);
    return this.relocate(repositoryId, normalized, nextPath(parent, safeName));
  }

  async move(repositoryId: string, path: string, targetParentPath: string): Promise<WorkspaceRelocationResult> {
    const normalized = normalizeWorkspacePath(path);
    const targetParent = normalizeWorkspacePath(targetParentPath);
    const node = await database.fileNodes.where('[repositoryId+path]').equals([repositoryId, normalized]).first();
    if (!node) throw new Error(`Path not found: ${normalized}`);
    if (node.kind === 'folder' && (targetParent === normalized || targetParent.startsWith(`${normalized}/`))) {
      throw new Error('A folder cannot be moved into itself or one of its descendants.');
    }
    return this.relocate(repositoryId, normalized, nextPath(targetParent, node.name));
  }

  async remove(repositoryId: string, path: string): Promise<void> {
    const normalized = normalizeWorkspacePath(path);
    const removedMarkdownPaths: string[] = [];
    await database.transaction('rw', [
      database.fileNodes, database.notes, database.binaryDocuments, database.noteAttachments,
      database.remoteManifests, database.remotePathOperations,
    ], async () => {
        const nodes = await database.fileNodes.where('repositoryId').equals(repositoryId).toArray();
        const target = nodes.find(node => node.path === normalized);
        if (!target) return;
        const removed = nodes.filter(node => node.path === normalized || node.path.startsWith(`${normalized}/`));
        removedMarkdownPaths.push(...removed.filter(node => node.kind === 'file' && ['.md', '.markdown', '.mdown', '.mkd'].some(extension => node.path.toLowerCase().endsWith(extension))).map(node => node.path));
        const [operations, manifests] = await Promise.all([
          database.remotePathOperations.where('repositoryId').equals(repositoryId).toArray(),
          database.remoteManifests.where('repositoryId').equals(repositoryId).toArray(),
        ]);
        const manifestFiles = new Map((manifests.find(item => item.repositoryId === repositoryId)?.files ?? [])
          .map(file => [file.path, file] as const));
        const operationByCurrentPath = new Map(operations
          .filter(operation => operation.currentPath !== null)
          .map(operation => [operation.currentPath!, operation] as const));

        for (const node of removed) {
          if (node.kind !== 'file' || node.documentId) continue;
          const existing = operationByCurrentPath.get(node.path);
          const sourceOperation = existing ?? (() => {
            const file = manifestFiles.get(node.path);
            if (!file) throw new Error(`Remote-only file "${node.path}" has no matching branch manifest baseline.`);
            return createRemotePathOperation(repositoryId, file, node.path);
          })();
          await database.remotePathOperations.put(deleteRemotePathOperation(sourceOperation));
        }

        const documentIds = removed.flatMap(node => node.documentId ? [node.documentId] : []);
        await database.fileNodes.bulkDelete(removed.map(node => node.id));
        await database.notes.bulkDelete(documentIds);
        await database.binaryDocuments.bulkDelete(documentIds);
        if (documentIds.length) {
          const attachmentIds = await database.noteAttachments.where('noteId').anyOf(documentIds).primaryKeys();
          await database.noteAttachments.bulkDelete(attachmentIds);
        }
      },
    );
    for (const markdownPath of removedMarkdownPaths) {
      await removeWorkspaceMarkdownIndexNote(repositoryId, markdownPath);
    }
  }

  async captureDeletionSnapshot(repositoryId: string, path: string): Promise<WorkspaceDeletionSnapshot> {
    const normalized = normalizeWorkspacePath(path);
    const within = (value: string | null) => value !== null && (value === normalized || value.startsWith(`${normalized}/`));
    const nodes = (await database.fileNodes.where('repositoryId').equals(repositoryId).toArray())
      .filter(node => within(node.path));
    const documentIds = nodes.flatMap(node => node.documentId ? [node.documentId] : []);
    const [notes, binaries, attachments, operations] = await Promise.all([
      documentIds.length ? database.notes.where('id').anyOf(documentIds).toArray() : Promise.resolve([]),
      documentIds.length ? database.binaryDocuments.where('id').anyOf(documentIds).toArray() : Promise.resolve([]),
      documentIds.length ? database.noteAttachments.where('noteId').anyOf(documentIds).toArray() : Promise.resolve([]),
      database.remotePathOperations.where('repositoryId').equals(repositoryId).toArray(),
    ]);
    return {
      repositoryId, path: normalized, nodes, notes, binaries, attachments,
      remotePathOperations: operations.filter(op => within(op.sourcePath) || within(op.currentPath)),
    };
  }

  async restoreDeletionSnapshot(snapshot: WorkspaceDeletionSnapshot): Promise<void> {
    await this.restoreDeletionSnapshots([snapshot]);
  }

  /** Atomic group undo: every path is checked before any record returns. */
  async restoreDeletionSnapshots(snapshots: WorkspaceDeletionSnapshot[]): Promise<void> {
    if (snapshots.length === 0) return;
    const repositoryId = snapshots[0].repositoryId;
    if (snapshots.some(snapshot => snapshot.repositoryId !== repositoryId)) {
      throw new Error('Не вдалося скасувати видалення: знімки належать різним робочим просторам.');
    }
    const withinAny = (value: string | null) => value !== null && snapshots.some(snapshot =>
      value === snapshot.path || value.startsWith(`${snapshot.path}/`));
    await database.transaction('rw', [
      database.fileNodes, database.notes, database.binaryDocuments,
      database.noteAttachments, database.remotePathOperations,
    ], async () => {
      const existing = await database.fileNodes.where('repositoryId').equals(repositoryId).toArray();
      for (const snapshot of snapshots) {
        const root = snapshot.nodes.find(node => node.path === snapshot.path);
        const occupied = existing.some(node =>
          node.path === snapshot.path || node.path.startsWith(`${snapshot.path}/`));
        if (occupied || (root && siblingNameCollision(existing, root.parentPath, root.name))) {
          throw new Error(`Не вдалося скасувати видалення: шлях «${snapshot.path}» уже зайнято. Жоден елемент групи не відновлено.`);
        }
      }
      const operations = await database.remotePathOperations.where('repositoryId').equals(repositoryId).toArray();
      const snapshotOperationIds = new Set(snapshots.flatMap(snapshot =>
        snapshot.remotePathOperations.map(op => op.id)));
      await database.remotePathOperations.bulkDelete(
        operations.filter(op => (withinAny(op.sourcePath) || withinAny(op.currentPath))
          && !snapshotOperationIds.has(op.id)).map(op => op.id),
      );
      const remotePathOperations = snapshots.flatMap(snapshot => snapshot.remotePathOperations);
      const notes = snapshots.flatMap(snapshot => snapshot.notes);
      const binaries = snapshots.flatMap(snapshot => snapshot.binaries);
      const attachments = snapshots.flatMap(snapshot => snapshot.attachments);
      const nodes = snapshots.flatMap(snapshot => snapshot.nodes);
      if (remotePathOperations.length) await database.remotePathOperations.bulkPut(remotePathOperations);
      if (notes.length) await database.notes.bulkPut(notes);
      if (binaries.length) await database.binaryDocuments.bulkPut(binaries);
      if (attachments.length) await database.noteAttachments.bulkPut(attachments);
      if (nodes.length) await database.fileNodes.bulkPut(nodes);
    });
    for (const note of snapshots.flatMap(snapshot => snapshot.notes)) {
      if (note.path && /\.(?:md|markdown|mdown|mkd)$/i.test(note.path)) await indexWorkspaceMarkdownNote(note);
    }
  }

  private async relocate(repositoryId: string, oldPath: string, newPath: string): Promise<WorkspaceRelocationResult> {
    const normalizedNew = normalizeWorkspacePath(newPath);
    if (!normalizedNew) throw new Error('A destination path is required.');
    const changedNotes: Array<{ note: DocumentRecord; previousPath: string }> = [];
    const movedRemoteMarkdownPaths: Array<{ previousPath: string; nextPath: string }> = [];
    let relocationPathChanges: ReadonlyMap<string, string> = new Map();
    await database.transaction(
      'rw', [
        database.fileNodes, database.notes, database.binaryDocuments,
        database.remoteFiles, database.remoteManifests, database.remotePathOperations,
        database.workspaceLinkIndex, database.workspaceLinkDependencies, database.workspaceLinkIndexVersions,
      ],
      async () => {
      const nodes = await database.fileNodes.where('repositoryId').equals(repositoryId).toArray();
      const source = nodes.find(node => node.path === oldPath);
      if (!source) throw new Error(`Path not found: ${oldPath}`);
      if (normalizedNew === oldPath) return;
      const targetParent = parentWorkspacePath(normalizedNew);
      assertParentFolder(nodes, targetParent);
      const moving = nodes.filter(node => node.path === oldPath || node.path.startsWith(`${oldPath}/`));
      const movingIds = new Set(moving.map(node => node.id));
      const destinationPaths = new Set(moving.map(node => normalizedNew + node.path.slice(oldPath.length)));
      await assertNoPendingRemoteDeletion(repositoryId, destinationPaths);
      assertNoSiblingNameCollision(nodes, targetParent, workspacePathName(normalizedNew), movingIds);
      if (nodes.some(node => !movingIds.has(node.id) && destinationPaths.has(node.path))) {
        throw new Error(`«${normalizedNew}» вже існує. Виберіть іншу назву або папку.`);
      }
      if (source.kind === 'folder' && (normalizedNew === oldPath || normalizedNew.startsWith(`${oldPath}/`))) {
        throw new Error('A folder cannot be moved into itself or one of its descendants.');
      }
      const now = Date.now();
      const pathChanges = new Map(moving.map(node => [
        node.path,
        normalizedNew + node.path.slice(oldPath.length),
      ]));
      relocationPathChanges = pathChanges;
      movedRemoteMarkdownPaths.push(...moving
        .filter(node => node.kind === 'file' && !node.documentId
          && ['.md', '.markdown', '.mdown', '.mkd'].some(extension => node.path.toLowerCase().endsWith(extension)))
        .map(node => ({ previousPath: node.path, nextPath: pathChanges.get(node.path)! })));
      const existingPaths = new Set(nodes.map(node => node.path));
      const [pathOperations, manifests] = await Promise.all([
        database.remotePathOperations.where('repositoryId').equals(repositoryId).toArray(),
        database.remoteManifests.where('repositoryId').equals(repositoryId).toArray(),
      ]);
      const manifestFiles = new Map((manifests.find(item => item.repositoryId === repositoryId)?.files ?? [])
        .map(file => [file.path, file] as const));
      const operationByCurrentPath = new Map(pathOperations
        .filter(operation => operation.currentPath !== null)
        .map(operation => [operation.currentPath!, operation] as const));

      // Record remote-only path changes in the same transaction as the VFS move.
      // Source path and blob metadata remain immutable across repeated moves.
      for (const node of moving) {
        if (node.kind !== 'file' || node.documentId) continue;
        const destinationPath = pathChanges.get(node.path)!;
        const existingOperation = operationByCurrentPath.get(node.path);
        if (existingOperation) {
          const nextOperation = moveRemotePathOperation(existingOperation, destinationPath, now);
          if (nextOperation) await database.remotePathOperations.put(nextOperation);
          else await database.remotePathOperations.delete(existingOperation.id);
          continue;
        }
        const manifestFile = manifestFiles.get(node.path);
        if (!manifestFile) throw new Error(`Remote-only file "${node.path}" has no matching branch manifest baseline.`);
        await database.remotePathOperations.put(createRemotePathOperation(repositoryId, manifestFile, destinationPath, now));
      }

      const branch = await resolveWorkspaceLinkIndexBranch(repositoryId);
      // Verify/repair the local index (legacy backfill included) in its own
      // readwrite transaction before candidate selection. GitHub workspaces
      // verify against the branch manifest HEAD in the move preparation.
      if (repositoryId === 'local-workspace') {
        await ensureLocalWorkspaceMarkdownIndex(repositoryId);
      } else {
        const indexVersion = await getWorkspaceMarkdownIndexVersion(repositoryId, branch);
        if (indexVersion?.status !== 'ready') {
          const existingNotes = await database.notes.where('repositoryId').equals(repositoryId).toArray();
          await rebuildWorkspaceMarkdownIndex(
            repositoryId, branch,
            existingNotes.flatMap(note => note.path && /\.(?:md|markdown|mdown|mkd)$/i.test(note.path)
              ? [{ path: note.path, content: note.content, sourceVersion: '' }] : []),
            'local-backfill',
          );
        }
      }
      const movedMarkdownPaths = new Set(moving
        .filter(node => node.kind === 'file' && /\.(?:md|markdown|mdown|mkd)$/i.test(node.path))
        .map(node => node.path));
      const candidatePaths = await findIndexedWorkspaceMarkdownDependents(
        repositoryId, branch, pathChanges, movedMarkdownPaths,
      );
      const movedMaterializedMarkdownPaths = moving
        .filter(node => node.kind === 'file' && Boolean(node.documentId)
          && /\.(?:md|markdown|mdown|mkd)$/i.test(node.path))
        .map(node => node.path);
      const notePathsToUpdate = new Set([...candidatePaths, ...movedMaterializedMarkdownPaths]);
      const candidateNotes = (await Promise.all([...notePathsToUpdate].map(path =>
        database.notes.where('[repositoryId+path]').equals([repositoryId, path]).first(),
      ))).filter((note): note is DocumentRecord => Boolean(note));

      const baselinePathByDocumentId = new Map(
        (await database.remoteFiles.where('repositoryId').equals(repositoryId).toArray())
          .flatMap(file => file.documentId ? [[file.documentId, file.path] as const] : []),
      );
      for (const note of candidateNotes) {
        if (!note.path) continue;
        const previousPath = note.path;
        const updatedPath = pathChanges.get(note.path) ?? note.path;
        const updatedContent = rewriteWorkspaceMarkdownLinks(
          note.content, note.path, updatedPath, pathChanges, existingPaths,
        );
        if (updatedPath !== note.path || updatedContent !== note.content) {
          if (note.syncState !== 'conflict') {
            const baselinePath = baselinePathByDocumentId.get(note.id);
            if (updatedContent !== note.content || (baselinePath && updatedPath !== baselinePath)) {
              note.syncState = note.baseSha ? 'dirty' : 'local';
            } else if (baselinePath && updatedPath === baselinePath && note.syncState === 'clean') {
              note.syncState = 'clean';
            }
          }
          note.path = updatedPath;
          note.title = noteTitleFromPath(updatedPath);
          note.content = updatedContent;
          note.updatedAt = now;
          await database.notes.put(note);
          changedNotes.push({ note: { ...note }, previousPath });
        }
      }

      for (const node of moving) {
        const updatedPath = pathChanges.get(node.path)!;
        node.path = updatedPath;
        node.parentPath = parentWorkspacePath(updatedPath);
        node.name = workspacePathName(updatedPath);
        node.updatedAt = now;
        await database.fileNodes.put(node);
        if (node.documentId) {
          const binaryDocument = await database.binaryDocuments.get(node.documentId);
          if (binaryDocument) {
            binaryDocument.path = updatedPath;
            binaryDocument.title = workspacePathName(updatedPath);
            if (binaryDocument.syncState !== 'conflict') {
              const baselinePath = baselinePathByDocumentId.get(binaryDocument.id);
              if (baselinePath && updatedPath !== baselinePath) {
                binaryDocument.syncState = binaryDocument.baseSha ? 'dirty' : 'local';
              }
            }
            binaryDocument.updatedAt = now;
            await database.binaryDocuments.put(binaryDocument);
          }
        }
      }

      // Index maintenance is part of the same transaction as the VFS move:
      // an interruption must not leave moved files with a stale index.
      for (const moved of movedRemoteMarkdownPaths) {
        await relocateWorkspaceMarkdownIndexDocument(
          repositoryId, branch, moved.previousPath, moved.nextPath, relocationPathChanges,
        );
      }
      let indexChanged = movedRemoteMarkdownPaths.length > 0;
      for (const { note, previousPath } of changedNotes) {
        if (previousPath !== note.path) {
          indexChanged = await removeWorkspaceMarkdownIndexNote(
            repositoryId, previousPath, { suppressGeneration: true },
          ) || indexChanged;
        }
        indexChanged = await indexWorkspaceMarkdownNote(
          note, { suppressGeneration: true },
        ) || indexChanged;
      }
      // One logical transaction, one generation increment.
      if (indexChanged) await bumpWorkspaceLinkIndexGeneration(repositoryId, branch);
    });
    return { updatedNotePaths: [...new Set(changedNotes.map(({ note }) => note.path).filter((path): path is string => Boolean(path)))] };
  }
}

export const workspaceFileSystem = new LocalWorkspaceFileSystem();


export interface RemoteWorkspaceRefreshResult {
  added: number;
  updated: number;
  deleted: number;
  conflicts: number;
  updatedDocumentIds: string[];
  removedDocumentIds: string[];
}

/**
 * Applies only remote changes that do not overlap local Working Tree changes.
 * Conflicting paths are marked locally and left untouched for explicit resolution.
 */
export async function applyRemoteWorkspaceRefresh(
  repositoryId: string,
  files: RemoteWorkspaceImportFile[],
  conflictingPaths: ReadonlySet<string>,
): Promise<RemoteWorkspaceRefreshResult> {
  if (!repositoryId.trim()) throw new Error('A repository ID is required.');
  const remoteByPath = new Map<string, RemoteWorkspaceImportFile>();
  for (const file of files) {
    const normalized = normalizeWorkspacePath(file.path);
    if (!isSafeLegacyWorkspacePath(file.path)) {
      throw new Error(`Unsafe repository path: ${file.path}`);
    }
    if (!file.sha.trim()) throw new Error(`Missing remote blob SHA for "${normalized}".`);
    if (remoteByPath.has(normalized)) throw new Error(`Duplicate repository path: ${normalized}`);
    remoteByPath.set(normalized, file);
  }
  for (const path of remoteByPath.keys()) {
    const segments = path.split('/');
    for (let index = 1; index < segments.length; index += 1) {
      const parent = segments.slice(0, index).join('/');
      if (remoteByPath.has(parent)) throw new Error(`A file cannot also be a parent folder: ${parent}`);
    }
  }

  const result: RemoteWorkspaceRefreshResult = {
    added: 0, updated: 0, deleted: 0, conflicts: 0, updatedDocumentIds: [], removedDocumentIds: [],
  };
  const removedMarkdownPaths: string[] = [];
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
      const baselineByPath = new Map(baseline.map(file => [file.path, file]));
      const nodeByDocumentId = new Map(nodes.filter(node => node.documentId).map(node => [node.documentId!, node]));
      const nodeByPath = new Map(nodes.map(node => [node.path, node]));
      const noteById = new Map(notes.map(note => [note.id, note]));
      const binaryById = new Map(binaries.map(document => [document.id, document]));
      const folderByPath = new Map(nodes.filter(node => node.kind === 'folder').map(node => [node.path, node]));
      const nextBaseline = new Map(baselineByPath);

      const ensureParentFolders = async (path: string) => {
        const segments = path.split('/');
        let parentPath = '';
        for (const segment of segments.slice(0, -1)) {
          const folderPath = parentPath ? `${parentPath}/${segment}` : segment;
          const existing = nodeByPath.get(folderPath);
          if (existing && existing.kind !== 'folder') throw new Error(`Remote file path conflicts with a local file: ${folderPath}`);
          if (!folderByPath.has(folderPath)) {
            const folder: WorkspaceFileNode = {
              id: makeId(), repositoryId, path: folderPath, parentPath, name: segment,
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

      const markConflict = async (documentId: string | undefined) => {
        result.conflicts += 1;
        if (!documentId) return;
        const note = noteById.get(documentId);
        if (note) {
          if (note.syncState !== 'conflict') {
            note.syncState = 'conflict';
            note.updatedAt = now;
            await database.notes.put(note);
          }
          result.updatedDocumentIds.push(note.id);
          return;
        }
        const binary = binaryById.get(documentId);
        if (binary) {
          if (binary.syncState !== 'conflict') {
            binary.syncState = 'conflict';
            binary.updatedAt = now;
            await database.binaryDocuments.put(binary);
          }
          result.updatedDocumentIds.push(binary.id);
        }
      };

      const removeDocument = async (documentId: string) => {
        result.removedDocumentIds.push(documentId);
        if (noteById.has(documentId)) {
          const removedNote = noteById.get(documentId)!;
          if (removedNote.path) removedMarkdownPaths.push(removedNote.path);
          await database.notes.delete(documentId);
          const attachmentIds = await database.noteAttachments.where('noteId').equals(documentId).primaryKeys();
          if (attachmentIds.length) await database.noteAttachments.bulkDelete(attachmentIds);
          noteById.delete(documentId);
        }
        if (binaryById.has(documentId)) {
          await database.binaryDocuments.delete(documentId);
          binaryById.delete(documentId);
        }
        const node = nodeByDocumentId.get(documentId);
        if (node) {
          await database.fileNodes.delete(node.id);
          nodeByPath.delete(node.path);
          nodeByDocumentId.delete(documentId);
        }
      };

      for (const original of baseline) {
        const remote = remoteByPath.get(original.path);
        const note = noteById.get(original.documentId);
        const binary = binaryById.get(original.documentId);
        const document = note ?? binary;
        if (!remote) {
          if (!document) {
            // Both sides deleted the same file. The desired state already matches GitHub.
            nextBaseline.delete(original.path);
            result.deleted += 1;
            continue;
          }
          if (conflictingPaths.has(original.path) || document.path !== original.path) {
            await markConflict(original.documentId);
            continue;
          }
          await removeDocument(original.documentId);
          nextBaseline.delete(original.path);
          result.deleted += 1;
          continue;
        }
        if (remote.sha === original.sha && remote.mode === original.mode) continue;
        if (conflictingPaths.has(original.path) || !document || document.path !== original.path) {
          await markConflict(original.documentId);
          continue;
        }
        if ((remote.kind === 'note') !== Boolean(note)) {
          await markConflict(original.documentId);
          continue;
        }
        if (note && remote.kind === 'note') {
          note.content = remote.content;
          note.baseSha = remote.sha;
          note.baseMode = remote.mode;
          note.syncState = 'clean';
          note.updatedAt = now;
          await database.notes.put(note);
        } else if (binary && remote.kind === 'binary') {
          binary.content = remote.content;
          binary.mediaType = remote.content.type || remote.mediaType;
          binary.size = remote.content.size;
          binary.baseSha = remote.sha;
          binary.baseMode = remote.mode;
          binary.syncState = 'clean';
          binary.updatedAt = now;
          await database.binaryDocuments.put(binary);
        }
        nextBaseline.set(original.path, { ...original, sha: remote.sha, mode: remote.mode });
        result.updated += 1;
        result.updatedDocumentIds.push(original.documentId);
      }

      for (const remote of files) {
        if (baselineByPath.has(remote.path)) continue;
        const existingNode = nodeByPath.get(remote.path);
        if (existingNode) {
          if (!existingNode.documentId) continue;
          if (conflictingPaths.has(remote.path)) {
            await markConflict(existingNode.documentId);
            continue;
          }
          throw new Error(`Файл «${remote.path}» уже існує локально. Оберіть іншу назву.`);
        }
        const parentPath = await ensureParentFolders(remote.path);
        const id = makeId();
        const name = workspacePathName(remote.path);
        const node: WorkspaceFileNode = {
          id: makeId(), repositoryId, path: remote.path, parentPath, name, kind: 'file',
          documentId: id, createdAt: now, updatedAt: now,
        };
        if (remote.kind === 'note') {
          const note: DocumentRecord = {
            id, repositoryId, title: name.replace(/\\.(md|markdown|mdown|mkd)$/i, '') || name,
            path: remote.path, content: remote.content, baseSha: remote.sha, baseMode: remote.mode,
            syncState: 'clean', createdAt: now, updatedAt: now,
          };
          await database.notes.add(note);
          noteById.set(id, note);
        } else {
          const binary: BinaryDocumentRecord = {
            id, repositoryId, title: name, path: remote.path, content: remote.content,
            mediaType: remote.content.type || remote.mediaType, size: remote.content.size,
            baseSha: remote.sha, baseMode: remote.mode, syncState: 'clean', createdAt: now, updatedAt: now,
          };
          await database.binaryDocuments.add(binary);
          binaryById.set(id, binary);
        }
        await database.fileNodes.add(node);
        nodeByPath.set(remote.path, node);
        nodeByDocumentId.set(id, node);
        nextBaseline.set(remote.path, {
          id: `${repositoryId}:${remote.path}`, repositoryId, path: remote.path,
          sha: remote.sha, mode: remote.mode, documentId: id, kind: remote.kind,
        });
        result.added += 1;
        result.updatedDocumentIds.push(id);
      }

      const removedBaselineIds = baseline.filter(file => !nextBaseline.has(file.path)).map(file => file.id);
      if (removedBaselineIds.length) await database.remoteFiles.bulkDelete(removedBaselineIds);
      const updatedBaseline = [...nextBaseline.values()];
      if (updatedBaseline.length) await database.remoteFiles.bulkPut(updatedBaseline);
    },
  );
  for (const path of removedMarkdownPaths) await removeWorkspaceMarkdownIndexNote(repositoryId, path);
  for (const documentId of result.updatedDocumentIds) {
    const note = await database.notes.get(documentId);
    if (note) await indexWorkspaceMarkdownNote(note);
  }
  return result;
}

export interface RemoteWorkspaceChangeSet {
  /** New remote files projected as remote-only nodes; bodies stay lazy. */
  added: RemoteManifestFile[];
  /** Downloaded bodies only for clean materialized files changed remotely. */
  updated: RemoteWorkspaceImportFile[];
  /** Remote deletions that do not overlap local changes. */
  deletedPaths: string[];
  /** Remote renames/moves of materialized documents; identity is preserved. */
  moves?: Array<{ previousPath: string; file: RemoteManifestFile; downloaded?: RemoteWorkspaceImportFile | null }>;
  conflictingPaths: ReadonlySet<string>;
}

/**
 * Applies one inspected remote change set without downloading or materializing
 * the whole repository. Added files remain remote-only; conflicting local
 * documents are marked and left untouched.
 */
export async function applyRemoteWorkspaceChanges(
  repositoryId: string,
  changes: RemoteWorkspaceChangeSet,
): Promise<RemoteWorkspaceRefreshResult> {
  if (!repositoryId.trim()) throw new Error('A repository ID is required.');
  const validatePath = (path: string) => {
    const normalized = normalizeWorkspacePath(path);
    if (!isSafeLegacyWorkspacePath(path)) {
      throw new Error(`Unsafe repository path: ${path}`);
    }
    return normalized;
  };
  for (const file of [...changes.added, ...changes.updated]) {
    validatePath(file.path);
    if (!file.sha.trim()) throw new Error(`Missing remote blob SHA for "${file.path}".`);
  }
  for (const path of changes.deletedPaths) validatePath(path);
  for (const move of changes.moves ?? []) { validatePath(move.previousPath); validatePath(move.file.path); }

  const result: RemoteWorkspaceRefreshResult = {
    added: 0, updated: 0, deleted: 0, conflicts: 0, updatedDocumentIds: [], removedDocumentIds: [],
  };
  const removedMarkdownPaths: string[] = [];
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
      const baselineByPath = new Map(baseline.map(file => [file.path, file]));
      const nodeByPath = new Map(nodes.map(node => [node.path, node]));
      const nodeByDocumentId = new Map(nodes.filter(node => node.documentId).map(node => [node.documentId!, node]));
      const noteById = new Map(notes.map(note => [note.id, note]));
      const binaryById = new Map(binaries.map(document => [document.id, document]));

      const ensureParentFolders = async (path: string) => {
        const segments = path.split('/');
        let parentPath = '';
        for (const segment of segments.slice(0, -1)) {
          const folderPath = parentPath ? `${parentPath}/${segment}` : segment;
          const existing = nodeByPath.get(folderPath);
          if (existing && existing.kind !== 'folder') {
            throw new Error(`Remote file path conflicts with a local file: ${folderPath}`);
          }
          if (!existing) {
            const folder: WorkspaceFileNode = {
              id: makeId(), repositoryId, path: folderPath, parentPath, name: segment,
              kind: 'folder', createdAt: now, updatedAt: now,
            };
            await database.fileNodes.add(folder);
            nodeByPath.set(folderPath, folder);
          }
          parentPath = folderPath;
        }
        return parentPath;
      };
      const markConflict = async (documentId: string | undefined) => {
        result.conflicts += 1;
        if (!documentId) return;
        const note = noteById.get(documentId);
        if (note) {
          if (note.syncState !== 'conflict') {
            note.syncState = 'conflict';
            note.updatedAt = now;
            await database.notes.put(note);
          }
          result.updatedDocumentIds.push(note.id);
          return;
        }
        const binary = binaryById.get(documentId);
        if (binary) {
          if (binary.syncState !== 'conflict') {
            binary.syncState = 'conflict';
            binary.updatedAt = now;
            await database.binaryDocuments.put(binary);
          }
          result.updatedDocumentIds.push(binary.id);
        }
      };
      const removeDocument = async (documentId: string) => {
        result.removedDocumentIds.push(documentId);
        const note = noteById.get(documentId);
        if (note) {
          if (note.path) removedMarkdownPaths.push(note.path);
          await database.notes.delete(documentId);
          const attachmentIds = await database.noteAttachments.where('noteId').equals(documentId).primaryKeys();
          if (attachmentIds.length) await database.noteAttachments.bulkDelete(attachmentIds);
          noteById.delete(documentId);
        }
        if (binaryById.has(documentId)) {
          await database.binaryDocuments.delete(documentId);
          binaryById.delete(documentId);
        }
        const node = nodeByDocumentId.get(documentId);
        if (node) {
          await database.fileNodes.delete(node.id);
          nodeByPath.delete(node.path);
          nodeByDocumentId.delete(documentId);
        }
      };

      for (const path of changes.conflictingPaths) {
        const documentId = baselineByPath.get(path)?.documentId ?? nodeByPath.get(path)?.documentId;
        await markConflict(documentId);
      }

      for (const remote of changes.updated) {
        const original = baselineByPath.get(remote.path);
        const note = original ? noteById.get(original.documentId) : undefined;
        const binary = original ? binaryById.get(original.documentId) : undefined;
        const document = note ?? binary;
        if (!original || !document || document.path !== remote.path || (remote.kind === 'note') !== Boolean(note)) {
          await markConflict(original?.documentId ?? nodeByPath.get(remote.path)?.documentId);
          continue;
        }
        if (note && remote.kind === 'note') {
          note.content = remote.content;
          note.baseSha = remote.sha;
          note.baseMode = remote.mode;
          note.syncState = 'clean';
          note.updatedAt = now;
          await database.notes.put(note);
        } else if (binary && remote.kind === 'binary') {
          binary.content = remote.content;
          binary.mediaType = remote.content.type || remote.mediaType;
          binary.size = remote.content.size;
          binary.baseSha = remote.sha;
          binary.baseMode = remote.mode;
          binary.syncState = 'clean';
          binary.updatedAt = now;
          await database.binaryDocuments.put(binary);
        }
        await database.remoteFiles.put({ ...original, sha: remote.sha, mode: remote.mode });
        result.updated += 1;
        result.updatedDocumentIds.push(original.documentId);
      }


      for (const move of changes.moves ?? []) {
        const original = baselineByPath.get(move.previousPath);
        const note = original ? noteById.get(original.documentId) : undefined;
        const binary = original ? binaryById.get(original.documentId) : undefined;
        const document = note ?? binary;
        if (!original || !document || document.path !== move.previousPath) {
          await markConflict(original?.documentId ?? nodeByPath.get(move.previousPath)?.documentId);
          continue;
        }
        const parentPath = await ensureParentFolders(move.file.path);
        const destinationNode = nodeByPath.get(move.file.path);
        if (destinationNode && destinationNode.documentId !== original.documentId) {
          // Manifest projection created a remote-only node at the destination.
          await database.fileNodes.delete(destinationNode.id);
          nodeByPath.delete(move.file.path);
        }
        const node = nodeByDocumentId.get(original.documentId);
        if (node) {
          nodeByPath.delete(node.path);
          node.path = move.file.path;
          node.parentPath = parentPath;
          node.name = workspacePathName(move.file.path);
          node.updatedAt = now;
          await database.fileNodes.put(node);
          nodeByPath.set(node.path, node);
        }
        if (note) {
          removedMarkdownPaths.push(move.previousPath);
          note.path = move.file.path;
          note.title = workspacePathName(move.file.path).replace(/\.(md|markdown|mdown|mkd)$/i, '') || workspacePathName(move.file.path);
          if (move.downloaded?.kind === 'note') note.content = move.downloaded.content;
          note.baseSha = move.file.sha;
          note.baseMode = move.file.mode;
          note.syncState = 'clean';
          note.updatedAt = now;
          await database.notes.put(note);
        } else if (binary) {
          binary.path = move.file.path;
          binary.title = workspacePathName(move.file.path);
          if (move.downloaded?.kind === 'binary') {
            binary.content = move.downloaded.content;
            binary.mediaType = move.downloaded.content.type || move.downloaded.mediaType;
            binary.size = move.downloaded.content.size;
          }
          binary.baseSha = move.file.sha;
          binary.baseMode = move.file.mode;
          binary.syncState = 'clean';
          binary.updatedAt = now;
          await database.binaryDocuments.put(binary);
        }
        await database.remoteFiles.delete(original.id);
        await database.remoteFiles.put({
          ...original,
          id: `${repositoryId}:${move.file.path}`,
          path: move.file.path,
          sha: move.file.sha,
          mode: move.file.mode,
        });
        baselineByPath.delete(move.previousPath);
        result.updated += 1;
        result.updatedDocumentIds.push(original.documentId);
      }

      for (const path of changes.deletedPaths) {
        const original = baselineByPath.get(path);
        if (original) {
          const document = noteById.get(original.documentId) ?? binaryById.get(original.documentId);
          if (document && document.path !== path) {
            await markConflict(original.documentId);
            continue;
          }
          if (document) await removeDocument(original.documentId);
          await database.remoteFiles.delete(original.id);
          result.deleted += 1;
          continue;
        }
        const node = nodeByPath.get(path);
        if (node?.kind === 'file' && !node.documentId) {
          await database.fileNodes.delete(node.id);
          nodeByPath.delete(path);
          result.deleted += 1;
        } else if (node?.documentId) {
          await markConflict(node.documentId);
        } else {
          // Manifest projection may already have removed the remote-only node.
          result.deleted += 1;
        }
      }

      for (const remote of changes.added) {
        const existing = nodeByPath.get(remote.path);
        if (existing) {
          if (existing.kind === 'file' && !existing.documentId) {
            // Manifest projection may already have created this remote-only node.
            result.added += 1;
            continue;
          }
          await markConflict(existing.documentId);
          continue;
        }
        const parentPath = await ensureParentFolders(remote.path);
        const node: WorkspaceFileNode = {
          id: makeId(), repositoryId, path: remote.path, parentPath,
          name: workspacePathName(remote.path), kind: 'file', createdAt: now, updatedAt: now,
        };
        await database.fileNodes.add(node);
        nodeByPath.set(remote.path, node);
        result.added += 1;
      }
    },
  );
  for (const path of removedMarkdownPaths) await removeWorkspaceMarkdownIndexNote(repositoryId, path);
  for (const documentId of result.updatedDocumentIds) {
    const note = await database.notes.get(documentId);
    if (note) await indexWorkspaceMarkdownNote(note);
  }
  return result;
}

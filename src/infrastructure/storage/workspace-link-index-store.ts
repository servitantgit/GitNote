import { database } from './database';
import {
  buildWorkspaceLinkIndex,
  createWorkspaceLinkIndexDocument,
  findWorkspaceLinkDependents,
  relocateWorkspaceLinkIndexDocument,
  type WorkspaceLinkIndexDocument,
} from './workspace-link-index';

export interface WorkspaceMarkdownIndexInput {
  path: string;
  content: string;
  sourceVersion: string;
}

export function workspaceLinkIndexId(repositoryId: string, branch: string, path: string): string {
  return JSON.stringify([repositoryId, branch, path]);
}

export function workspaceLinkIndexVersionId(repositoryId: string, branch: string): string {
  return JSON.stringify([repositoryId, branch]);
}

export async function replaceWorkspaceMarkdownIndexEntry(
  repositoryId: string,
  branch: string,
  input: WorkspaceMarkdownIndexInput,
  existingPaths: ReadonlySet<string>,
): Promise<void> {
  const document = createWorkspaceLinkIndexDocument(
    repositoryId, branch, input.path, input.content, input.sourceVersion, existingPaths,
  );
  const id = workspaceLinkIndexId(repositoryId, branch, input.path);
  await database.transaction('rw', database.workspaceLinkIndex, database.workspaceLinkDependencies, async () => {
    await database.workspaceLinkDependencies
      .where('[repositoryId+branch+sourcePath]').equals([repositoryId, branch, input.path]).delete();
    await database.workspaceLinkIndex.put({ id, ...document, indexedAt: Date.now() });
    const edges = document.targets.map(targetPath => ({
      id: JSON.stringify([repositoryId, branch, targetPath, input.path]),
      repositoryId, branch, targetPath, sourcePath: input.path, sourceVersion: input.sourceVersion,
    }));
    if (edges.length) await database.workspaceLinkDependencies.bulkPut(edges);
  });
}

export async function rebuildWorkspaceMarkdownIndex(
  repositoryId: string,
  branch: string,
  inputs: WorkspaceMarkdownIndexInput[],
  existingPaths: ReadonlySet<string>,
  manifestVersion: string,
): Promise<void> {
  const documents: WorkspaceLinkIndexDocument[] = inputs.map(input =>
    createWorkspaceLinkIndexDocument(
      repositoryId, branch, input.path, input.content, input.sourceVersion, existingPaths,
    ),
  );
  const snapshot = buildWorkspaceLinkIndex(documents);
  const indexRows = snapshot.documents.map(document => ({
    id: workspaceLinkIndexId(repositoryId, branch, document.path),
    ...document,
    indexedAt: Date.now(),
  }));
  const dependencyRows = snapshot.dependencies.map(edge => ({
    id: JSON.stringify([edge.repositoryId, edge.branch, edge.targetPath, edge.sourcePath]),
    ...edge,
  }));
  await database.transaction(
    'rw', database.workspaceLinkIndex, database.workspaceLinkDependencies, database.workspaceLinkIndexVersions,
    async () => {
      await database.workspaceLinkIndex.where('[repositoryId+branch]').equals([repositoryId, branch]).delete();
      await database.workspaceLinkDependencies.where('[repositoryId+branch]').equals([repositoryId, branch]).delete();
      if (indexRows.length) await database.workspaceLinkIndex.bulkPut(indexRows);
      if (dependencyRows.length) await database.workspaceLinkDependencies.bulkPut(dependencyRows);
      await database.workspaceLinkIndexVersions.put({
        id: workspaceLinkIndexVersionId(repositoryId, branch),
        repositoryId, branch, manifestVersion, status: 'ready', updatedAt: Date.now(),
      });
    },
  );
}

export async function getWorkspaceMarkdownIndexVersion(repositoryId: string, branch: string) {
  return database.workspaceLinkIndexVersions.get(workspaceLinkIndexVersionId(repositoryId, branch));
}

export async function findIndexedWorkspaceMarkdownDependents(
  repositoryId: string,
  branch: string,
  pathChanges: ReadonlyMap<string, string>,
  movedMarkdownPaths: ReadonlySet<string> = new Set(),
): Promise<string[]> {
  const [dependencies, movedDocuments] = await Promise.all([
    Promise.all([...pathChanges.keys()].map(targetPath =>
      database.workspaceLinkDependencies
        .where('[repositoryId+branch+targetPath]').equals([repositoryId, branch, targetPath]).toArray(),
    )).then(groups => groups.flat()),
    Promise.all([...movedMarkdownPaths].map(path =>
      database.workspaceLinkIndex.get(workspaceLinkIndexId(repositoryId, branch, path)),
    )),
  ]);
  // A moved Markdown file with no indexed links needs no content read. Missing
  // entries remain conservative candidates until the index can be rebuilt.
  const movedDocumentsWithLinks = new Set([...movedMarkdownPaths].filter((_path, index) =>
    !movedDocuments[index] || movedDocuments[index]!.targets.length > 0,
  ));
  const snapshot = {
    documents: [] as WorkspaceLinkIndexDocument[],
    dependencies,
  };
  return findWorkspaceLinkDependents(
    snapshot, repositoryId, branch, pathChanges, movedDocumentsWithLinks,
  );
}

export async function resolveWorkspaceLinkIndexBranch(repositoryId: string): Promise<string> {
  if (repositoryId === 'local-workspace') return 'local';
  const manifests = await database.remoteManifests.where('repositoryId').equals(repositoryId).toArray();
  return manifests.sort((a, b) => b.capturedAt - a.capturedAt)[0]?.branch ?? 'main';
}

export async function indexWorkspaceMarkdownNote(note: {
  repositoryId: string; path?: string; content: string; updatedAt: number; baseSha?: string;
}): Promise<void> {
  if (!note.path || !/\.(?:md|markdown|mdown|mkd)$/i.test(note.path)) return;
  const branch = await resolveWorkspaceLinkIndexBranch(note.repositoryId);
  const nodes = await database.fileNodes.where('repositoryId').equals(note.repositoryId).toArray();
  const existingPaths = new Set(nodes.map(node => node.path));
  await replaceWorkspaceMarkdownIndexEntry(
    note.repositoryId, branch, {
      path: note.path,
      content: note.content,
      sourceVersion: `${note.updatedAt}:${note.baseSha ?? ''}`,
    }, existingPaths,
  );
}

export async function removeWorkspaceMarkdownIndexNote(repositoryId: string, path: string): Promise<void> {
  const branch = await resolveWorkspaceLinkIndexBranch(repositoryId);
  await database.transaction('rw', database.workspaceLinkIndex, database.workspaceLinkDependencies, async () => {
    await database.workspaceLinkIndex.delete(workspaceLinkIndexId(repositoryId, branch, path));
    await database.workspaceLinkDependencies
      .where('[repositoryId+branch+sourcePath]').equals([repositoryId, branch, path]).delete();
  });
}

export async function ensureLocalWorkspaceMarkdownIndex(
  repositoryId: string,
  notes: Array<{ path?: string; content: string; updatedAt: number; baseSha?: string }>,
  existingPaths: ReadonlySet<string>,
): Promise<string> {
  const branch = await resolveWorkspaceLinkIndexBranch(repositoryId);
  const version = await getWorkspaceMarkdownIndexVersion(repositoryId, branch);
  if (version?.status === 'ready') return branch;
  const inputs = notes.flatMap(note => note.path && /\.(?:md|markdown|mdown|mkd)$/i.test(note.path)
    ? [{ path: note.path, content: note.content, sourceVersion: note.baseSha ?? String(note.updatedAt) }]
    : []);
  const manifestVersion = inputs.map(input => input.sourceVersion).sort().join('|');
  await rebuildWorkspaceMarkdownIndex(repositoryId, branch, inputs, existingPaths, manifestVersion);
  return branch;
}

/** Re-keys a remote-only Markdown source after its VFS path changes, preserving resolved targets. */
export async function relocateWorkspaceMarkdownIndexDocument(
  repositoryId: string,
  branch: string,
  previousPath: string,
  nextPath: string,
  pathChanges: ReadonlyMap<string, string>,
): Promise<void> {
  if (previousPath === nextPath) return;
  const previousId = workspaceLinkIndexId(repositoryId, branch, previousPath);
  const nextId = workspaceLinkIndexId(repositoryId, branch, nextPath);
  await database.transaction('rw', database.workspaceLinkIndex, database.workspaceLinkDependencies, async () => {
    const previous = await database.workspaceLinkIndex.get(previousId);
    if (!previous) return;
    const relocated = relocateWorkspaceLinkIndexDocument(previous, nextPath, pathChanges);
    const targets = relocated.targets;
    await database.workspaceLinkDependencies
      .where('[repositoryId+branch+sourcePath]').equals([repositoryId, branch, previousPath]).delete();
    await database.workspaceLinkIndex.delete(previousId);
    await database.workspaceLinkIndex.put({
      ...previous, id: nextId, path: nextPath, targets, indexedAt: Date.now(),
    });
    const edges = targets.map(targetPath => ({
      id: JSON.stringify([repositoryId, branch, targetPath, nextPath]),
      repositoryId, branch, targetPath, sourcePath: nextPath, sourceVersion: previous.sourceVersion,
    }));
    if (edges.length) await database.workspaceLinkDependencies.bulkPut(edges);
  });
}

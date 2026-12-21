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
): Promise<boolean> {
  const document = createWorkspaceLinkIndexDocument(
    repositoryId, branch, input.path, input.content, input.sourceVersion,
  );
  const id = workspaceLinkIndexId(repositoryId, branch, input.path);
  let changed = false;
  await database.transaction('rw', database.workspaceLinkIndex, database.workspaceLinkDependencies, async () => {
    const existing = await database.workspaceLinkIndex.get(id);
    if (existing?.sourceVersion === document.sourceVersion) return;
    changed = true;
    await database.workspaceLinkDependencies
      .where('[repositoryId+branch+sourcePath]').equals([repositoryId, branch, input.path]).delete();
    await database.workspaceLinkIndex.put({ id, ...document, indexedAt: Date.now() });
    const edges = document.targets.map(targetPath => ({
      id: JSON.stringify([repositoryId, branch, targetPath, input.path]),
      repositoryId, branch, targetPath, sourcePath: input.path, sourceVersion: document.sourceVersion,
    }));
    if (edges.length) await database.workspaceLinkDependencies.bulkPut(edges);
  });
  return changed;
}

/**
 * Advances the local indexed-set generation by one. Must run inside the same
 * IndexedDB transaction as the document and index mutation it versions; a
 * missing/non-ready version record is left alone so legacy data still
 * triggers a one-time rebuild in ensureLocalWorkspaceMarkdownIndex.
 */
export async function bumpWorkspaceLinkIndexGeneration(
  repositoryId: string, branch: string,
): Promise<void> {
  const id = workspaceLinkIndexVersionId(repositoryId, branch);
  const version = await database.workspaceLinkIndexVersions.get(id);
  if (!version || version.status !== 'ready') return;
  const generation = (version.generation ?? 0) + 1;
  await database.workspaceLinkIndexVersions.put({
    ...version, generation, manifestVersion: `local-generation:${generation}`, updatedAt: Date.now(),
  });
}

export async function rebuildWorkspaceMarkdownIndex(
  repositoryId: string,
  branch: string,
  inputs: WorkspaceMarkdownIndexInput[],
  manifestVersion: string,
): Promise<void> {
  const documents: WorkspaceLinkIndexDocument[] = inputs.map(input =>
    createWorkspaceLinkIndexDocument(
      repositoryId, branch, input.path, input.content, input.sourceVersion,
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
      const existingVersion = await database.workspaceLinkIndexVersions
        .get(workspaceLinkIndexVersionId(repositoryId, branch));
      await database.workspaceLinkIndexVersions.put({
        id: workspaceLinkIndexVersionId(repositoryId, branch),
        repositoryId, branch,
        manifestVersion: branch === 'local'
          ? `local-generation:${(existingVersion?.generation ?? 0) + 1}` : manifestVersion,
        generation: (existingVersion?.generation ?? 0) + 1,
        status: 'ready', updatedAt: Date.now(),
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

export async function indexWorkspaceMarkdownNote(
  note: {
    repositoryId: string; path?: string; content: string; updatedAt: number; baseSha?: string;
  },
  options: { suppressGeneration?: boolean } = {},
): Promise<boolean> {
  if (!note.path || !/\.(?:md|markdown|mdown|mkd)$/i.test(note.path)) return false;
  const branch = await resolveWorkspaceLinkIndexBranch(note.repositoryId);
  let changed = false;
  await database.transaction(
    'rw', database.workspaceLinkIndex, database.workspaceLinkDependencies,
    database.workspaceLinkIndexVersions,
    async () => {
      changed = await replaceWorkspaceMarkdownIndexEntry(
        note.repositoryId, branch, {
          path: note.path!, content: note.content, sourceVersion: '',
        },
      );
      if (changed && !options.suppressGeneration) {
        await bumpWorkspaceLinkIndexGeneration(note.repositoryId, branch);
      }
    },
  );
  return changed;
}

export async function removeWorkspaceMarkdownIndexNote(
  repositoryId: string, path: string,
  options: { suppressGeneration?: boolean } = {},
): Promise<boolean> {
  const branch = await resolveWorkspaceLinkIndexBranch(repositoryId);
  let changed = false;
  await database.transaction(
    'rw', database.workspaceLinkIndex, database.workspaceLinkDependencies,
    database.workspaceLinkIndexVersions,
    async () => {
      const id = workspaceLinkIndexId(repositoryId, branch, path);
      changed = Boolean(await database.workspaceLinkIndex.get(id));
      await database.workspaceLinkIndex.delete(id);
      await database.workspaceLinkDependencies
        .where('[repositoryId+branch+sourcePath]').equals([repositoryId, branch, path]).delete();
      if (changed && !options.suppressGeneration) {
        await bumpWorkspaceLinkIndexGeneration(repositoryId, branch);
      }
    },
  );
  return changed;
}

/**
 * Verifies the local index against the actual Markdown documents and repairs
 * only divergent entries. Reading, verification and repair run in one
 * readwrite transaction, so a concurrent document change cannot produce an
 * index built from mixed state. Record count is only an auxiliary guard:
 * content changes are detected by comparing canonical sourceVersion hashes,
 * including a direct write that bypassed the index without changing the
 * number of records. A ready, verified index is left untouched — ordinary
 * saves never trigger a rebuild.
 */
export async function ensureLocalWorkspaceMarkdownIndex(
  repositoryId: string,
): Promise<string> {
  const branch = await resolveWorkspaceLinkIndexBranch(repositoryId);
  await database.transaction(
    'rw', database.notes, database.workspaceLinkIndex,
    database.workspaceLinkDependencies, database.workspaceLinkIndexVersions,
    async () => {
      const [notes, indexRows, version] = await Promise.all([
        database.notes.where('repositoryId').equals(repositoryId).toArray(),
        database.workspaceLinkIndex.where('[repositoryId+branch]').equals([repositoryId, branch]).toArray(),
        getWorkspaceMarkdownIndexVersion(repositoryId, branch),
      ]);
      const inputs = notes.flatMap(note => note.path && /\.(?:md|markdown|mdown|mkd)$/i.test(note.path)
        ? [{ path: note.path, content: note.content, sourceVersion: '' }]
        : []);
      if (version?.status !== 'ready') {
        await rebuildWorkspaceMarkdownIndex(repositoryId, branch, inputs, 'local-generation:1');
        return;
      }
      const rowByPath = new Map(indexRows.map(row => [row.path, row]));
      const inputPaths = new Set(inputs.map(input => input.path));
      let repaired = false;
      for (const input of inputs) {
        const expected = createWorkspaceLinkIndexDocument(
          repositoryId, branch, input.path, input.content, '',
        );
        if (rowByPath.get(input.path)?.sourceVersion !== expected.sourceVersion) {
          await replaceWorkspaceMarkdownIndexEntry(repositoryId, branch, input);
          repaired = true;
        }
      }
      for (const row of indexRows) {
        if (!inputPaths.has(row.path)) {
          await database.workspaceLinkIndex.delete(row.id);
          await database.workspaceLinkDependencies
            .where('[repositoryId+branch+sourcePath]').equals([repositoryId, branch, row.path]).delete();
          repaired = true;
        }
      }
      if (repaired) await bumpWorkspaceLinkIndexGeneration(repositoryId, branch);
    },
  );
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

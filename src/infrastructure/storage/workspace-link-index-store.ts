import Dexie from 'dexie';
import { database } from './database';
import {
  buildWorkspaceLinkIndex,
  createWorkspaceLinkIndexDocument,
  findWorkspaceLinkDependents,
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
      await database.workspaceLinkDependencies.where('[repositoryId+branch+targetPath]')
        .between([repositoryId, branch, Dexie.minKey], [repositoryId, branch, Dexie.maxKey]).delete();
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
  const dependencies = (await Promise.all([...pathChanges.keys()].map(targetPath =>
    database.workspaceLinkDependencies
      .where('[repositoryId+branch+targetPath]').equals([repositoryId, branch, targetPath]).toArray(),
  ))).flat();
  const snapshot = {
    documents: [] as WorkspaceLinkIndexDocument[],
    dependencies,
  };
  return findWorkspaceLinkDependents(snapshot, repositoryId, branch, pathChanges, movedMarkdownPaths);
}

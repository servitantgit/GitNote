import { extractWorkspaceMarkdownLinkTargets } from './markdown-workspace-links';

export interface WorkspaceLinkIndexDocument {
  repositoryId: string;
  branch: string;
  path: string;
  sourceVersion: string;
  targets: string[];
}

export interface WorkspaceLinkDependency {
  repositoryId: string;
  branch: string;
  targetPath: string;
  sourcePath: string;
  sourceVersion: string;
}

export interface WorkspaceLinkIndexSnapshot {
  documents: WorkspaceLinkIndexDocument[];
  dependencies: WorkspaceLinkDependency[];
}

export function createWorkspaceLinkIndexDocument(
  repositoryId: string,
  branch: string,
  path: string,
  content: string,
  sourceVersion: string,
  existingPaths: ReadonlySet<string>,
): WorkspaceLinkIndexDocument {
  if (!repositoryId.trim() || !branch.trim() || !path.trim()) {
    throw new Error('Repository, branch and document path are required to index Markdown links.');
  }
  return {
    repositoryId,
    branch,
    path,
    sourceVersion,
    targets: extractWorkspaceMarkdownLinkTargets(content, path, existingPaths),
  };
}

export function buildWorkspaceLinkIndex(
  documents: WorkspaceLinkIndexDocument[],
): WorkspaceLinkIndexSnapshot {
  const documentKeys = new Set<string>();
  const dependencies: WorkspaceLinkDependency[] = [];
  for (const document of documents) {
    const key = JSON.stringify([document.repositoryId, document.branch, document.path]);
    if (documentKeys.has(key)) throw new Error(`Duplicate indexed Markdown document: ${document.path}`);
    documentKeys.add(key);
    for (const targetPath of new Set(document.targets)) {
      dependencies.push({
        repositoryId: document.repositoryId,
        branch: document.branch,
        targetPath,
        sourcePath: document.path,
        sourceVersion: document.sourceVersion,
      });
    }
  }
  dependencies.sort((a, b) =>
    a.repositoryId.localeCompare(b.repositoryId)
    || a.branch.localeCompare(b.branch)
    || a.targetPath.localeCompare(b.targetPath)
    || a.sourcePath.localeCompare(b.sourcePath),
  );
  return { documents: [...documents], dependencies };
}

/** Returns only documents with inbound links to moved paths, plus moved Markdown documents themselves. */
export function findWorkspaceLinkDependents(
  snapshot: WorkspaceLinkIndexSnapshot,
  repositoryId: string,
  branch: string,
  pathChanges: ReadonlyMap<string, string>,
  movedMarkdownPaths: ReadonlySet<string> = new Set(),
): string[] {
  if (!pathChanges.size && !movedMarkdownPaths.size) return [];
  const candidates = new Set(movedMarkdownPaths);
  for (const dependency of snapshot.dependencies) {
    if (dependency.repositoryId === repositoryId
      && dependency.branch === branch
      && pathChanges.has(dependency.targetPath)) {
      candidates.add(dependency.sourcePath);
    }
  }
  return [...candidates].sort((a, b) => a.localeCompare(b));
}

export function replaceWorkspaceLinkIndexDocument(
  snapshot: WorkspaceLinkIndexSnapshot,
  nextDocument: WorkspaceLinkIndexDocument,
): WorkspaceLinkIndexSnapshot {
  const documents = snapshot.documents.filter(document =>
    !(document.repositoryId === nextDocument.repositoryId
      && document.branch === nextDocument.branch
      && document.path === nextDocument.path),
  );
  documents.push(nextDocument);
  return buildWorkspaceLinkIndex(documents);
}

export function relocateWorkspaceLinkIndexDocument(
  document: WorkspaceLinkIndexDocument,
  nextPath: string,
  pathChanges: ReadonlyMap<string, string>,
): WorkspaceLinkIndexDocument {
  return {
    ...document,
    path: nextPath,
    targets: [...new Set(document.targets.map(target => pathChanges.get(target) ?? target))],
  };
}

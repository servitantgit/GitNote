import { detectDocumentFormat } from '../../core/domain/document-format';
import { resolveWorkspaceAssetPath } from '../../core/domain/workspace-file-system';
import type { GitNotesDatabase } from './database';
import { database } from './database';

export type LocalWorkspaceImageResolver = (
  repositoryId: string,
  notePath: string,
  target: string,
) => Promise<Blob | null>;

/** Create an image resolver bound to one account database handle. */
export function createLocalWorkspaceImageResolver(
  databaseHandle: GitNotesDatabase,
): LocalWorkspaceImageResolver {
  return async (repositoryId, notePath, target) => {
    const path = resolveWorkspaceAssetPath(notePath, target);
    if (!path) return null;
    const node = await databaseHandle.fileNodes.where('[repositoryId+path]').equals([repositoryId, path]).first();
    if (!node || node.kind !== 'file' || !node.documentId) return null;
    const document = await databaseHandle.binaryDocuments.get(node.documentId);
    if (!document || document.repositoryId !== repositoryId) return null;
    const format = detectDocumentFormat(node.name, document.mediaType || document.content.type).id;
    if (format !== 'image' && !document.content.type.startsWith('image/')) return null;
    return document.content;
  };
}

/** Transitional legacy resolver. Authenticated composition must use the factory. */
export const resolveLocalWorkspaceImage = createLocalWorkspaceImageResolver(database);

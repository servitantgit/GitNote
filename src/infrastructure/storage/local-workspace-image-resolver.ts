import { detectDocumentFormat } from '../../core/domain/document-format';
import { resolveWorkspaceAssetPath } from '../../core/domain/workspace-file-system';
import { database } from './database';

export type LocalWorkspaceImageResolver = (
  repositoryId: string,
  notePath: string,
  target: string,
) => Promise<Blob | null>;

/** Resolve an image from the single active workspace cache. */
export const resolveLocalWorkspaceImage: LocalWorkspaceImageResolver = async (repositoryId, notePath, target) => {
  const path = resolveWorkspaceAssetPath(notePath, target);
  if (!path) return null;
  const node = await database.fileNodes.where('[repositoryId+path]').equals([repositoryId, path]).first();
  if (!node || node.kind !== 'file' || !node.documentId) return null;
  const document = await database.binaryDocuments.get(node.documentId);
  if (!document || document.repositoryId !== repositoryId) return null;
  const format = detectDocumentFormat(node.name, document.mediaType || document.content.type).id;
  if (format !== 'image' && !document.content.type.startsWith('image/')) return null;
  return document.content;
};

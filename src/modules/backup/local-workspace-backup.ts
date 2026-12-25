import type {
  BinaryDocumentRecord,
  DocumentAttachmentRecord,
  DocumentRecord,
} from '../../core/domain/document-source';
import type { WorkspaceFileNode } from '../../core/domain/workspace-file-system';
import { createZipBlob, type ZipEntryInput } from './zip-writer';

export const LOCAL_WORKSPACE_ID = 'local-workspace';

export interface LocalWorkspaceBackupSnapshot {
  fileNodes: WorkspaceFileNode[];
  notes: DocumentRecord[];
  binaryDocuments: BinaryDocumentRecord[];
  attachments: DocumentAttachmentRecord[];
}

export interface LocalWorkspaceBackupSummary {
  fileCount: number;
  attachmentCount: number;
  folderCount: number;
  renamedCount: number;
  missingAttachmentCount: number;
  missingDocumentCount: number;
  archiveSize: number;
}

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function safeSegment(segment: string): string {
  let value = segment.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').trim();
  if (!value || value === '.' || value === '..') value = '_';
  if (RESERVED.test(value)) value = `_${value}`;
  return value;
}

function safePath(path: string): string {
  return path.split('/').filter(Boolean).map(safeSegment).join('/');
}

function splitName(path: string): { stem: string; extension: string } {
  const slash = path.lastIndexOf('/');
  const dot = path.lastIndexOf('.');
  if (dot <= slash + 1) return { stem: path, extension: '' };
  return { stem: path.slice(0, dot), extension: path.slice(dot) };
}

class PathPlanner {
  private used = new Set<string>();
  renamed: Array<{ original: string; exported: string }> = [];

  reserve(path: string): void {
    this.used.add(path.toLocaleLowerCase());
  }

  claim(originalPath: string, directory = false): string {
    const safe = safePath(originalPath) || '_';
    let candidate = safe;
    if (this.used.has(candidate.toLocaleLowerCase())) {
      const { stem, extension } = directory ? { stem: safe, extension: '' } : splitName(safe);
      let index = 2;
      do {
        candidate = `${stem} (${index})${extension}`;
        index += 1;
      } while (this.used.has(candidate.toLocaleLowerCase()));
    }
    this.used.add(candidate.toLocaleLowerCase());
    if (candidate !== originalPath) this.renamed.push({ original: originalPath, exported: candidate });
    return candidate;
  }
}

function parentPath(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
}

function relativeAttachmentPath(exportedNotePath: string, exportedAttachmentPath: string): string {
  const directory = parentPath(exportedNotePath);
  const relative = directory && exportedAttachmentPath.startsWith(`${directory}/`)
    ? exportedAttachmentPath.slice(directory.length + 1)
    : exportedAttachmentPath;
  return relative.split('/').map(encodeURIComponent).join('/');
}

const ATTACHMENT_LINK = /(!?\[[^\]]*\]\(\s*)attachment:([0-9a-fA-F-]{36})(\s+(?:"[^"]*"|'[^']*'))?\s*(\))/g;

export async function buildLocalWorkspaceBackup(
  snapshot: LocalWorkspaceBackupSnapshot,
  exportedAt = new Date(),
): Promise<{ blob: Blob; summary: LocalWorkspaceBackupSummary }> {
  const nodes = snapshot.fileNodes.filter(node => node.repositoryId === LOCAL_WORKSPACE_ID);
  const notes = snapshot.notes.filter(note => note.repositoryId === LOCAL_WORKSPACE_ID);
  const binaries = snapshot.binaryDocuments.filter(document => document.repositoryId === LOCAL_WORKSPACE_ID);
  const localNoteIds = new Set(notes.map(note => note.id));
  const attachments = snapshot.attachments.filter(attachment => localNoteIds.has(attachment.noteId));
  const notesById = new Map(notes.map(note => [note.id, note]));
  const binariesById = new Map(binaries.map(document => [document.id, document]));
  const planner = new PathPlanner();
  planner.reserve('.gitnotes/backup-manifest.json');
  planner.reserve('README-GitNotes-backup.txt');

  const entries: ZipEntryInput[] = [];
  const manifestFiles: Array<Record<string, unknown>> = [];
  const exportedDocumentPaths = new Map<string, string>();
  const originalDocumentPaths = new Map<string, string>();
  const exportedIds = new Set<string>();
  let missingDocumentCount = 0;

  const folders = nodes.filter(node => node.kind === 'folder').sort((a, b) => a.path.localeCompare(b.path));
  for (const folder of folders) {
    const exported = planner.claim(folder.path, true);
    entries.push({ path: exported, directory: true, modifiedAt: folder.updatedAt });
    manifestFiles.push({ kind: 'folder', originalPath: folder.path, exportedPath: exported });
  }

  const addText = (note: DocumentRecord, originalPath: string) => {
    const exported = planner.claim(originalPath);
    exportedDocumentPaths.set(note.id, exported);
    originalDocumentPaths.set(note.id, originalPath);
    exportedIds.add(note.id);
    manifestFiles.push({
      kind: 'text', id: note.id, title: note.title, originalPath, exportedPath: exported,
      createdAt: note.createdAt, updatedAt: note.updatedAt,
    });
    return exported;
  };
  const addBinary = (document: BinaryDocumentRecord, originalPath: string) => {
    const exported = planner.claim(originalPath);
    exportedDocumentPaths.set(document.id, exported);
    originalDocumentPaths.set(document.id, originalPath);
    exportedIds.add(document.id);
    entries.push({ path: exported, data: document.content, modifiedAt: document.updatedAt });
    manifestFiles.push({
      kind: 'binary', id: document.id, title: document.title, originalPath, exportedPath: exported,
      mediaType: document.mediaType, size: document.size,
      createdAt: document.createdAt, updatedAt: document.updatedAt,
    });
  };

  const fileNodes = nodes.filter(node => node.kind === 'file').sort((a, b) => a.path.localeCompare(b.path));
  for (const node of fileNodes) {
    const note = node.documentId ? notesById.get(node.documentId) : undefined;
    const binary = node.documentId ? binariesById.get(node.documentId) : undefined;
    if (note && !exportedIds.has(note.id)) addText(note, node.path);
    else if (binary && !exportedIds.has(binary.id)) addBinary(binary, node.path);
    else if (!note && !binary) {
      missingDocumentCount += 1;
      manifestFiles.push({ kind: 'missing-document', originalPath: node.path, documentId: node.documentId ?? null });
    }
  }
  // Documents without a tree node are still user data; never drop them silently.
  for (const note of notes) {
    if (!exportedIds.has(note.id)) addText(note, note.path ?? `Без папки/${note.title || 'Нотатка'}.md`);
  }
  for (const document of binaries) {
    if (!exportedIds.has(document.id)) addBinary(document, document.path ?? `Без папки/${document.title || 'Документ'}`);
  }

  const exportedAttachmentPaths = new Map<string, string>();
  const manifestAttachments: Array<Record<string, unknown>> = [];
  for (const attachment of [...attachments].sort((a, b) => a.name.localeCompare(b.name))) {
    const notePath = exportedDocumentPaths.get(attachment.noteId) ?? 'Нотатка.md';
    const directory = parentPath(notePath);
    const desired = `${directory ? `${directory}/` : ''}attachments/${attachment.name || 'attachment'}`;
    const exported = planner.claim(desired);
    exportedAttachmentPaths.set(attachment.id.toLowerCase(), exported);
    entries.push({ path: exported, data: attachment.content, modifiedAt: attachment.updatedAt });
    manifestAttachments.push({
      id: attachment.id, noteId: attachment.noteId, name: attachment.name,
      originalNotePath: originalDocumentPaths.get(attachment.noteId) ?? null,
      exportedPath: exported, mediaType: attachment.mediaType, size: attachment.size,
      createdAt: attachment.createdAt, updatedAt: attachment.updatedAt,
    });
  }

  let missingAttachmentCount = 0;
  for (const note of notes) {
    const exportedPath = exportedDocumentPaths.get(note.id)!;
    const content = note.content.replace(ATTACHMENT_LINK, (whole, prefix: string, id: string, title: string | undefined, close: string) => {
      const attachmentPath = exportedAttachmentPaths.get(id.toLowerCase());
      if (!attachmentPath) {
        missingAttachmentCount += 1;
        return whole;
      }
      return `${prefix}${relativeAttachmentPath(exportedPath, attachmentPath)}${title ?? ''}${close}`;
    });
    entries.push({ path: exportedPath, data: content, modifiedAt: note.updatedAt, compress: true });
  }

  const manifest = {
    format: 'gitnotes-local-backup',
    version: 1,
    exportedAt: exportedAt.toISOString(),
    repositoryId: LOCAL_WORKSPACE_ID,
    files: manifestFiles,
    attachments: manifestAttachments,
    renamed: planner.renamed,
    missingAttachmentReferences: missingAttachmentCount,
    missingDocuments: missingDocumentCount,
  };
  const readme = [
    'Резервна копія локального робочого простору GitNotes',
    `Створено: ${exportedAt.toLocaleString('uk-UA')}`,
    '',
    'Тут лише локальні файли з цього браузера: документи, папки й вкладення.',
    'GitHub-робочі простори, налаштування, токени й пошуковий кеш не включено.',
    'Вкладення лежать у папках attachments поруч із нотатками; посилання в експортованих нотатках переписано на ці файли.',
    'Точні початкові назви, заголовки й перейменування через конфлікти назв записано в .gitnotes/backup-manifest.json.',
    '',
  ].join('\n');
  entries.unshift({ path: 'README-GitNotes-backup.txt', data: readme, modifiedAt: exportedAt.getTime(), compress: true });
  entries.push({
    path: '.gitnotes/backup-manifest.json',
    data: `${JSON.stringify(manifest, null, 2)}\n`,
    modifiedAt: exportedAt.getTime(),
    compress: true,
  });

  const blob = await createZipBlob(entries);
  return {
    blob,
    summary: {
      fileCount: exportedIds.size,
      attachmentCount: attachments.length,
      folderCount: folders.length,
      renamedCount: planner.renamed.length,
      missingAttachmentCount,
      missingDocumentCount,
      archiveSize: blob.size,
    },
  };
}

export async function loadLocalWorkspaceBackupSnapshot(): Promise<LocalWorkspaceBackupSnapshot> {
  const { database: gitNotesDb } = await import('../../infrastructure/storage/database');
  return gitNotesDb.transaction(
    'r',
    gitNotesDb.fileNodes,
    gitNotesDb.notes,
    gitNotesDb.binaryDocuments,
    gitNotesDb.noteAttachments,
    async () => {
      const [fileNodes, notes, binaryDocuments] = await Promise.all([
        gitNotesDb.fileNodes.where('repositoryId').equals(LOCAL_WORKSPACE_ID).toArray(),
        gitNotesDb.notes.where('repositoryId').equals(LOCAL_WORKSPACE_ID).toArray(),
        gitNotesDb.binaryDocuments.where('repositoryId').equals(LOCAL_WORKSPACE_ID).toArray(),
      ]);
      const noteIds = new Set(notes.map(note => note.id));
      const attachments = (await gitNotesDb.noteAttachments.toArray())
        .filter(attachment => noteIds.has(attachment.noteId));
      return { fileNodes, notes, binaryDocuments, attachments };
    },
  );
}

export function localBackupFileName(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `gitnotes-local-backup-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.zip`;
}

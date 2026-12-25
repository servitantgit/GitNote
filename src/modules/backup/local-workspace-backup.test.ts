import { describe, expect, it } from 'vitest';
import { buildLocalWorkspaceBackup, localBackupFileName } from './local-workspace-backup';
import { crc32, createZipBlob } from './zip-writer';

const attachmentId = '123e4567-e89b-12d3-a456-426614174000';

async function blobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return await blobBytes(blob);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.readAsArrayBuffer(blob);
  });
}

function centralNames(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const names: string[] = [];
  for (let offset = 0; offset + 46 <= bytes.length; offset += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) continue;
    const nameLength = view.getUint16(offset + 28, true);
    names.push(new TextDecoder().decode(bytes.slice(offset + 46, offset + 46 + nameLength)));
    offset += 45 + nameLength + view.getUint16(offset + 30, true);
  }
  return names;
}

describe('local workspace ZIP backup', () => {
  it('exports local files, empty folders and attachments, rewrites links, and excludes GitHub data', async () => {
    const { blob, summary } = await buildLocalWorkspaceBackup({
      fileNodes: [
        { id: 'folder', repositoryId: 'local-workspace', path: 'Порожня', parentPath: '', name: 'Порожня', kind: 'folder', createdAt: 1, updatedAt: 2 },
        { id: 'node', repositoryId: 'local-workspace', path: 'Нотатки/План.md', parentPath: 'Нотатки', name: 'План.md', kind: 'file', documentId: 'note', createdAt: 1, updatedAt: 2 },
        { id: 'gh-node', repositoryId: 'github:o/r#main', path: 'Secret.md', parentPath: '', name: 'Secret.md', kind: 'file', documentId: 'gh', createdAt: 1, updatedAt: 2 },
      ],
      notes: [
        {
          id: 'note', repositoryId: 'local-workspace', title: 'Інша назва', path: 'Нотатки/План.md',
          content: `![фото](attachment:${attachmentId} "[gitnote-width:240]")`, syncState: 'local', createdAt: 1, updatedAt: 2,
        },
        {
          id: 'gh', repositoryId: 'github:o/r#main', title: 'Secret', path: 'Secret.md', content: 'secret',
          syncState: 'clean', createdAt: 1, updatedAt: 2,
        },
      ],
      binaryDocuments: [],
      attachments: [{
        id: attachmentId, noteId: 'note', name: 'фото.png', path: 'attachments/фото.png',
        content: new Blob(['png'], { type: 'image/png' }), mediaType: 'image/png', size: 3, createdAt: 1, updatedAt: 2,
      }],
    }, new Date('2026-12-25T12:00:00Z'));
    const bytes = await blobBytes(blob);
    const names = centralNames(bytes);
    expect(names).toContain('Порожня/');
    expect(names).toContain('Нотатки/План.md');
    expect(names).toContain('Нотатки/attachments/фото.png');
    expect(names).toContain('.gitnotes/backup-manifest.json');
    expect(names).not.toContain('Secret.md');
    expect(new TextDecoder().decode(bytes)).toContain('attachments/%D1%84%D0%BE%D1%82%D0%BE.png');
    expect(summary).toMatchObject({ fileCount: 1, attachmentCount: 1, folderCount: 1, missingAttachmentCount: 0 });
  });

  it('renames case and Windows-unsafe collisions deterministically instead of overwriting', async () => {
    const note = (id: string, path: string) => ({
      id, repositoryId: 'local-workspace', title: id, path, content: id,
      syncState: 'local' as const, createdAt: 1, updatedAt: 2,
    });
    const { blob, summary } = await buildLocalWorkspaceBackup({
      fileNodes: [], notes: [note('a', 'CON.txt'), note('b', 'con.txt'), note('c', 'a:b.txt')],
      binaryDocuments: [], attachments: [],
    });
    const names = centralNames(await blobBytes(blob));
    expect(names).toContain('_CON.txt');
    expect(names).toContain('_con (2).txt');
    expect(names).toContain('a_b.txt');
    expect(summary.renamedCount).toBe(3);
  });

  it('keeps an empty workspace honest and still produces a readable archive', async () => {
    const { blob, summary } = await buildLocalWorkspaceBackup({
      fileNodes: [], notes: [], binaryDocuments: [], attachments: [],
    });
    expect(centralNames(await blobBytes(blob))).toEqual([
      'README-GitNotes-backup.txt', '.gitnotes/backup-manifest.json',
    ]);
    expect(summary.fileCount).toBe(0);
  });

  it('writer CRC and ZIP64 threshold fields are explicit', async () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const blob = await createZipBlob([{ path: 'a.txt', data: 'hello' }], { zip64Threshold: 1 });
    const bytes = await blobBytes(blob);
    expect(new TextDecoder('latin1').decode(bytes)).toContain('PK\x06\x06');
    expect(centralNames(bytes)).toEqual(['a.txt']);
  });

  it('uses a colon-free local filename', () => {
    expect(localBackupFileName(new Date(2026, 11, 25, 9, 5))).toBe('gitnotes-local-backup-2026-12-25-0905.zip');
  });
});

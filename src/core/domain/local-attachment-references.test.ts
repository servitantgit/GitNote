import { describe, expect, it } from 'vitest';
import {
  buildLocalAttachmentCommitWarnings,
  findLocalAttachmentReferences,
  localAttachmentCommitConfirmation,
  localAttachmentDownloadConfirmation,
} from './local-attachment-references';
import type { DocumentAttachmentRecord, DocumentRecord } from './document-source';

const idA = '123e4567-e89b-12d3-a456-426614174000';
const idB = '123e4567-e89b-12d3-a456-426614174001';

function note(content: string): DocumentRecord {
  return {
    id: 'note-1', repositoryId: 'repo', title: 'Рахунок', path: 'Notes/Рахунок.md',
    syncState: 'dirty', createdAt: 1, updatedAt: 2, content,
  };
}

describe('findLocalAttachmentReferences', () => {
  it('finds image and plain links, dedupes and keeps alt text', () => {
    const refs = findLocalAttachmentReferences(
      `![скан](attachment:${idA}) [файл](attachment:${idB}) знову ![інше](attachment:${idA})`,
    );
    expect(refs).toEqual([{ id: idA, alt: 'скан' }, { id: idB, alt: 'файл' }]);
  });

  it('ignores https, relative and non-uuid references', () => {
    expect(findLocalAttachmentReferences('[x](https://example.com/a.png) [y](img/a.png) attachment:not-a-uuid'))
      .toEqual([]);
  });
});

describe('buildLocalAttachmentCommitWarnings', () => {
  it('names stored attachments and marks missing or foreign ones', () => {
    const record: DocumentAttachmentRecord = {
      id: idA, noteId: 'note-1', name: 'рахунок.png', path: 'рахунок.png',
      mediaType: 'image/png', size: 10, createdAt: 1, updatedAt: 1,
      content: new Blob(['x']),
    };
    const warnings = buildLocalAttachmentCommitWarnings(
      [note(`![скан](attachment:${idA}) ![фото](attachment:${idB})`)],
      [record],
    );
    expect(warnings).toEqual([{
      noteLabel: 'Notes/Рахунок.md',
      attachments: [
        { name: 'рахунок.png', missing: false },
        { name: 'фото', missing: true },
      ],
    }]);
    const confirmation = localAttachmentCommitConfirmation(warnings);
    expect(confirmation.details).toContain('Notes/Рахунок.md');
    expect(confirmation.details).toContain('рахунок.png');
    expect(confirmation.details).toContain('файла вже немає в браузері');
    expect(confirmation.confirmLabel).toBe('Зберегти без вкладень');
  });

  it('produces no warnings without references', () => {
    expect(buildLocalAttachmentCommitWarnings([note('# чиста')], [])).toEqual([]);
  });
});

describe('localAttachmentDownloadConfirmation', () => {
  const record: DocumentAttachmentRecord = {
    id: idA, noteId: 'note-1', name: 'рахунок.png', path: 'рахунок.png',
    mediaType: 'image/png', size: 10, createdAt: 1, updatedAt: 1,
    content: new Blob(['x']),
  };
  const withAttachments = note(`![скан](attachment:${idA}) ![фото](attachment:${idB})`);

  it('names count and attachments and points a local note at the whole-workspace ZIP', () => {
    const confirmation = localAttachmentDownloadConfirmation(withAttachments, [record], {
      localWorkspace: true,
    });
    expect(confirmation?.title).toBe('Вкладення не потраплять у файл');
    expect(confirmation?.message).toContain('2 вкладення');
    expect(confirmation?.details).toContain('рахунок.png');
    expect(confirmation?.details).toContain('фото (файла вже немає в браузері)');
    expect(confirmation?.details).toContain('Завантажити резервну копію (.zip)');
    expect(confirmation?.details).toContain('архів усього локального простору');
    expect(confirmation?.details).toContain('ZIP не відновить');
    expect(confirmation?.confirmLabel).toBe('Завантажити лише нотатку');
  });

  it('does not promise the local ZIP for a GitHub note', () => {
    const confirmation = localAttachmentDownloadConfirmation(withAttachments, [record], {
      localWorkspace: false,
    });
    expect(confirmation?.details).toContain('ZIP-резервна копія тут не допоможе');
    expect(confirmation?.details).toContain('лише локальний робочий простір');
    expect(confirmation?.details).toContain('через «Вкладені файли»');
  });

  it('returns null for a note without attachment references', () => {
    expect(localAttachmentDownloadConfirmation(note('# чиста'), [], { localWorkspace: true })).toBeNull();
  });
});

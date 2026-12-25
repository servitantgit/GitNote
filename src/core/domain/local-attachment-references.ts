import type { DocumentAttachmentRecord, DocumentRecord } from './document-source';

/**
 * Note attachments live only in this browser. A Markdown `attachment:<uuid>`
 * reference committed to GitHub points at a file that is not there, so commit
 * paths warn with the affected notes and attachment names first.
 */
export interface LocalAttachmentReference {
  id: string;
  alt?: string;
}

const ATTACHMENT_REFERENCE = /(!?)\[([^\]]*)\]\(\s*attachment:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\s*\)|attachment:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/g;

export function findLocalAttachmentReferences(content: string): LocalAttachmentReference[] {
  const byId = new Map<string, LocalAttachmentReference>();
  for (const match of content.matchAll(ATTACHMENT_REFERENCE)) {
    const id = (match[3] ?? match[4]).toLowerCase();
    const alt = match[2]?.trim() || undefined;
    const existing = byId.get(id);
    if (!existing) byId.set(id, { id, alt });
    else if (!existing.alt && alt) existing.alt = alt;
  }
  return [...byId.values()];
}

export interface LocalAttachmentCommitWarning {
  noteLabel: string;
  attachments: Array<{ name: string; missing: boolean }>;
}

export function buildLocalAttachmentCommitWarnings(
  notes: readonly DocumentRecord[],
  records: readonly DocumentAttachmentRecord[],
): LocalAttachmentCommitWarning[] {
  const byId = new Map(records.map(record => [record.id.toLowerCase(), record]));
  const warnings: LocalAttachmentCommitWarning[] = [];
  for (const note of notes) {
    const references = findLocalAttachmentReferences(note.content);
    if (references.length === 0) continue;
    warnings.push({
      noteLabel: note.path ?? note.title,
      attachments: references.map(reference => {
        const record = byId.get(reference.id);
        if (record && record.noteId === note.id) return { name: record.name, missing: false };
        return { name: reference.alt ?? `вкладення ${reference.id.slice(0, 8)}…`, missing: true };
      }),
    });
  }
  return warnings;
}

export function localAttachmentCommitConfirmation(warnings: readonly LocalAttachmentCommitWarning[]): {
  title: string;
  message: string;
  details: string;
  confirmLabel: string;
  warning: true;
} {
  const lines = warnings.map(warning => {
    const names = warning.attachments
      .map(attachment => attachment.missing ? `${attachment.name} (файла вже немає в браузері)` : attachment.name)
      .join(', ');
    return `• «${warning.noteLabel}»: ${names}`;
  });
  const shown = lines.slice(0, 50);
  if (lines.length > shown.length) shown.push(`…і ще ${lines.length - shown.length} нотаток`);
  return {
    title: 'Вкладення не потраплять на GitHub',
    message: 'Ці нотатки посилаються на вкладення, які зберігаються лише в цьому браузері. На GitHub посилання attachment:… не працюватимуть, а самі файли туди не потраплять.',
    details: [...shown, '', 'Файли залишаться в цьому браузері. Зберегти нотатки на GitHub без вкладень?'].join('\n'),
    confirmLabel: 'Зберегти без вкладень',
    warning: true,
  };
}

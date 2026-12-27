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

function attachmentCountLabel(count: number): string {
  const mod100 = count % 100;
  const mod10 = count % 10;
  const noun = mod10 === 1 && mod100 !== 11
    ? 'вкладення'
    : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
      ? 'вкладення'
      : 'вкладень';
  return `${count} ${noun}`;
}

/**
 * Downloading a note exports only the Markdown file. Attachment references
 * stay in that file, but the browser-local attachment files do not travel
 * with it, so the download needs the same honesty as the GitHub commit path.
 */
export function localAttachmentDownloadConfirmation(
  note: DocumentRecord,
  records: readonly DocumentAttachmentRecord[],
  options: { localWorkspace: boolean },
): {
  title: string;
  message: string;
  details: string;
  confirmLabel: string;
  warning: true;
} | null {
  const warnings = buildLocalAttachmentCommitWarnings([note], records);
  if (warnings.length === 0) return null;
  const attachments = warnings[0].attachments;
  const shown = attachments.slice(0, 20).map(attachment =>
    `• ${attachment.name}${attachment.missing ? ' (файла вже немає в браузері)' : ''}`);
  if (attachments.length > shown.length) {
    shown.push(`…і ще ${attachments.length - shown.length}`);
  }
  const hasMissing = attachments.some(attachment => attachment.missing);
  const remedy = options.localWorkspace
    ? 'Якщо потрібні й файли: Налаштування → «Локальний робочий простір» → «Завантажити резервну копію (.zip)». Це архів усього локального простору; вкладення лежатимуть у папці attachments, а посилання в копії нотатки в ZIP буде переписано на ці файли.'
      + (hasMissing ? ' Вкладення, яких уже немає в браузері, ZIP не відновить.' : '')
    : 'ZIP-резервна копія тут не допоможе: вона містить лише локальний робочий простір, а не цю GitHub-нотатку. Наявні вкладення можна завантажити окремо через «Вкладені файли».'
      + (hasMissing ? ' Вкладення, яких уже немає в браузері, завантажити окремо теж не вийде.' : '');
  return {
    title: 'Вкладення не потраплять у файл',
    message: `Нотатка посилається на ${attachmentCountLabel(attachments.length)}. Завантажиться лише Markdown-файл: самі вкладення в нього не потраплять, а посилання attachment:… поза GitNotes не працюватимуть. Нічого не буде змінено або видалено.`,
    details: [...shown, '', remedy, '', 'Завантажити лише нотатку без вкладень?'].join('\n'),
    confirmLabel: 'Завантажити лише нотатку',
    warning: true,
  };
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

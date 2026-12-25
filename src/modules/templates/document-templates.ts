export interface DocumentTemplate {
  id: string;
  name: string;
  description: string;
  extension: string;
  content: string;
  custom?: boolean;
  createdAt?: number;
}

export const BUILT_IN_TEMPLATES: DocumentTemplate[] = [
  {
    id: 'builtin-meeting', name: 'Протокол зустрічі', description: 'Дата, учасники, рішення й наступні кроки', extension: '.md',
    content: '# Протокол зустрічі\n\n**Дата:** \n**Учасники:** \n\n## Обговорили\n\n- \n\n## Рішення\n\n- \n\n## Наступні кроки\n\n- [ ] Хто: … — що зробити: … — до: …\n',
  },
  {
    id: 'builtin-checklist', name: 'Список справ', description: 'Завдання з пріоритетами та відмітками виконання', extension: '.md',
    content: '# Список справ\n\n## Сьогодні\n\n- [ ] \n- [ ] \n\n## Пізніше\n\n- [ ] \n\n## Нотатки\n\n',
  },
  {
    id: 'builtin-payment', name: 'Нотатка про оплату', description: 'Кому, за що, сума, строк і статус', extension: '.md',
    content: '# Оплата\n\n**Кому:** \n**За що:** \n**Сума:** \n**Строк:** \n**Статус:** не оплачено\n\n## Деталі\n\n',
  },
  {
    id: 'builtin-monthly', name: 'Місячний звіт', description: 'Зроблено, проблеми й план на наступний місяць', extension: '.md',
    content: '# Місячний звіт\n\n**Період:** \n\n## Зроблено\n\n- \n\n## Проблеми\n\n- \n\n## План на наступний місяць\n\n- [ ] \n',
  },
];

const STORAGE_ID = 'document-templates';

function normalizeCustom(value: unknown): DocumentTemplate[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    if (!item || typeof item !== 'object') return [];
    const record = item as Record<string, unknown>;
    if (typeof record.id !== 'string' || typeof record.name !== 'string'
      || typeof record.extension !== 'string' || typeof record.content !== 'string') return [];
    return [{
      id: record.id, name: record.name, description: 'Власний шаблон із цього браузера',
      extension: record.extension, content: record.content, custom: true,
      createdAt: typeof record.createdAt === 'number' ? record.createdAt : undefined,
    }];
  });
}

export async function listCustomTemplates(): Promise<DocumentTemplate[]> {
  const { database } = await import('../../infrastructure/storage/database');
  const stored = await database.settings.get(STORAGE_ID) as unknown as { value?: unknown } | undefined;
  return normalizeCustom(stored?.value);
}

export async function saveCustomTemplate(template: DocumentTemplate): Promise<DocumentTemplate[]> {
  const { database } = await import('../../infrastructure/storage/database');
  const current = await listCustomTemplates();
  const next = [template, ...current.filter(item => item.id !== template.id)].slice(0, 100);
  await database.settings.put({ id: STORAGE_ID, value: next, updatedAt: Date.now() } as never);
  return next;
}

export async function deleteCustomTemplate(id: string): Promise<DocumentTemplate[]> {
  const { database } = await import('../../infrastructure/storage/database');
  const next = (await listCustomTemplates()).filter(item => item.id !== id);
  await database.settings.put({ id: STORAGE_ID, value: next, updatedAt: Date.now() } as never);
  return next;
}

export function templateFileName(template: DocumentTemplate, enteredName: string): string {
  const trimmed = enteredName.trim();
  if (!trimmed) throw new Error('Введіть назву документа.');
  const extension = template.extension.startsWith('.') ? template.extension : `.${template.extension}`;
  if (trimmed.toLocaleLowerCase().endsWith(extension.toLocaleLowerCase())) return trimmed;
  const lastDot = trimmed.lastIndexOf('.');
  if (lastDot > 0) {
    throw new Error(`Цей шаблон створює файл ${extension}. Приберіть інше розширення з назви, щоб не отримати файл із подвійним розширенням.`);
  }
  return `${trimmed}${extension}`;
}

export function extensionOfPath(path: string | undefined): string {
  if (!path) return '.md';
  const name = path.split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot) : '.md';
}

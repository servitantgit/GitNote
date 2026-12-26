import { describe, expect, it } from 'vitest';
import { BUILT_IN_TEMPLATES, extensionOfPath, templateFileName } from './document-templates';

describe('document templates', () => {
  it('ships understandable Markdown templates', () => {
    expect(BUILT_IN_TEMPLATES.map(template => template.name)).toEqual([
      'Протокол зустрічі', 'Список справ', 'Нотатка про оплату', 'Місячний звіт',
    ]);
    expect(BUILT_IN_TEMPLATES.every(template => template.extension === '.md' && template.content.startsWith('# '))).toBe(true);
  });

  it('adds the template extension once and rejects a different extension trap', () => {
    const template = BUILT_IN_TEMPLATES[0];
    expect(templateFileName(template, 'Зустріч')).toBe('Зустріч.md');
    expect(templateFileName(template, 'Зустріч.md')).toBe('Зустріч.md');
    expect(() => templateFileName(template, 'Зустріч.docx')).toThrow(/Тут створюється файл .md/);
    expect(templateFileName(template, 'Звіт 2026.12')).toBe('Звіт 2026.12.md');
    expect(() => templateFileName(template, ' ')).toThrow(/Введіть назву/);
  });

  it('preserves a plain-text extension when saving a custom template', () => {
    expect(extensionOfPath('Папка/рахунок.txt')).toBe('.txt');
    expect(extensionOfPath('Папка/.gitignore')).toBe('.md');
    expect(extensionOfPath(undefined)).toBe('.md');
  });
});

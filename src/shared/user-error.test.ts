import { describe, expect, it } from 'vitest';
import { humanizeUserErrorMessage } from './user-error';

describe('humanizeUserErrorMessage', () => {
  it('translates path-exists errors with an action hint', () => {
    expect(humanizeUserErrorMessage('Path already exists: Рахунки.md'))
      .toBe('Файл або папка «Рахунки.md» уже існує. Оберіть іншу назву.');
  });

  it('translates invalid-name errors', () => {
    expect(humanizeUserErrorMessage('A file or folder name must be a non-empty path segment.'))
      .toContain('не може містити символи / або \\');
  });

  it('translates network failures', () => {
    expect(humanizeUserErrorMessage('Failed to fetch')).toContain('Перевірте інтернет');
  });

  it('keeps Ukrainian messages untouched', () => {
    expect(humanizeUserErrorMessage('Не вдалося створити нотатку.')).toBe('Не вдалося створити нотатку.');
  });

  it('never leaks unknown English implementation errors', () => {
    expect(humanizeUserErrorMessage('IndexedDB transaction aborted unexpectedly'))
      .toBe('Щось пішло не так. Спробуйте ще раз; якщо повторюється — перезавантажте сторінку.');
  });

  it('passes null through', () => {
    expect(humanizeUserErrorMessage(null)).toBeNull();
  });
});

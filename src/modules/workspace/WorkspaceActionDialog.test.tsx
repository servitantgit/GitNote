import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceActionDialog, type WorkspaceActionDialogRequest } from './WorkspaceActionDialog';

afterEach(cleanup);

function renderRename(overrides: Partial<Extract<WorkspaceActionDialogRequest, { type: 'rename' }>> = {}) {
  const onResolve = vi.fn();
  render(
    <WorkspaceActionDialog
      request={{
        id: 1,
        type: 'rename',
        title: 'Перейменувати файл',
        originalName: 'Звіт.docx',
        nodeKind: 'file',
        siblingNames: ['Інший.docx'],
        confirmLabel: 'Зберегти',
        ...overrides,
      }}
      onResolve={onResolve}
    />,
  );
  return { onResolve, dialog: screen.getByRole('dialog', { name: overrides.title ?? 'Перейменувати файл' }) };
}

describe('safe rename dialog', () => {
  it('edits only the base name, locks the extension and previews the final name', () => {
    const { dialog, onResolve } = renderRename();
    const input = within(dialog).getByLabelText('Нова назва') as HTMLInputElement;

    expect(input.value).toBe('Звіт');
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe('Звіт'.length);
    expect(within(dialog).getByLabelText('Розширення .docx не змінюється')).toBeTruthy();
    expect(within(dialog).getByText('Назва не змінилась.')).toBeTruthy();
    expect((within(dialog).getByRole('button', { name: 'Зберегти' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(input, { target: { value: 'Звіт за травень.docx' } });
    expect(within(dialog).getByText('Звіт за травень.docx')).toBeTruthy();
    expect(within(dialog).getByText(/вдруге воно не додається/)).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    expect(onResolve).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Звіт за травень.docx', extensionChanged: false, advanced: false,
    }));
  });

  it('shows a different typed ending as part of the name, not as a type change', () => {
    const { dialog } = renderRename();
    fireEvent.change(within(dialog).getByLabelText('Нова назва'), { target: { value: 'Звіт.pdf' } });

    expect(within(dialog).getByText('Звіт.pdf.docx')).toBeTruthy();
    expect(within(dialog).getByText(/тип файла \.docx не зміниться/)).toBeTruthy();
  });

  it('reveals extension editing only in advanced mode and warns before removal', () => {
    const { dialog, onResolve } = renderRename({ originalName: 'data.csv', siblingNames: [] });
    expect(within(dialog).queryByLabelText('Розширення')).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Змінити розширення' }));
    const extension = within(dialog).getByLabelText('Розширення') as HTMLInputElement;
    expect(extension.value).toBe('csv');
    expect(document.activeElement).toBe(extension);

    fireEvent.change(extension, { target: { value: '' } });
    expect(within(dialog).getByRole('alert').textContent).toContain('без розширення');
    expect(within(dialog).getByText('data', { selector: 'strong' })).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    expect(onResolve).toHaveBeenCalledWith(expect.objectContaining({
      name: 'data', extensionChanged: true, advanced: true,
    }));
  });

  it('protects a whole-name dotfile until advanced full-name editing', () => {
    const { dialog, onResolve } = renderRename({ originalName: '.gitignore', siblingNames: [] });
    const input = within(dialog).getByLabelText('Нова назва') as HTMLInputElement;
    expect(input.value).toBe('.gitignore');
    expect(input.disabled).toBe(true);
    expect(within(dialog).getByText(/сама визначає тип файла/)).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Змінити розширення' }));
    const fullName = within(dialog).getByLabelText('Повна назва файла');
    fireEvent.change(fullName, { target: { value: '.dockerignore' } });
    expect(within(dialog).getByRole('alert').textContent).toContain('може перестати відкриватися');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    expect(onResolve).toHaveBeenCalledWith(expect.objectContaining({
      name: '.dockerignore', extensionChanged: true, advanced: true,
    }));
  });

  it('renames a dotted folder as one name without an extension mode', () => {
    const { dialog, onResolve } = renderRename({
      title: 'Перейменувати папку', originalName: 'Reports.2026', nodeKind: 'folder', siblingNames: [],
    });
    const input = within(dialog).getByLabelText('Нова назва') as HTMLInputElement;
    expect(input.value).toBe('Reports.2026');
    expect(within(dialog).queryByRole('button', { name: 'Змінити розширення' })).toBeNull();

    fireEvent.change(input, { target: { value: 'Reports.2027.final' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    expect(onResolve).toHaveBeenCalledWith(expect.objectContaining({ name: 'Reports.2027.final', advanced: false }));
  });

  it('blocks collisions and invalid names, and Escape cancels', () => {
    const { dialog, onResolve } = renderRename();
    const input = within(dialog).getByLabelText('Нова назва');
    const save = within(dialog).getByRole('button', { name: 'Зберегти' }) as HTMLButtonElement;

    fireEvent.change(input, { target: { value: 'Інший' } });
    expect(within(dialog).getByRole('alert').textContent).toContain('вже є елемент «Інший.docx»');
    expect(save.disabled).toBe(true);

    fireEvent.change(input, { target: { value: 'folder/name' } });
    expect(within(dialog).getByRole('alert').textContent).toContain('не може містити символи');
    expect(save.disabled).toBe(true);

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onResolve).toHaveBeenCalledWith(null);
  });

  it('does not offer extension changes for a Markdown note', () => {
    const { dialog } = renderRename({
      originalName: 'Note.md', siblingNames: [], preserveExtensionReason: 'Розширення нотатки .md збережеться.',
    });
    expect(within(dialog).getByLabelText('Розширення .md не змінюється')).toBeTruthy();
    expect(within(dialog).getByText('Розширення нотатки .md збережеться.')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Змінити розширення' })).toBeNull();
  });
});

describe('choice dialog', () => {
  it('focuses the safe choice, returns choice ids and null on Escape', () => {
    const onResolve = vi.fn();
    render(
      <WorkspaceActionDialog
        request={{
          id: 2,
          type: 'choice',
          title: 'Схоже на секрети',
          message: 'Файли схожі на секрети.',
          details: '• .env',
          warning: true,
          choices: [
            { id: 'skip', label: 'Пропустити ці файли', tone: 'primary', autofocus: true },
            { id: 'include', label: 'Імпортувати включно з ними', tone: 'danger' },
          ],
          cancelLabel: 'Скасувати імпорт',
        }}
        onResolve={onResolve}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: 'Схоже на секрети' });
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Пропустити ці файли' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Імпортувати включно з ними' }));
    expect(onResolve).toHaveBeenCalledWith('include');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onResolve).toHaveBeenCalledWith(null);
  });
});

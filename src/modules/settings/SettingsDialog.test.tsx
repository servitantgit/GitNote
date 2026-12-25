import { cleanup, fireEvent, render, screen, } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES } from './preferences';
import { SettingsDialog } from './SettingsDialog';

afterEach(cleanup);

function renderDialog(overrides: Partial<Parameters<typeof SettingsDialog>[0]> = {}) {
  const props = {
    preferences: { ...DEFAULT_PREFERENCES },
    onChange: vi.fn(),
    onReset: vi.fn(),
    onDownloadLocalBackup: vi.fn(async () => 'Архів завантажено'),
    onClose: vi.fn(),
    ...overrides,
  };
  render(<SettingsDialog {...props} />);
  return props;
}

describe('SettingsDialog', () => {
  it('labels shared editor controls separately from Markdown-only controls', () => {
    renderDialog();

    expect(screen.getByRole('heading', { name: 'Редактор' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Markdown' })).toBeTruthy();
    expect(screen.getByLabelText('Відступ клавішею Tab')).toBeTruthy();
    expect(screen.getByLabelText('Ширина табуляції')).toBeTruthy();
    expect(screen.getByLabelText('Перевіряти правопис')).toBeTruthy();
    expect(screen.getByText(/TXT, CSV, коді, dotfiles та конфігах/)).toBeTruthy();
  });

  it('reports indentation, spellcheck and background indexing changes', () => {
    const props = renderDialog();

    fireEvent.change(screen.getByLabelText('Відступ клавішею Tab'), { target: { value: 'spaces' } });
    expect(props.onChange).toHaveBeenLastCalledWith(expect.objectContaining({ indentationStyle: 'spaces' }));

    fireEvent.change(screen.getByLabelText('Ширина табуляції'), { target: { value: '2' } });
    expect(props.onChange).toHaveBeenLastCalledWith(expect.objectContaining({ tabWidth: 2 }));

    fireEvent.click(screen.getByLabelText('Перевіряти правопис'));
    expect(props.onChange).toHaveBeenLastCalledWith(expect.objectContaining({ spellcheck: true }));

    fireEvent.click(screen.getByLabelText('Індексувати невідкриті файли GitHub у фоні'));
    expect(props.onChange).toHaveBeenLastCalledWith(expect.objectContaining({ backgroundSearchIndexing: false }));
    expect(screen.getByText(/Пошук усе одно зможе знайти їх/)).toBeTruthy();
  });

  it('requires confirmation before resetting and says data is kept', () => {
    const props = renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Скинути налаштування' }));
    expect(screen.getByText(/Документи, робочий простір і пошуковий кеш не видаляються/)).toBeTruthy();
    expect(props.onReset).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Скасувати' }));
    expect(props.onReset).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Скинути налаштування' }));
    fireEvent.click(screen.getByRole('button', { name: 'Так, скинути' }));
    expect(props.onReset).toHaveBeenCalledOnce();
  });
});

describe('SettingsDialog local backup', () => {
  it('shows scope, secret warning and completion summary', async () => {
    const props = renderDialog();
    expect(screen.getByText(/GitHub-робочі простори, налаштування й токени до архіву не входять/)).toBeTruthy();
    expect(screen.getByText(/\.env чи інші секрети/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Завантажити резервну копію (.zip)' }));
    expect(await screen.findByText('Архів завантажено')).toBeTruthy();
    expect(props.onDownloadLocalBackup).toHaveBeenCalledOnce();
  });
});

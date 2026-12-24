import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BinaryDocumentRecord } from '../../core/domain/document-source';
import { applyPlainTextIndentation, TextDocumentViewer } from './TextDocumentViewer';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function createTextDocument(content: Blob, title = 'notes.txt'): BinaryDocumentRecord {
  return {
    id: 'text-document-1',
    repositoryId: 'local-workspace',
    title,
    path: `Documents/${title}`,
    mediaType: 'text/plain',
    size: content.size,
    content,
    syncState: 'local',
    createdAt: 1,
    updatedAt: 1,
  };
}

function renderViewer(document: BinaryDocumentRecord, overrides: Partial<Parameters<typeof TextDocumentViewer>[0]> = {}) {
  const props = {
    document,
    editable: true,
    onSave: vi.fn().mockResolvedValue(undefined),
    onDirtyChange: vi.fn(),
    onError: vi.fn(),
    printRequest: 0,
    downloadRequest: 0,
    saveRequest: 0,
    onSaveRequestHandled: vi.fn(),
    ...overrides,
  };
  const view = render(<TextDocumentViewer {...props} />);
  return { props, view };
}

describe('TextDocumentViewer', () => {
  it('opens a .txt file as readable editable text instead of the unsupported fallback', async () => {
    renderViewer(createTextDocument(new Blob(['перший рядок\nдругий рядок'], { type: 'text/plain' })));

    const editor = await screen.findByTestId('text-document-editor') as HTMLTextAreaElement;
    expect(editor.value).toBe('перший рядок\nдругий рядок');
    expect(editor.readOnly).toBe(false);
    expect(screen.getByText(/UTF-8 · LF/)).toBeTruthy();
  });

  it('marks edits dirty and saves them through the shared save request', async () => {
    const { props, view } = renderViewer(createTextDocument(new Blob(['старий текст'], { type: 'text/plain' })));
    const editor = await screen.findByTestId('text-document-editor');

    fireEvent.change(editor, { target: { value: 'новий текст' } });
    expect(props.onDirtyChange).toHaveBeenLastCalledWith(true);

    view.rerender(<TextDocumentViewer {...props} saveRequest={1} />);
    await waitFor(() => expect(props.onSave).toHaveBeenCalledOnce());
    const saved = (props.onSave as ReturnType<typeof vi.fn>).mock.calls[0][0] as Blob;
    expect(await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result as string); reader.onerror = () => reject(reader.error); reader.readAsText(saved); })).toBe('новий текст');
    expect(props.onSaveRequestHandled).toHaveBeenCalledOnce();
    expect(props.onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it('saves an untouched Windows-1251 CRLF file byte-for-byte', async () => {
    // «Привіт\r\n» in Windows-1251.
    const originalBytes = new Uint8Array([0xcf, 0xf0, 0xe8, 0xe2, 0xb3, 0xf2, 0x0d, 0x0a]);
    const { props, view } = renderViewer(createTextDocument(new Blob([originalBytes], { type: 'text/plain' })));
    const editor = await screen.findByTestId('text-document-editor') as HTMLTextAreaElement;
    expect(editor.value).toBe('Привіт\n');
    expect(screen.getByText(/Windows-1251 · CRLF/)).toBeTruthy();

    view.rerender(<TextDocumentViewer {...props} saveRequest={1} />);
    await waitFor(() => expect(props.onSave).toHaveBeenCalledOnce());
    const saved = (props.onSave as ReturnType<typeof vi.fn>).mock.calls[0][0] as Blob;
    expect([...new Uint8Array(await new Promise<ArrayBuffer>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result as ArrayBuffer); reader.onerror = () => reject(reader.error); reader.readAsArrayBuffer(saved); }))]).toEqual([...originalBytes]);
  });


  it('applies shared font, wrapping, line-number, tab-width and spellcheck settings', async () => {
    renderViewer(createTextDocument(new Blob(['перший\nдругий'], { type: 'text/plain' })), {
      editorSettings: {
        fontSize: 17,
        lineWrapping: false,
        lineNumbers: true,
        tabWidth: 2,
        indentationStyle: 'spaces',
        spellcheck: true,
      },
    });

    const editor = await screen.findByTestId('text-document-editor') as HTMLTextAreaElement;
    expect(editor.style.fontSize).toBe('17px');
    expect(editor.style.whiteSpace).toBe('pre');
    expect(editor.wrap).toBe('off');
    expect(editor.style.tabSize).toBe('2');
    expect(editor.getAttribute('spellcheck')).toBe('true');
    expect(screen.getByTestId('text-document-line-numbers').textContent).toContain('1');
    expect(screen.getByTestId('text-document-line-numbers').textContent).toContain('2');
  });

  it('hides line numbers and wraps long lines when those settings say so', async () => {
    renderViewer(createTextDocument(new Blob(['довгий рядок'], { type: 'text/plain' })), {
      editorSettings: {
        fontSize: 13,
        lineWrapping: true,
        lineNumbers: false,
        tabWidth: 4,
        indentationStyle: 'tabs',
        spellcheck: false,
      },
    });

    const editor = await screen.findByTestId('text-document-editor') as HTMLTextAreaElement;
    expect(editor.style.whiteSpace).toBe('pre-wrap');
    expect(editor.wrap).toBe('soft');
    expect(editor.getAttribute('spellcheck')).toBe('false');
    expect(screen.queryByTestId('text-document-line-numbers')).toBeNull();
  });

  it('inserts a tab or spaces to the next tab stop from the Tab key', async () => {
    const { props } = renderViewer(createTextDocument(new Blob(['ab'], { type: 'text/plain' })), {
      editorSettings: {
        fontSize: 13,
        lineWrapping: true,
        lineNumbers: false,
        tabWidth: 4,
        indentationStyle: 'spaces',
        spellcheck: false,
      },
    });
    const editor = await screen.findByTestId('text-document-editor') as HTMLTextAreaElement;
    editor.focus();
    editor.setSelectionRange(1, 1);
    fireEvent.keyDown(editor, { key: 'Tab' });
    expect(editor.value).toBe('a   b');
    expect(props.onDirtyChange).toHaveBeenLastCalledWith(true);
  });

  it('indents and outdents every line in a multi-line selection', () => {
    const settings = { tabWidth: 2, indentationStyle: 'spaces' as const };
    const indented = applyPlainTextIndentation('one\ntwo', 0, 7, settings);
    expect(indented.value).toBe('  one\n  two');
    expect(indented.selectionStart).toBe(2);
    expect(indented.selectionEnd).toBe(11);

    const outdented = applyPlainTextIndentation(indented.value, indented.selectionStart, indented.selectionEnd, settings, true);
    expect(outdented.value).toBe('one\ntwo');

    expect(applyPlainTextIndentation('one', 0, 0, { tabWidth: 4, indentationStyle: 'tabs' }).value)
      .toBe('\tone');
  });

  it('shows an honest error for binary bytes instead of garbage text', async () => {
    renderViewer(createTextDocument(new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00])], { type: 'text/plain' })));

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText(/Не вдалося прочитати цей текстовий файл/)).toBeTruthy();
    expect(screen.queryByTestId('text-document-editor')).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import {
  classifySaveShortcutTarget,
  isSaveShortcut,
  shouldRunSaveShortcut,
  type SaveShortcutEvent,
} from './save-shortcut';

const event = (overrides: Partial<SaveShortcutEvent> = {}): SaveShortcutEvent => ({
  key: 's',
  code: 'KeyS',
  ctrlKey: true,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...overrides,
});

function element(html: string): Element {
  const host = document.createElement('div');
  host.innerHTML = html;
  return host.firstElementChild!;
}

describe('save shortcut', () => {
  it('recognizes Ctrl+S and Cmd+S, including a non-Latin layout by physical key', () => {
    expect(isSaveShortcut(event())).toBe(true);
    expect(isSaveShortcut(event({ ctrlKey: false, metaKey: true }))).toBe(true);
    expect(isSaveShortcut(event({ key: 'і' }))).toBe(true);
    expect(isSaveShortcut(event({ key: 'S', code: undefined }))).toBe(true);
  });

  it('does not reinterpret Alt/Shift variants or plain S as Save', () => {
    expect(isSaveShortcut(event({ altKey: true }))).toBe(false);
    expect(isSaveShortcut(event({ shiftKey: true }))).toBe(false);
    expect(isSaveShortcut(event({ ctrlKey: false }))).toBe(false);
    expect(isSaveShortcut(event({ key: 'f', code: 'KeyF' }))).toBe(false);
  });

  it('classifies dialogs, ordinary inputs, editor surfaces and app chrome', () => {
    const dialogInput = element('<section role="dialog"><input></section>').querySelector('input');
    const titleInput = element('<div><input aria-label="Назва нотатки"></div>').querySelector('input');
    const markdown = element('<div class="cm-editor"><div class="cm-content" contenteditable="true"></div></div>')
      .querySelector('.cm-content');
    const textEditor = element('<div class="text-document-viewer"><textarea class="text-document-editor"></textarea></div>')
      .querySelector('textarea');
    const officeCell = element('<div class="office-document-viewer"><textarea class="de-fx-input"></textarea></div>')
      .querySelector('textarea');
    const officeMenuItem = element('<div class="office-document-viewer"><div role="menu"><button>Дія</button></div></div>')
      .querySelector('button');
    const treeButton = element('<div><button>Файл</button></div>').querySelector('button');

    expect(classifySaveShortcutTarget(dialogInput)).toBe('dialog');
    expect(classifySaveShortcutTarget(titleInput)).toBe('ordinary-input');
    expect(classifySaveShortcutTarget(markdown)).toBe('editor');
    expect(classifySaveShortcutTarget(textEditor)).toBe('editor');
    expect(classifySaveShortcutTarget(officeCell)).toBe('editor');
    expect(classifySaveShortcutTarget(officeMenuItem)).toBe('dialog');
    expect(classifySaveShortcutTarget(treeButton)).toBe('app');
    expect(classifySaveShortcutTarget(document.body)).toBe('app');
  });

  it('runs only outside dialogs/inputs/overlays and never on key repeat or IME composition', () => {
    const editor = element('<div class="cm-content"></div>');
    const input = element('<input>');
    expect(shouldRunSaveShortcut(event(), editor, false)).toBe(true);
    expect(shouldRunSaveShortcut(event(), input, false)).toBe(false);
    expect(shouldRunSaveShortcut(event(), editor, true)).toBe(false);
    expect(shouldRunSaveShortcut(event({ repeat: true }), editor, false)).toBe(false);
    expect(shouldRunSaveShortcut(event({ isComposing: true }), editor, false)).toBe(false);
  });
});

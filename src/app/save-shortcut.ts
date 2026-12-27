export interface SaveShortcutEvent {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
}

export type SaveShortcutTargetContext = 'dialog' | 'ordinary-input' | 'editor' | 'app';

/**
 * Ctrl+S / Cmd+S only. `code` keeps the shortcut on the physical S key in
 * non-Latin layouts; Alt/Shift variants stay available to the browser and
 * editor instead of being silently reinterpreted as the main Save action.
 */
export function isSaveShortcut(event: SaveShortcutEvent): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false;
  return event.code === 'KeyS' || event.key.toLocaleLowerCase() === 's';
}

const EDITOR_SURFACE_SELECTOR = [
  '.cm-content',
  '.text-document-editor',
  '.office-document-viewer',
  '.html-document-viewer',
  '.editor-frame',
].join(', ');

const DIALOG_SELECTOR = '[role="dialog"], [aria-modal="true"]';
const MENU_SELECTOR = '[role="menu"], [role="listbox"]';

/**
 * Classifies where Ctrl/Cmd+S landed. Dialogs and ordinary form fields are
 * never saved behind the user's back; editor surfaces (including Office and
 * HTML viewer controls that belong to the document) and ordinary app chrome
 * may run the same Save action as the document header.
 */
export function classifySaveShortcutTarget(target: EventTarget | null): SaveShortcutTargetContext {
  if (!(target instanceof Element)) return 'app';
  if (target.closest(DIALOG_SELECTOR)) return 'dialog';
  if (target.closest(EDITOR_SURFACE_SELECTOR)) {
    // A menu/popover opened from inside a viewer is still a decision point,
    // not the document surface itself.
    if (target.closest(MENU_SELECTOR)) return 'dialog';
    return 'editor';
  }
  if (target.closest(MENU_SELECTOR)) return 'dialog';
  const editable = target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]');
  if (editable) return 'ordinary-input';
  return 'app';
}

export function shouldRunSaveShortcut(
  event: SaveShortcutEvent,
  target: EventTarget | null,
  overlayOpen: boolean,
): boolean {
  if (!isSaveShortcut(event) || event.repeat || event.isComposing || overlayOpen) return false;
  const context = classifySaveShortcutTarget(target);
  return context === 'editor' || context === 'app';
}

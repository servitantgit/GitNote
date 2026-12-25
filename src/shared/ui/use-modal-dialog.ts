import { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR = [
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  'a[href]:not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Keeps keyboard focus inside a modal and restores it to the opener on close. */
export function useModalDialog<T extends HTMLElement>(enabled = true, returnFocusTo?: HTMLElement | null) {
  const dialogRef = useRef<T>(null);

  useEffect(() => {
    if (!enabled) return;
    const dialog = dialogRef.current;
    if (!dialog) return;

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const getFocusable = () => Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
      .filter(element => !element.hasAttribute('hidden')
        && element.getAttribute('aria-hidden') !== 'true'
        && element.getClientRects().length > 0);

    const focusable = getFocusable();
    const preferredFocus = dialog.querySelector<HTMLElement>('[data-modal-autofocus]:not([disabled])');
    const initialFocus = preferredFocus && !preferredFocus.hasAttribute('hidden')
      ? preferredFocus
      : focusable[0] ?? dialog;
    initialFocus.focus();

    const keepFocusInside = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const items = getFocusable();
      if (items.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialog.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', keepFocusInside);
    return () => {
      document.removeEventListener('keydown', keepFocusInside);
      if (returnFocusTo?.isConnected) returnFocusTo.focus();
      else if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [enabled, returnFocusTo]);

  return dialogRef;
}

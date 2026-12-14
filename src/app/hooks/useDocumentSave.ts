import { useRef, useState } from 'react';

export type DocumentSaveState = 'loading' | 'saved' | 'pending' | 'saving' | 'error';

export function useDocumentSave() {
  const [saveState, setSaveState] = useState<DocumentSaveState>('loading');
  const sequence = useRef(0);
  const timer = useRef<number | null>(null);
  const dirtyNoteIds = useRef(new Set<string>());
  const dirtyTitleNoteIds = useRef(new Set<string>());

  const markContentDirty = (id: string) => dirtyNoteIds.current.add(id);
  const markTitleDirty = (id: string) => dirtyTitleNoteIds.current.add(id);
  const clearDirty = (id: string) => {
    dirtyNoteIds.current.delete(id);
    dirtyTitleNoteIds.current.delete(id);
  };
  const hasPending = () => dirtyNoteIds.current.size > 0 || dirtyTitleNoteIds.current.size > 0;

  const invalidatePendingSave = () => {
    sequence.current += 1;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    return sequence.current;
  };

  return {
    saveState,
    setSaveState,
    sequence,
    timer,
    dirtyNoteIds,
    dirtyTitleNoteIds,
    markContentDirty,
    markTitleDirty,
    clearDirty,
    hasPending,
    invalidatePendingSave,
  };
}

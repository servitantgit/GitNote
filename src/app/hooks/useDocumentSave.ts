import { useCallback, useRef, useState } from 'react';
import { transitionDocumentStatus, type DocumentWorkflowEvent, type DocumentWorkflowStatus } from '../../core/domain/workflow-status';

export type DocumentSaveState = 'loading' | 'saved' | 'pending' | 'saving' | 'error';

export function useDocumentSave() {
  const [saveState, setSaveState] = useState<DocumentSaveState>('loading');
  const sequence = useRef(0);
  const timer = useRef<number | null>(null);
  const dirtyNoteIds = useRef(new Set<string>());
  const dirtyTitleNoteIds = useRef(new Set<string>());
  const [documentStatuses, setDocumentStatuses] = useState<Record<string, DocumentWorkflowStatus>>({});

  const transitionDocument = useCallback((id: string, event: DocumentWorkflowEvent) => {
    setDocumentStatuses(current => ({
      ...current,
      [id]: transitionDocumentStatus(current[id] ?? 'clean', event),
    }));
  }, []);
  const markContentDirty = useCallback((id: string) => {
    dirtyNoteIds.current.add(id);
    transitionDocument(id, { type: 'edit' });
  }, [transitionDocument]);
  const markTitleDirty = useCallback((id: string) => {
    dirtyTitleNoteIds.current.add(id);
    transitionDocument(id, { type: 'edit' });
  }, [transitionDocument]);
  const clearDirty = useCallback((id: string) => {
    dirtyNoteIds.current.delete(id);
    dirtyTitleNoteIds.current.delete(id);
    transitionDocument(id, { type: 'save-success' });
  }, [transitionDocument]);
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
    documentStatuses,
    transitionDocument,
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

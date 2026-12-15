import { useCallback, useRef, useState } from 'react';
import { transitionDocumentStatus, type DocumentWorkflowEvent, type DocumentWorkflowStatus } from '../../core/domain/workflow-status';

export type DocumentSaveState = 'loading' | 'saved' | 'pending' | 'saving' | 'error';

export function useDocumentSave() {
  const [saveState, setSaveState] = useState<DocumentSaveState>('loading');
  const sequence = useRef(0);
  const timer = useRef<number | null>(null);
  const dirtyNoteIds = useRef(new Set<string>());
  const dirtyTitleNoteIds = useRef(new Set<string>());
  const dirtyGenerations = useRef(new Map<string, number>());
  const [documentStatuses, setDocumentStatuses] = useState<Record<string, DocumentWorkflowStatus>>({});

  const transitionDocument = useCallback((id: string, event: DocumentWorkflowEvent) => {
    setDocumentStatuses(current => ({
      ...current,
      [id]: transitionDocumentStatus(current[id] ?? 'clean', event),
    }));
  }, []);
  const markContentDirty = useCallback((id: string) => {
    dirtyGenerations.current.set(id, (dirtyGenerations.current.get(id) ?? 0) + 1);
    dirtyNoteIds.current.add(id);
    transitionDocument(id, { type: 'edit' });
  }, [transitionDocument]);
  const markTitleDirty = useCallback((id: string) => {
    dirtyGenerations.current.set(id, (dirtyGenerations.current.get(id) ?? 0) + 1);
    dirtyTitleNoteIds.current.add(id);
    transitionDocument(id, { type: 'edit' });
  }, [transitionDocument]);
  const clearDirty = useCallback((id: string) => {
    dirtyNoteIds.current.delete(id);
    dirtyTitleNoteIds.current.delete(id);
    transitionDocument(id, { type: 'save-success' });
  }, [transitionDocument]);

  const hasPending = useCallback(() => dirtyNoteIds.current.size > 0 || dirtyTitleNoteIds.current.size > 0, []);

  const scheduleAutosave = useCallback(<T extends { id: string }>(
    items: T[],
    operation: (item: T) => Promise<void>,
    onSaved: (item: T) => void,
    onError: (error: unknown) => void,
  ) => {
    const currentSequence = ++sequence.current;
    setSaveState('pending');
    const scheduledTimer = window.setTimeout(() => {
      timer.current = null;
      setSaveState('saving');
      items.forEach(item => transitionDocument(item.id, { type: 'save-start' }));
      void Promise.all(items.map(item => operation(item)))
        .then(() => {
          if (sequence.current !== currentSequence) return;
          items.forEach(item => onSaved(item));
          setSaveState(hasPending() ? 'pending' : 'saved');
        })
        .catch(error => {
          if (sequence.current !== currentSequence) return;
          items.forEach(item => transitionDocument(item.id, { type: 'save-failure' }));
          setSaveState('error');
          onError(error);
        });
    }, 350);
    timer.current = scheduledTimer;
    return () => {
      window.clearTimeout(scheduledTimer);
      if (timer.current === scheduledTimer) timer.current = null;
    };
  }, [hasPending, transitionDocument]);


  const flushSave = useCallback(async <T extends { id: string }>(
    items: T[],
    operation: (item: T) => Promise<void>,
    onSaved: (item: T) => void,
  ) => {
    if (saveState === 'saving') throw new Error('Дочекайтеся завершення поточного збереження.');
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    sequence.current += 1;
    if (items.length === 0) return;
    const capturedGenerations = new Map(items.map(item => [
      item.id,
      dirtyGenerations.current.get(item.id) ?? 0,
    ]));
    setSaveState('saving');
    items.forEach(item => transitionDocument(item.id, { type: 'save-start' }));
    try {
      await Promise.all(items.map(item => operation(item)));
      items.forEach(item => {
        const capturedGeneration = capturedGenerations.get(item.id);
        const currentGeneration = dirtyGenerations.current.get(item.id) ?? 0;
        if (currentGeneration === capturedGeneration) onSaved(item);
      });
      setSaveState(hasPending() ? 'pending' : 'saved');
    } catch (error) {
      items.forEach(item => transitionDocument(item.id, { type: 'save-failure' }));
      setSaveState('error');
      throw error;
    }
  }, [hasPending, saveState, transitionDocument]);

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
    scheduleAutosave,
    flushSave,
    invalidatePendingSave,
  };
}

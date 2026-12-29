import { useCallback, useRef, useState } from 'react';
import { transitionDocumentStatus, type DocumentWorkflowEvent, type DocumentWorkflowStatus } from '../../core/domain/workflow-status';
import type { DocumentVersion } from '../../core/domain/document-source';

export type DocumentSaveState = 'loading' | 'saved' | 'pending' | 'saving' | 'error';

export function useDocumentSave() {
  const [saveState, setSaveState] = useState<DocumentSaveState>('loading');
  const sequence = useRef(0);
  const timer = useRef<number | null>(null);
  const dirtyNoteIds = useRef(new Set<string>());
  const dirtyTitleNoteIds = useRef(new Set<string>());
  const dirtyGenerations = useRef(new Map<string, number>());
  const persistedVersions = useRef(new Map<string, DocumentVersion>());
  // Content as of the last clean state, captured before the first edit of a
  // burst. Typing back to exactly this text is not a change: the editor
  // compares against it and clears content dirtiness instead of leaving a
  // phantom modified file whose diff is empty.
  const cleanContentBaselines = useRef(new Map<string, string>());
  const [pausedNoteIds, setPausedNoteIds] = useState<ReadonlySet<string>>(new Set());
  const pausedNoteIdsRef = useRef<ReadonlySet<string>>(new Set());
  const [documentStatuses, setDocumentStatuses] = useState<Record<string, DocumentWorkflowStatus>>({});

  const capturePersistedVersion = useCallback((id: string, version: DocumentVersion) => {
    // Only the first edit after a clean state fixes the expected version;
    // later keystrokes must keep expecting the same stored record.
    if (dirtyNoteIds.current.has(id) || dirtyTitleNoteIds.current.has(id)) return;
    const existing = persistedVersions.current.get(id);
    if (existing && existing.updatedAt > version.updatedAt) {
      // The in-memory note still carries the pre-save edit timestamp, while
      // the stored record was stamped at save time: the remembered version
      // is newer and must not be rolled back, or the next edit burst would
      // false-stale against our own save. Same-window commit/rename update
      // baseSha/path/syncState in the note without moving its timestamp, so
      // take those fields from the note and keep the stored timestamp.
      persistedVersions.current.set(id, {
        ...version,
        updatedAt: existing.updatedAt,
        path: version.path ?? existing.path,
        // The note's syncState still says "dirty" from the edit that was
        // just saved; the stored record may say "local". Only a clean or
        // conflict state carries new information (commit / remote check).
        syncState: version.syncState === 'clean' || version.syncState === 'conflict'
          ? version.syncState
          : existing.syncState,
      });
      return;
    }
    persistedVersions.current.set(id, version);
  }, []);
  const rememberPersistedVersion = useCallback((id: string, version: DocumentVersion, force = false) => {
    if (!force && (dirtyNoteIds.current.has(id) || dirtyTitleNoteIds.current.has(id))) return;
    persistedVersions.current.set(id, version);
  }, []);
  const getPersistedVersion = useCallback((id: string) => persistedVersions.current.get(id), []);
  const forgetPersistedVersion = useCallback((id: string) => { persistedVersions.current.delete(id); }, []);
  const pauseNoteSave = useCallback((id: string) => {
    if (pausedNoteIdsRef.current.has(id)) return;
    const next = new Set(pausedNoteIdsRef.current); next.add(id);
    pausedNoteIdsRef.current = next; setPausedNoteIds(next);
  }, []);
  const resumeNoteSave = useCallback((id: string) => {
    if (!pausedNoteIdsRef.current.has(id)) return;
    const next = new Set(pausedNoteIdsRef.current); next.delete(id);
    pausedNoteIdsRef.current = next; setPausedNoteIds(next);
  }, []);

  const transitionDocument = useCallback((id: string, event: DocumentWorkflowEvent) => {
    setDocumentStatuses(current => ({
      ...current,
      [id]: transitionDocumentStatus(current[id] ?? 'clean', event),
    }));
  }, []);
  const markContentDirty = useCallback((id: string, version?: DocumentVersion) => {
    if (version) capturePersistedVersion(id, version);
    dirtyGenerations.current.set(id, (dirtyGenerations.current.get(id) ?? 0) + 1);
    dirtyNoteIds.current.add(id);
    transitionDocument(id, { type: 'edit' });
  }, [capturePersistedVersion, transitionDocument]);
  const markTitleDirty = useCallback((id: string, version?: DocumentVersion) => {
    if (version) capturePersistedVersion(id, version);
    dirtyGenerations.current.set(id, (dirtyGenerations.current.get(id) ?? 0) + 1);
    dirtyTitleNoteIds.current.add(id);
    transitionDocument(id, { type: 'edit' });
  }, [capturePersistedVersion, transitionDocument]);
  const captureCleanContent = useCallback((id: string, content: string) => {
    cleanContentBaselines.current.set(id, content);
  }, []);
  const getCleanContent = useCallback((id: string) => cleanContentBaselines.current.get(id), []);
  const getDirtyGeneration = useCallback((id: string) => dirtyGenerations.current.get(id) ?? 0, []);
  /** Content returned to the clean baseline: clear only content dirtiness. */
  const clearContentDirty = useCallback((id: string) => {
    dirtyNoteIds.current.delete(id);
    // Invalidate any autosave snapshot of the intermediate edit still in
    // flight, so its completion cannot resurrect the phantom change.
    dirtyGenerations.current.set(id, (dirtyGenerations.current.get(id) ?? 0) + 1);
    if (!dirtyTitleNoteIds.current.has(id)) transitionDocument(id, { type: 'save-success' });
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
      const capturedGenerations = new Map(items.map(item => [
        item.id,
        dirtyGenerations.current.get(item.id) ?? 0,
      ]));
      items.forEach(item => transitionDocument(item.id, { type: 'save-start' }));
      void Promise.allSettled(items.map(item => operation(item)))
        .then(results => {
          if (sequence.current !== currentSequence) return;
          // One stale note must not keep the others dirty: they did save.
          let firstError: unknown;
          results.forEach((result, index) => {
            const item = items[index];
            if (result.status === 'fulfilled') {
              // An edit that landed while this save was in flight is not
              // saved yet: keep it dirty for the next autosave instead of
              // clearing it and false-staling against our own write.
              const capturedGeneration = capturedGenerations.get(item.id);
              const currentGeneration = dirtyGenerations.current.get(item.id) ?? 0;
              if (currentGeneration === capturedGeneration) onSaved(item);
            }
            else {
              transitionDocument(item.id, { type: 'save-failure' });
              firstError ??= result.reason;
            }
          });
          if (firstError !== undefined) {
            setSaveState('error');
            onError(firstError);
          } else {
            setSaveState(hasPending() ? 'pending' : 'saved');
          }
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
    const results = await Promise.allSettled(items.map(item => operation(item)));
    let firstError: unknown;
    results.forEach((result, index) => {
      const item = items[index];
      if (result.status === 'fulfilled') {
        const capturedGeneration = capturedGenerations.get(item.id);
        const currentGeneration = dirtyGenerations.current.get(item.id) ?? 0;
        if (currentGeneration === capturedGeneration) onSaved(item);
      } else {
        transitionDocument(item.id, { type: 'save-failure' });
        firstError ??= result.reason;
      }
    });
    if (firstError !== undefined) {
      setSaveState('error');
      throw firstError;
    }
    setSaveState(hasPending() ? 'pending' : 'saved');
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
    captureCleanContent,
    getCleanContent,
    getDirtyGeneration,
    clearContentDirty,
    capturePersistedVersion,
    rememberPersistedVersion,
    getPersistedVersion,
    forgetPersistedVersion,
    pausedNoteIds,
    pausedNoteIdsRef,
    pauseNoteSave,
    resumeNoteSave,
    clearDirty,
    hasPending,
    scheduleAutosave,
    flushSave,
    invalidatePendingSave,
  };
}

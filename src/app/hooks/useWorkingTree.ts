import { useCallback, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { WorkingTreeChange } from '../../core/domain/working-tree';
import { transitionRepositoryStatus, type RepositoryWorkflowStatus } from '../../core/domain/workflow-status';

export interface WorkingTreeState {
  changes: WorkingTreeChange[];
  setChanges: Dispatch<SetStateAction<WorkingTreeChange[]>>;
  loading: boolean;
  setLoading: Dispatch<SetStateAction<boolean>>;
  error: string | null;
  setError: Dispatch<SetStateAction<string | null>>;
  committing: boolean;
  setCommitting: Dispatch<SetStateAction<boolean>>;
  notice: string | null;
  setNotice: Dispatch<SetStateAction<string | null>>;
  status: RepositoryWorkflowStatus;
  runCommit<T>(operation: () => Promise<T>, options?: { getNotice?: (result: T) => string | null; getErrorMessage?: (error: unknown) => string }): Promise<T>;
  refresh(operation: () => Promise<WorkingTreeChange[]>, fallbackMessage?: string): Promise<WorkingTreeChange[]>;
  cancelRefresh(): void;
  reset(): void;
}

/** Owns the Working Tree panel state; Git operations stay in the application service layer. */
export function useWorkingTree(): WorkingTreeState {
  const [changes, setChanges] = useState<WorkingTreeChange[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [committing, setCommitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [status, setStatus] = useState<RepositoryWorkflowStatus>('idle');
  const committingRef = useRef(false);
  const refreshSequenceRef = useRef(0);
  const cancelRefresh = useCallback(() => {
    refreshSequenceRef.current += 1;
    setLoading(false);
  }, []);
  const reset = useCallback(() => {
    cancelRefresh();
    setChanges([]);
    setError(null);
    setNotice(null);
  }, [cancelRefresh]);
  const refresh = useCallback(async (operation: () => Promise<WorkingTreeChange[]>, fallbackMessage = 'Не вдалося прочитати локальні зміни.'): Promise<WorkingTreeChange[]> => {
    const sequence = ++refreshSequenceRef.current;
    setLoading(true);
    setError(null);
    try {
      const nextChanges = await operation();
      if (sequence === refreshSequenceRef.current) setChanges(nextChanges);
      return nextChanges;
    } catch (error) {
      if (sequence === refreshSequenceRef.current) setError(error instanceof Error ? error.message : fallbackMessage);
      throw error;
    } finally {
      if (sequence === refreshSequenceRef.current) setLoading(false);
    }
  }, []);
  const runCommit = useCallback(async <T,>(operation: () => Promise<T>, options?: { getNotice?: (result: T) => string | null; getErrorMessage?: (error: unknown) => string }): Promise<T> => {
    if (committingRef.current) throw new Error('A Working Tree commit is already in progress.');
    committingRef.current = true;
    setCommitting(true);
    setStatus(current => transitionRepositoryStatus(current, { type: 'commit-start' }));
    setError(null);
    setNotice(null);
    try {
      const result = await operation();
      setStatus(current => transitionRepositoryStatus(current, { type: 'commit-success' }));
      if (options?.getNotice) setNotice(options.getNotice(result));
      return result;
    } catch (error) {
      setStatus(current => transitionRepositoryStatus(current, { type: 'commit-failure' }));
      setError(options?.getErrorMessage?.(error) ?? (error instanceof Error ? error.message : 'Не вдалося створити коміт.'));
      throw error;
    } finally {
      committingRef.current = false;
      setCommitting(false);
    }
  }, []);

  return { changes, setChanges, loading, setLoading, error, setError, committing, setCommitting, notice, setNotice, status, runCommit, refresh, cancelRefresh, reset };
}

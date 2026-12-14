import { useCallback, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { WorkingTreeChange } from '../../core/domain/working-tree';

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
  runCommit<T>(operation: () => Promise<T>): Promise<T>;
}

/** Owns the Working Tree panel state; Git operations stay in the application service layer. */
export function useWorkingTree(): WorkingTreeState {
  const [changes, setChanges] = useState<WorkingTreeChange[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [committing, setCommitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const committingRef = useRef(false);
  const runCommit = useCallback(async <T,>(operation: () => Promise<T>): Promise<T> => {
    if (committingRef.current) throw new Error('A Working Tree commit is already in progress.');
    committingRef.current = true;
    setCommitting(true);
    setError(null);
    setNotice(null);
    try {
      return await operation();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Не вдалося створити коміт.');
      throw error;
    } finally {
      committingRef.current = false;
      setCommitting(false);
    }
  }, []);

  return { changes, setChanges, loading, setLoading, error, setError, committing, setCommitting, notice, setNotice, runCommit };
}

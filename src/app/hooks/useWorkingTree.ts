import { useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { WorkingTreeChange } from '../../core/domain/working-tree';

export interface WorkingTreeState {
  changes: WorkingTreeChange[];
  setChanges: Dispatch<SetStateAction<WorkingTreeChange[]>>;
  loading: boolean;
  setLoading: React.Dispatch<React.SetStateAction<boolean>>;
  error: string | null;
  setError: React.Dispatch<React.SetStateAction<string | null>>;
  committing: boolean;
  setCommitting: React.Dispatch<React.SetStateAction<boolean>>;
  notice: string | null;
  setNotice: React.Dispatch<React.SetStateAction<string | null>>;
}

/** Owns the Working Tree panel state; Git operations stay in the application service layer. */
export function useWorkingTree(): WorkingTreeState {
  const [changes, setChanges] = useState<WorkingTreeChange[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [committing, setCommitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  return { changes, setChanges, loading, setLoading, error, setError, committing, setCommitting, notice, setNotice };
}

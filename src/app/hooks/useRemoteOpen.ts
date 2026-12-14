import { useCallback, useRef, useState } from 'react';
import { openRemoteWorkspaceFile, type RemoteFileOpenRequest } from '../services/open-remote-workspace-file';

export interface RemoteFileOpenContext {
  sequence: number;
  isLatest(): boolean;
  setLoading(loading: boolean): void;
}

type RemoteFileOpenOperation = typeof openRemoteWorkspaceFile;

export interface RemoteOpenSession {
  openRemoteFile(request: RemoteFileOpenRequest): Promise<void | null>;
  isLatest(sequence: number): boolean;
  beginOperation(): number;
  invalidate(): void;
  loadingPaths: Set<string>;
}

/** Owns remote file loading, duplicate prevention, sequencing and per-file loading state. */
export function useRemoteOpen(openRemoteFileOperation: RemoteFileOpenOperation = openRemoteWorkspaceFile): RemoteOpenSession {
  const sequenceRef = useRef(0);
  const openingKeysRef = useRef(new Map<string, number>());
  const [loadingPaths, setLoadingPaths] = useState<Set<string>>(() => new Set());

  const isLatest = useCallback((sequence: number) => sequence === sequenceRef.current, []);
  const beginOperation = useCallback(() => ++sequenceRef.current, []);
  const invalidate = useCallback(() => {
    sequenceRef.current += 1;
    openingKeysRef.current.clear();
  }, []);
  const beginFileOpen = useCallback((key: string, preventDuplicate: boolean) => {
    if (preventDuplicate && openingKeysRef.current.has(key)) return null;
    const sequence = ++sequenceRef.current;
    if (preventDuplicate) openingKeysRef.current.set(key, sequence);
    return sequence;
  }, []);
  const setFileLoading = useCallback((key: string, loading: boolean) => {
    setLoadingPaths(current => {
      const next = new Set(current);
      if (loading) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const finishFileOpen = useCallback((key: string, sequence: number) => {
    const currentSequence = openingKeysRef.current.get(key);
    if (currentSequence === sequence) openingKeysRef.current.delete(key);
    if (currentSequence !== undefined && currentSequence !== sequence) return;
    setLoadingPaths(current => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  }, []);

  const runFileOpen = useCallback(async <T,>(
    key: string,
    preventDuplicate: boolean,
    operation: (context: RemoteFileOpenContext) => Promise<T>,
  ): Promise<T | null> => {
    const sequence = beginFileOpen(key, preventDuplicate);
    if (sequence === null) return null;
    try {
      return await operation({
        sequence,
        isLatest: () => isLatest(sequence),
        setLoading: loading => setFileLoading(key, loading),
      });
    } finally {
      finishFileOpen(key, sequence);
    }
  }, [beginFileOpen, finishFileOpen, isLatest, setFileLoading]);

  const openRemoteFile = useCallback((request: RemoteFileOpenRequest) => {
    const key = `${request.node.repositoryId}\u0000${request.node.path}`;
    return runFileOpen(key, true, async context => {
      try {
        await openRemoteFileOperation(request, context);
      } catch (error) {
        if (context.isLatest()) throw error;
      }
    });
  }, [openRemoteFileOperation, runFileOpen]);

  return { openRemoteFile, isLatest, beginOperation, invalidate, loadingPaths };
}

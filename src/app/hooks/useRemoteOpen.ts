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
  const loadingCountsRef = useRef(new Map<string, number>());
  const loadingGenerationRef = useRef(0);
  const [loadingPaths, setLoadingPaths] = useState<Set<string>>(() => new Set());

  const isLatest = useCallback((sequence: number) => sequence === sequenceRef.current, []);
  const beginOperation = useCallback(() => ++sequenceRef.current, []);
  const invalidate = useCallback(() => {
    sequenceRef.current += 1;
    loadingGenerationRef.current += 1;
    openingKeysRef.current.clear();
    loadingCountsRef.current.clear();
    setLoadingPaths(new Set());
  }, []);
  const beginFileOpen = useCallback((key: string, preventDuplicate: boolean) => {
    if (preventDuplicate && openingKeysRef.current.has(key)) return null;
    const sequence = ++sequenceRef.current;
    if (preventDuplicate) openingKeysRef.current.set(key, sequence);
    return sequence;
  }, []);
  const changeLoadingCount = useCallback((key: string, delta: 1 | -1) => {
    const currentCount = loadingCountsRef.current.get(key) ?? 0;
    const nextCount = Math.max(0, currentCount + delta);
    if (nextCount === 0) loadingCountsRef.current.delete(key);
    else loadingCountsRef.current.set(key, nextCount);
    setLoadingPaths(current => {
      const alreadyLoading = current.has(key);
      if (nextCount > 0 && alreadyLoading) return current;
      if (nextCount === 0 && !alreadyLoading) return current;
      const next = new Set(current);
      if (nextCount > 0) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const finishFileOpen = useCallback((key: string, sequence: number) => {
    if (openingKeysRef.current.get(key) === sequence) openingKeysRef.current.delete(key);
  }, []);

  const runFileOpen = useCallback(async <T,>(
    operationKey: string,
    loadingKey: string,
    preventDuplicate: boolean,
    operation: (context: RemoteFileOpenContext) => Promise<T>,
  ): Promise<T | null> => {
    const sequence = beginFileOpen(operationKey, preventDuplicate);
    if (sequence === null) return null;
    const generation = loadingGenerationRef.current;
    let isLoading = false;
    const setOperationLoading = (loading: boolean) => {
      if (loading === isLoading) return;
      isLoading = loading;
      if (generation === loadingGenerationRef.current) changeLoadingCount(loadingKey, loading ? 1 : -1);
    };
    try {
      return await operation({
        sequence,
        isLatest: () => isLatest(sequence),
        setLoading: setOperationLoading,
      });
    } finally {
      if (isLoading) setOperationLoading(false);
      finishFileOpen(operationKey, sequence);
    }
  }, [beginFileOpen, changeLoadingCount, finishFileOpen, isLatest]);

  const openRemoteFile = useCallback((request: RemoteFileOpenRequest) => {
    const { repositoryId, path } = request.node;
    const branch = request.repository.selectedBranch;
    const operationKey = `${repositoryId}\u0000${branch}\u0000${path}`;
    const loadingKey = `${repositoryId}\u0000${path}`;
    return runFileOpen(operationKey, loadingKey, true, async context => {
      try {
        await openRemoteFileOperation(request, context);
      } catch (error) {
        if (context.isLatest()) throw error;
      }
    });
  }, [runFileOpen]);

  return { openRemoteFile, isLatest, beginOperation, invalidate, loadingPaths };
}

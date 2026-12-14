import { useCallback, useRef, useState } from 'react';

export interface RemoteOpenSession {
  sequence: number;
  isLatest(sequence: number): boolean;
  invalidate(): void;
  beginFileOpen(key: string, preventDuplicate: boolean): number | null;
  setFileLoading(key: string, loading: boolean): void;
  finishFileOpen(key: string): void;
  loadingPaths: Set<string>;
}

/**
 * Owns the sequencing and per-file lifecycle for lazy remote opens.
 * The caller remains responsible for fetching, materializing and selecting documents.
 */
export function useRemoteOpen(): RemoteOpenSession {
  const sequenceRef = useRef(0);
  const openingKeysRef = useRef(new Set<string>());
  const [loadingPaths, setLoadingPaths] = useState<Set<string>>(() => new Set());

  const isLatest = useCallback((sequence: number) => sequence === sequenceRef.current, []);
  const invalidate = useCallback(() => {
    sequenceRef.current += 1;
  }, []);
  const beginFileOpen = useCallback((key: string, preventDuplicate: boolean) => {
    if (preventDuplicate && openingKeysRef.current.has(key)) return null;
    const sequence = ++sequenceRef.current;
    if (preventDuplicate) openingKeysRef.current.add(key);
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
  const finishFileOpen = useCallback((key: string) => {
    openingKeysRef.current.delete(key);
    setLoadingPaths(current => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  }, []);

  return { sequence: sequenceRef.current, isLatest, invalidate, beginFileOpen, setFileLoading, finishFileOpen, loadingPaths };
}

import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useDocumentSave } from './useDocumentSave';

describe('useDocumentSave', () => {
  afterEach(() => vi.restoreAllMocks());

  it('tracks content and title dirtiness independently and clears both for one document', () => {
    const { result } = renderHook(() => useDocumentSave());
    act(() => {
      result.current.markContentDirty('note-a');
      result.current.markTitleDirty('note-b');
      result.current.markTitleDirty('note-a');
    });

    expect([...result.current.dirtyNoteIds.current]).toEqual(['note-a']);
    expect([...result.current.dirtyTitleNoteIds.current]).toEqual(['note-b', 'note-a']);
    expect(result.current.hasPending()).toBe(true);
    expect(result.current.documentStatuses['note-a']).toBe('dirty');
    expect(result.current.documentStatuses['note-b']).toBe('dirty');

    act(() => result.current.clearDirty('note-a'));
    expect([...result.current.dirtyNoteIds.current]).toEqual([]);
    expect([...result.current.dirtyTitleNoteIds.current]).toEqual(['note-b']);
    expect(result.current.documentStatuses['note-a']).toBe('saved');
    expect(result.current.documentStatuses['note-b']).toBe('dirty');
    expect(result.current.hasPending()).toBe(true);
  });

  it('invalidates an in-flight save and clears its scheduled timer', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useDocumentSave());
    act(() => {
      result.current.timer.current = window.setTimeout(() => undefined, 5000);
    });
    const timer = result.current.timer.current;
    let sequence = 0;
    act(() => { sequence = result.current.invalidatePendingSave(); });

    expect(sequence).toBe(1);
    expect(result.current.sequence.current).toBe(1);
    expect(result.current.timer.current).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(timer).not.toBeNull();
    vi.useRealTimers();
  });
});

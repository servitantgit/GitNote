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


  it('owns the debounced autosave lifecycle and marks documents saved', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useDocumentSave());
    const item = { id: 'note-autosave', updatedAt: 1 };
    const operation = vi.fn(async () => undefined);
    const onSaved = vi.fn(() => result.current.clearDirty(item.id));
    const onError = vi.fn();

    act(() => {
      result.current.markContentDirty(item.id);
      result.current.scheduleAutosave([item], operation, onSaved, onError);
    });
    expect(result.current.saveState).toBe('pending');
    expect(operation).not.toHaveBeenCalled();

    await act(async () => { await vi.runAllTimersAsync(); });
    expect(operation).toHaveBeenCalledWith(item);
    expect(onSaved).toHaveBeenCalledWith(item);
    expect(onError).not.toHaveBeenCalled();
    expect(result.current.saveState).toBe('saved');
    expect(result.current.documentStatuses[item.id]).toBe('saved');
    vi.useRealTimers();
  });

  it('marks autosave failures and reports the original error', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useDocumentSave());
    const item = { id: 'note-failed', updatedAt: 1 };
    const failure = new Error('Storage unavailable');
    const onError = vi.fn();

    act(() => {
      result.current.markContentDirty(item.id);
      result.current.scheduleAutosave([item], async () => { throw failure; }, () => undefined, onError);
    });
    await act(async () => { await vi.runAllTimersAsync(); });

    expect(result.current.saveState).toBe('error');
    expect(result.current.documentStatuses[item.id]).toBe('error');
    expect(onError).toHaveBeenCalledWith(failure);
    vi.useRealTimers();
  });


  it('flushes pending saves immediately and invalidates the debounce timer', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useDocumentSave());
    const item = { id: 'note-flush' };
    const operation = vi.fn(async () => undefined);
    const onSaved = vi.fn(() => result.current.clearDirty(item.id));

    act(() => {
      result.current.markContentDirty(item.id);
      result.current.scheduleAutosave([item], operation, onSaved, vi.fn());
    });
    await act(async () => {
      await result.current.flushSave([item], operation, onSaved);
    });

    expect(operation).toHaveBeenCalledTimes(1);
    expect(result.current.timer.current).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(result.current.saveState).toBe('saved');
    expect(result.current.documentStatuses[item.id]).toBe('saved');
    vi.useRealTimers();
  });

  it('does not clear a newer edit when an older flush finishes', async () => {
    const { result } = renderHook(() => useDocumentSave());
    const item = { id: 'note-edited-during-flush', updatedAt: 1 };
    let resolveOperation!: () => void;
    const operation = vi.fn(() => new Promise<void>(resolve => { resolveOperation = resolve; }));
    const onSaved = vi.fn(() => result.current.clearDirty(item.id));

    act(() => { result.current.markContentDirty(item.id); });
    let flushPromise!: Promise<void>;
    act(() => { flushPromise = result.current.flushSave([item], operation, onSaved); });
    expect(operation).toHaveBeenCalledTimes(1);

    act(() => { result.current.markContentDirty(item.id); });
    await act(async () => {
      resolveOperation();
      await flushPromise;
    });

    expect(onSaved).not.toHaveBeenCalled();
    expect(result.current.dirtyNoteIds.current.has(item.id)).toBe(true);
    expect(result.current.hasPending()).toBe(true);
    expect(result.current.saveState).toBe('pending');
    expect(result.current.documentStatuses[item.id]).toBe('dirty');
  });

  it('does not clear a newer title edit when an older flush finishes', async () => {
    const { result } = renderHook(() => useDocumentSave());
    const item = { id: 'note-title-edited-during-flush', updatedAt: 1 };
    let resolveOperation!: () => void;
    const operation = vi.fn(() => new Promise<void>(resolve => { resolveOperation = resolve; }));
    const onSaved = vi.fn(() => result.current.clearDirty(item.id));

    act(() => { result.current.markTitleDirty(item.id); });
    let flushPromise!: Promise<void>;
    act(() => { flushPromise = result.current.flushSave([item], operation, onSaved); });
    expect(operation).toHaveBeenCalledTimes(1);

    act(() => { result.current.markTitleDirty(item.id); });
    await act(async () => {
      resolveOperation();
      await flushPromise;
    });

    expect(onSaved).not.toHaveBeenCalled();
    expect(result.current.dirtyTitleNoteIds.current.has(item.id)).toBe(true);
    expect(result.current.hasPending()).toBe(true);
    expect(result.current.saveState).toBe('pending');
    expect(result.current.documentStatuses[item.id]).toBe('dirty');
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

  it('ignores an autosave completion after the pending save was invalidated', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useDocumentSave());
    const item = { id: 'note-invalidated' };
    let resolveOperation!: () => void;
    const operation = vi.fn(() => new Promise<void>(resolve => { resolveOperation = resolve; }));
    const onSaved = vi.fn();
    const onError = vi.fn();

    act(() => {
      result.current.markContentDirty(item.id);
      result.current.scheduleAutosave([item], operation, onSaved, onError);
    });
    await act(async () => { await vi.runOnlyPendingTimersAsync(); });
    expect(operation).toHaveBeenCalledTimes(1);

    act(() => { result.current.invalidatePendingSave(); });
    await act(async () => { resolveOperation(); });

    expect(onSaved).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(result.current.documentStatuses[item.id]).toBe('saving');
    expect(result.current.hasPending()).toBe(true);
    vi.useRealTimers();
  });

  it('runs the queued autosave for a newer edit after an older flush resolves', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useDocumentSave());
    const firstItem = { id: 'note-flush-race', updatedAt: 1, content: 'A' };
    const secondItem = { id: 'note-flush-race', updatedAt: 2, content: 'B' };
    let resolveFirstOperation!: () => void;
    const firstOperation = vi.fn(() => new Promise<void>(resolve => { resolveFirstOperation = resolve; }));
    const secondOperation = vi.fn(async () => undefined);
    const onSaved = vi.fn((item: typeof firstItem) => result.current.clearDirty(item.id));

    act(() => {
      result.current.markContentDirty(firstItem.id);
      result.current.scheduleAutosave([firstItem], firstOperation, onSaved, vi.fn());
    });

    let flushPromise!: Promise<void>;
    act(() => {
      flushPromise = result.current.flushSave([firstItem], firstOperation, onSaved);
    });
    expect(firstOperation).toHaveBeenCalledWith(firstItem);

    act(() => {
      result.current.markContentDirty(secondItem.id);
      result.current.scheduleAutosave([secondItem], secondOperation, onSaved, vi.fn());
    });

    await act(async () => {
      resolveFirstOperation();
      await flushPromise;
    });

    expect(onSaved).not.toHaveBeenCalled();
    expect(result.current.hasPending()).toBe(true);
    expect(result.current.saveState).toBe('pending');

    await act(async () => { await vi.runAllTimersAsync(); });

    expect(secondOperation).toHaveBeenCalledWith(secondItem);
    expect(onSaved).toHaveBeenCalledWith(secondItem);
    expect(result.current.dirtyNoteIds.current.has(secondItem.id)).toBe(false);
    expect(result.current.hasPending()).toBe(false);
    expect(result.current.saveState).toBe('saved');
    expect(result.current.documentStatuses[secondItem.id]).toBe('saved');
    vi.useRealTimers();
  });

  it('keeps dirty markers when a flush operation fails', async () => {
    const { result } = renderHook(() => useDocumentSave());
    const item = { id: 'note-flush-failed' };
    const failure = new Error('Storage unavailable');
    const operation = vi.fn(async () => { throw failure; });
    const onSaved = vi.fn();

    act(() => { result.current.markContentDirty(item.id); });
    let flushPromise!: Promise<void>;
    act(() => { flushPromise = result.current.flushSave([item], operation, onSaved); });

    await act(async () => {
      await expect(flushPromise).rejects.toBe(failure);
    });

    expect(onSaved).not.toHaveBeenCalled();
    expect(result.current.dirtyNoteIds.current.has(item.id)).toBe(true);
    expect(result.current.hasPending()).toBe(true);
    expect(result.current.saveState).toBe('error');
    expect(result.current.documentStatuses[item.id]).toBe('error');
  });

});

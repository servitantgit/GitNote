import { describe, expect, it, vi } from 'vitest';
import {
  allowUnloadOnce,
  consumeAllowUnload,
  flushUnsavedWork,
  hasUnsavedWork,
  notifyServiceWorkerUpdateDeferred,
  onServiceWorkerUpdateDeferred,
  registerUnsavedWork,
} from './unsaved-work';

describe('unsaved-work registry', () => {
  it('reports and flushes through the registered handler', async () => {
    const flushLocal = vi.fn().mockResolvedValue(undefined);
    const unregister = registerUnsavedWork({ hasUnsaved: () => true, flushLocal });
    expect(hasUnsavedWork()).toBe(true);
    await flushUnsavedWork();
    expect(flushLocal).toHaveBeenCalledOnce();
    unregister();
    expect(hasUnsavedWork()).toBe(false);
  });

  it('times out instead of hanging a redirect forever', async () => {
    vi.useFakeTimers();
    const unregister = registerUnsavedWork({
      hasUnsaved: () => true,
      flushLocal: () => new Promise<void>(() => undefined),
    });
    const flushing = flushUnsavedWork(1000);
    const assertion = expect(flushing).rejects.toThrow('flush-timeout');
    await vi.advanceTimersByTimeAsync(1001);
    await assertion;
    unregister();
    vi.useRealTimers();
  });

  it('allowUnloadOnce is consumed exactly once', () => {
    expect(consumeAllowUnload()).toBe(false);
    allowUnloadOnce();
    expect(consumeAllowUnload()).toBe(true);
    expect(consumeAllowUnload()).toBe(false);
  });

  it('notifies deferred-update listeners until unsubscribed', () => {
    const listener = vi.fn();
    const off = onServiceWorkerUpdateDeferred(listener);
    notifyServiceWorkerUpdateDeferred();
    off();
    notifyServiceWorkerUpdateDeferred();
    expect(listener).toHaveBeenCalledOnce();
  });
});

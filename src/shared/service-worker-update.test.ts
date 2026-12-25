import { describe, expect, it, vi } from 'vitest';
import { reloadOnceOnServiceWorkerUpdate } from './service-worker-update';

describe('reloadOnceOnServiceWorkerUpdate', () => {
  it('reloads exactly once when a new service worker takes control', () => {
    const listeners: Array<() => void> = [];
    const container = {
      addEventListener: (_type: 'controllerchange', fn: () => void) => { listeners.push(fn); },
    };
    const reload = vi.fn();
    reloadOnceOnServiceWorkerUpdate(container, reload);
    expect(reload).not.toHaveBeenCalled();
    listeners.forEach(fn => { fn(); fn(); fn(); });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('defers the reload while unsaved work exists and notifies once', () => {
    const listeners: Array<() => void> = [];
    const container = {
      addEventListener: (_type: 'controllerchange', fn: () => void) => { listeners.push(fn); },
    };
    const reload = vi.fn();
    const onDeferred = vi.fn();
    reloadOnceOnServiceWorkerUpdate(container, reload, { hasUnsaved: () => true, onDeferred });
    listeners.forEach(fn => { fn(); fn(); });
    expect(reload).not.toHaveBeenCalled();
    expect(onDeferred).toHaveBeenCalledTimes(1);
  });

  it('reloads when clean even if an earlier update was deferred', () => {
    const listeners: Array<() => void> = [];
    const container = {
      addEventListener: (_type: 'controllerchange', fn: () => void) => { listeners.push(fn); },
    };
    const reload = vi.fn();
    let dirty = true;
    reloadOnceOnServiceWorkerUpdate(container, reload, { hasUnsaved: () => dirty });
    listeners.forEach(fn => fn());
    expect(reload).not.toHaveBeenCalled();
    dirty = false;
    listeners.forEach(fn => fn());
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

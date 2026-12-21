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
});

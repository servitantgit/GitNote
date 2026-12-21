import { describe, expect, it, vi } from 'vitest';
import { reloadOnceOnServiceWorkerUpdate } from './service-worker-update';

describe('reloadOnceOnServiceWorkerUpdate', () => {
  it('reloads exactly once when a new service worker takes control', () => {
    let listener: (() => void) | null = null;
    const container = {
      addEventListener: (_type: 'controllerchange', fn: () => void) => { listener = fn; },
    };
    const reload = vi.fn();
    reloadOnceOnServiceWorkerUpdate(container, reload);
    expect(reload).not.toHaveBeenCalled();
    listener?.();
    listener?.();
    listener?.();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

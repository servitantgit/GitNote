interface ServiceWorkerContainerLike {
  addEventListener(type: 'controllerchange', listener: () => void): void;
}

/**
 * When a new service worker takes control (a fresh deploy), reload the open
 * tab once so it never runs a stale shell against fresh assets. The guard
 * prevents reload loops if controllerchange fires repeatedly.
 */
export function reloadOnceOnServiceWorkerUpdate(
  container: ServiceWorkerContainerLike,
  reload: () => void,
  options: { hasUnsaved?: () => boolean; onDeferred?: () => void } = {},
): void {
  let reloading = false;
  let deferred = false;
  container.addEventListener('controllerchange', () => {
    if (reloading) return;
    if (options.hasUnsaved?.()) {
      // Reloading now would destroy work that exists only in memory. The
      // banner tells the user to save and reload explicitly instead.
      if (!deferred) {
        deferred = true;
        options.onDeferred?.();
      }
      return;
    }
    reloading = true;
    reload();
  });
}

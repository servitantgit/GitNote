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
): void {
  let reloading = false;
  container.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    reload();
  });
}

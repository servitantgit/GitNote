import { expect, test } from '@playwright/test';

for (const mode of ['web-locks', 'indexeddb-fallback'] as const) {
  test(`serializes mutation locks across tabs using ${mode}`, async ({ page, context }) => {
    if (mode === 'indexeddb-fallback') {
      const disableWebLocks = () => {
        Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
      };
      await page.addInitScript(disableWebLocks);
    }

    await page.goto('/');
    if (mode === 'indexeddb-fallback') {
      await expect.poll(() => page.evaluate(() => navigator.locks === undefined)).toBe(true);
    } else {
      await expect.poll(() => page.evaluate(() => navigator.locks !== undefined)).toBe(true);
    }

    const second = await context.newPage();
    if (mode === 'indexeddb-fallback') {
      const disableWebLocks = () => {
        Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
      };
      await second.addInitScript(disableWebLocks);
    }
    await second.goto('/');

    const keys = [
      'gitnotes:e2e:mutation-lock:first-entered',
      'gitnotes:e2e:mutation-lock:first-finished',
      'gitnotes:e2e:mutation-lock:second-observed',
      'gitnotes:e2e:mutation-lock:second-entered',
      'gitnotes:e2e:mutation-lock:second-finished',
    ];
    await page.evaluate(keysToClear => {
      for (const key of keysToClear) localStorage.removeItem(key);
    }, keys);

    const firstOperation = page.evaluate(async () => {
      const { withCrossTabLock } = await import('/src/infrastructure/github/github-mutation-lock.ts');
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      (window as Window & { __releaseFirstMutationLock?: () => void }).__releaseFirstMutationLock = release;

      await withCrossTabLock('e2e:shared-repository-branch', async () => {
        localStorage.setItem('gitnotes:e2e:mutation-lock:first-entered', '1');
        await gate;
        localStorage.setItem('gitnotes:e2e:mutation-lock:first-finished', '1');
      });
    });

    await expect.poll(() => page.evaluate(() =>
      localStorage.getItem('gitnotes:e2e:mutation-lock:first-entered'))).toBe('1');

    const secondOperation = second.evaluate(async () => {
      const { withCrossTabLock } = await import('/src/infrastructure/github/github-mutation-lock.ts');

      if (navigator.locks?.request) {
        const manager = navigator.locks as unknown as {
          request: (...args: unknown[]) => Promise<unknown>;
        };
        const originalRequest = manager.request.bind(manager);
        manager.request = (...args: unknown[]) => {
          const pending = originalRequest(...args);
          localStorage.setItem('gitnotes:e2e:mutation-lock:second-observed', '1');
          return pending;
        };
      } else {
        const { database } = await import('/src/infrastructure/storage/database.ts');
        const table = database.mutationLocks as unknown as {
          get: (id: string) => Promise<unknown>;
        };
        const originalGet = table.get.bind(table);
        table.get = async (id: string) => {
          const record = await originalGet(id);
          localStorage.setItem('gitnotes:e2e:mutation-lock:second-observed', '1');
          return record;
        };
      }

      await withCrossTabLock('e2e:shared-repository-branch', async () => {
        localStorage.setItem('gitnotes:e2e:mutation-lock:second-entered', '1');
      });
      localStorage.setItem('gitnotes:e2e:mutation-lock:second-finished', '1');
    });

    await expect.poll(() => second.evaluate(() =>
      localStorage.getItem('gitnotes:e2e:mutation-lock:second-observed'))).toBe('1');
    expect(await page.evaluate(() =>
      localStorage.getItem('gitnotes:e2e:mutation-lock:second-entered'))).toBeNull();

    await page.evaluate(() => {
      (window as Window & { __releaseFirstMutationLock?: () => void })
        .__releaseFirstMutationLock?.();
    });

    await Promise.all([firstOperation, secondOperation]);
    expect(await page.evaluate(() =>
      localStorage.getItem('gitnotes:e2e:mutation-lock:first-finished'))).toBe('1');
    expect(await page.evaluate(() =>
      localStorage.getItem('gitnotes:e2e:mutation-lock:second-entered'))).toBe('1');
    expect(await page.evaluate(() =>
      localStorage.getItem('gitnotes:e2e:mutation-lock:second-finished'))).toBe('1');
    await second.close();
  });
}

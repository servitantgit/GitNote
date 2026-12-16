import { expect, test } from '@playwright/test';

test('serializes mutation locks across tabs when the Web Locks API is unavailable', async ({ page, context }) => {
  const disableWebLocks = () => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
  };
  await page.addInitScript(disableWebLocks);
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => navigator.locks === undefined)).toBe(true);

  const second = await context.newPage();
  await second.addInitScript(disableWebLocks);
  await second.goto('/');
  await expect.poll(() => second.evaluate(() => navigator.locks === undefined)).toBe(true);

  await page.evaluate(() => {
    const prefix = 'gitnotes:e2e:mutation-lock:active:';
    for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) localStorage.removeItem(key);
    localStorage.removeItem('gitnotes:e2e:mutation-lock:max');
  });

  const runLockedOperation = (target: typeof page) => target.evaluate(async () => {
    const { withCrossTabLock } = await import('/src/infrastructure/github/github-mutation-lock.ts');
    const prefix = 'gitnotes:e2e:mutation-lock:active:';
    const marker = `${prefix}${crypto.randomUUID()}`;
    const maxKey = 'gitnotes:e2e:mutation-lock:max';

    await withCrossTabLock('e2e:shared-repository-branch', async () => {
      localStorage.setItem(marker, '1');
      const activeCount = Object.keys(localStorage).filter(key => key.startsWith(prefix)).length;
      const previousMaximum = Number(localStorage.getItem(maxKey) ?? '0');
      localStorage.setItem(maxKey, String(Math.max(previousMaximum, activeCount)));
      await new Promise(resolve => setTimeout(resolve, 200));
      localStorage.removeItem(marker);
    });
  });

  await Promise.all([runLockedOperation(page), runLockedOperation(second)]);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('gitnotes:e2e:mutation-lock:max'))).toBe('1');
  await second.close();
});

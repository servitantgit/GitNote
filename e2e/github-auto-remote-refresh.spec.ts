import { expect, test } from '@playwright/test';

test('reload shows a folder and files added on another device without logout', async ({ page }) => {
  let head = 'head-1';
  let tree = 'tree-1';
  let files = [
    { path: 'README.md', type: 'blob', sha: 'readme-1', size: 8, mode: '100644' },
  ];
  const blobRequests: string[] = [];
  const headRequests: string[] = [];
  const treeRequests: string[] = [];

  await page.addInitScript(() => sessionStorage.setItem('gitnotes.github.access-token', 'test-token'));
  await page.route('https://api.github.com/**', async route => {
    const method = route.request().method();
    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
        'access-control-allow-headers': 'authorization, x-github-api-version, accept, content-type',
      }});
      return;
    }
    const url = new URL(route.request().url());
    const json = (value: unknown, status = 200) => route.fulfill({
      status, json: value, headers: { 'access-control-allow-origin': '*' },
    });
    if (url.pathname === '/user') {
      await json({ id: 12345, login: 'owner', name: 'Test Owner', avatar_url: 'https://avatars.githubusercontent.com/u/12345' });
    } else if (url.pathname === '/user/repos') {
      await json([{ id: 7, name: 'notes', full_name: 'owner/notes', private: true, description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' } }]);
    } else if (url.pathname === '/repos/owner/notes/branches') {
      await json([{ name: 'main', commit: { sha: head } }]);
    } else if (url.pathname === '/repos/owner/notes/git/ref/heads/main') {
      headRequests.push(url.pathname);
      await json({ object: { sha: head } });
    } else if (url.pathname === `/repos/owner/notes/git/commits/${head}`) {
      await json({ tree: { sha: tree } });
    } else if (url.pathname === `/repos/owner/notes/git/trees/${tree}`) {
      treeRequests.push(url.pathname);
      await json({ tree: files });
    } else if (url.pathname.startsWith('/repos/owner/notes/git/blobs/')) {
      const sha = url.pathname.split('/').at(-1)!;
      blobRequests.push(sha);
      const content = sha === 'readme-1' ? '# README' : `# ${sha}`;
      await json({ encoding: 'base64', content: Buffer.from(content).toString('base64'), size: Buffer.byteLength(content) });
    } else {
      await json({ message: `Unexpected endpoint: ${url.pathname}` }, 404);
    }
  });

  await page.goto('/app');
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'README.md', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toHaveCount(0);

  // The laptop saves a new folder with eight files while the phone keeps its
  // signed-in cached workspace. No GitHub document tab is opened on the phone,
  // so the old active-document refresh path cannot mask the stale tree.
  head = 'head-2';
  tree = 'tree-2';
  files = [
    ...files,
    ...Array.from({ length: 8 }, (_, index) => ({
      path: `Нова папка/файл-${index + 1}.md`,
      type: 'blob',
      sha: `added-${index + 1}`,
      size: Buffer.byteLength(`# added-${index + 1}`),
      mode: '100644',
    })),
  ];


  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gitnote-local');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('settings', 'readwrite');
      const store = tx.objectStore('settings');
      const get = store.get('default');
      get.onsuccess = () => store.put({
        id: 'default',
        value: { ...(get.result?.value ?? {}), backgroundSearchIndexing: false },
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });

  await page.reload();

  // Signed-in reload lands in GitHub, not the preserved local demo. Freshness
  // must not depend on a GitHub document tab being active after reload.
  await expect(page.getByTestId('active-repository-label')).toContainText('notes');
  await expect(page.getByLabel('Назва нотатки')).toHaveCount(0);
  const folder = page.getByRole('button', { name: 'Нова папка', exact: true });
  await expect(folder).toBeVisible();
  await folder.click();
  for (let index = 1; index <= 8; index += 1) {
    await expect(page.getByRole('button', { name: `файл-${index}.md`, exact: true })).toBeVisible();
  }
  expect(blobRequests.filter(sha => sha.startsWith('added-'))).toEqual([]);

  const headRequestsBeforeReturn = headRequests.length;
  const treeRequestsBeforeReturn = treeRequests.length;
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
  });
  await expect.poll(() => headRequests.length).toBeGreaterThan(headRequestsBeforeReturn);
  await page.waitForTimeout(250);
  expect(treeRequests).toHaveLength(treeRequestsBeforeReturn);

  // Explicit search can find and open a newly projected remote-only file;
  // only then is its body downloaded.
  await page.getByRole('button', { name: 'Пошук у робочому просторі' }).click();
  const searchDialog = page.getByRole('dialog', { name: 'Пошук у робочому просторі' });
  await searchDialog.getByLabel('Пошуковий запит').fill('added-1');
  await searchDialog.getByRole('button', { name: 'Знайти' }).click();
  const searchResult = searchDialog.locator('.workspace-search-results button').filter({ hasText: 'файл-1.md' });
  await expect(searchResult).toContainText('added-1');
  await searchResult.click();
  await expect(page.locator('.cm-content')).toContainText('# added-1');
  expect(blobRequests).toContain('added-1');
});

test('reload applies clean remote changes and preserves a dirty conflict', async ({ page }) => {
  const contents: Record<string, string> = {
    'readme-1': '# README v1', 'readme-2': '# README remote v2',
    'clean-1': '# Clean v1', 'clean-2': '# Clean v2', 'deleted-1': '# Deleted',
    'added-1': '# Added',
  };
  let head = 'head-1';
  let tree = 'tree-1';
  let files = [
    { path: 'README.md', type: 'blob', sha: 'readme-1', size: 11, mode: '100644' },
    { path: 'clean.md', type: 'blob', sha: 'clean-1', size: 10, mode: '100644' },
    { path: 'deleted.md', type: 'blob', sha: 'deleted-1', size: 9, mode: '100644' },
  ];
  await page.addInitScript(() => sessionStorage.setItem('gitnotes.github.access-token', 'test-token'));
  await page.route('https://api.github.com/**', async route => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
        'access-control-allow-headers': 'authorization, x-github-api-version, accept, content-type',
      }});
      return;
    }
    const url = new URL(route.request().url());
    const json = (value: unknown, status = 200) => route.fulfill({
      status, json: value, headers: { 'access-control-allow-origin': '*' },
    });
    if (url.pathname === '/user') {
      await json({ id: 12345, login: 'owner', name: 'Test Owner', avatar_url: 'https://avatars.githubusercontent.com/u/12345' });
    } else if (url.pathname === '/user/repos') {
      await json([{ id: 7, name: 'notes', full_name: 'owner/notes', private: true, description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' } }]);
    } else if (url.pathname === '/repos/owner/notes/branches') {
      await json([{ name: 'main', commit: { sha: head } }]);
    } else if (url.pathname === '/repos/owner/notes/git/ref/heads/main') {
      await json({ object: { sha: head } });
    } else if (url.pathname === `/repos/owner/notes/git/commits/${head}`) {
      await json({ tree: { sha: tree } });
    } else if (url.pathname === `/repos/owner/notes/git/trees/${tree}`) {
      await json({ tree: files });
    } else if (url.pathname.startsWith('/repos/owner/notes/git/blobs/')) {
      const sha = url.pathname.split('/').at(-1)!;
      const content = contents[sha];
      if (!content) { await json({ message: 'unknown blob' }, 404); return; }
      await json({ encoding: 'base64', content: Buffer.from(content).toString('base64'), size: Buffer.byteLength(content) });
    } else {
      await json({ message: `Unexpected endpoint: ${url.pathname}` }, 404);
    }
  });

  await page.goto('/app');
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toHaveCount(0);
  for (const name of ['README.md', 'clean.md', 'deleted.md']) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.locator('.cm-content')).toContainText(contents[`${name.replace('.md', '').toLowerCase()}-1`]);
  }
  await page.getByRole('button', { name: 'README.md', exact: true }).click();
  await page.locator('.cm-content').press('Control+A');
  await page.keyboard.insertText('# Local dirty README');
  await expect(page.locator('.cm-content')).toHaveText('# Local dirty README');
  await expect.poll(async () => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gitnote-local');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const note = await new Promise<{ content: string; syncState: string }>((resolve, reject) => {
      const tx = db.transaction('notes', 'readonly');
      const get = tx.objectStore('notes').getAll();
      tx.oncomplete = () => resolve(get.result.find((item: { path: string }) => item.path === 'README.md'));
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return note;
  })).toMatchObject({ content: '# Local dirty README', syncState: 'dirty' });
  // Close the GitHub tabs so reload exercises workspace refresh, not only
  // the pre-existing active-document revalidation.
  for (let index = 0; index < 3; index += 1) {
    await page.getByRole('button', { name: 'Закрити вкладку', exact: true }).last().click();
  }

  head = 'head-2';
  tree = 'tree-2';
  files = [
    { path: 'README.md', type: 'blob', sha: 'readme-2', size: 18, mode: '100644' },
    { path: 'clean.md', type: 'blob', sha: 'clean-2', size: 10, mode: '100644' },
    { path: 'Нова папка/added.md', type: 'blob', sha: 'added-1', size: 7, mode: '100644' },
  ];
  await page.reload();

  await expect(page.getByRole('button', { name: 'Нова папка', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'deleted.md', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'clean.md', exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText('# Clean v2');
  await page.getByRole('button', { name: 'README.md', exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText('# Local dirty README');
  await page.getByRole('button', { name: 'Відкрити локальну', exact: true }).click();
  await page.getByRole('tab', { name: /Git/ }).click();
  await expect(page.getByRole('region', { name: 'Зміни на GitHub' })).toContainText('README.md');
  await expect(page.getByRole('region', { name: 'Зміни на GitHub' })).toContainText('Конфлікт із локальними змінами');
});

test('focus, visibility and periodic return checks refresh without reload and dedupe concurrent triggers', async ({ page }) => {
  let head = 'head-1';
  let tree = 'tree-1';
  let files = [{ path: 'README.md', type: 'blob', sha: 'readme-1', size: 8, mode: '100644' }];
  let gateHead = false;
  let releaseHead: (() => void) | null = null;
  const headRequests: string[] = [];

  await page.addInitScript(() => {
    sessionStorage.setItem('gitnotes.github.access-token', 'test-token');
    const state = window as typeof window & {
      __autoCheckIntervals: Array<() => void>;
      __autoCheckNowOffset: number;
      __autoCheckVisibility: string;
    };
    state.__autoCheckIntervals = [];
    state.__autoCheckNowOffset = 0;
    state.__autoCheckVisibility = 'visible';
    const originalSetInterval = window.setInterval.bind(window);
    window.setInterval = ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
      const id = originalSetInterval(callback, delay, ...args);
      if (delay === 60_000 && typeof callback === 'function') {
        state.__autoCheckIntervals.push(() => (callback as (...values: unknown[]) => void)(...args));
      }
      return id;
    }) as typeof window.setInterval;
    const originalNow = Date.now.bind(Date);
    Date.now = () => originalNow() + state.__autoCheckNowOffset;
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => state.__autoCheckVisibility,
    });
  });
  await page.route('https://api.github.com/**', async route => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
        'access-control-allow-headers': 'authorization, x-github-api-version, accept, content-type',
      }});
      return;
    }
    const url = new URL(route.request().url());
    const json = (value: unknown, status = 200) => route.fulfill({
      status, json: value, headers: { 'access-control-allow-origin': '*' },
    });
    if (url.pathname === '/user') {
      await json({ id: 12345, login: 'owner', name: 'Test Owner', avatar_url: 'https://avatars.githubusercontent.com/u/12345' });
    } else if (url.pathname === '/user/repos') {
      await json([{ id: 7, name: 'notes', full_name: 'owner/notes', private: true, description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' } }]);
    } else if (url.pathname === '/repos/owner/notes/branches') {
      await json([{ name: 'main', commit: { sha: head } }]);
    } else if (url.pathname === '/repos/owner/notes/git/ref/heads/main') {
      headRequests.push(head);
      if (gateHead) await new Promise<void>(resolve => { releaseHead = resolve; });
      await json({ object: { sha: head } });
    } else if (url.pathname === `/repos/owner/notes/git/commits/${head}`) {
      await json({ tree: { sha: tree } });
    } else if (url.pathname === `/repos/owner/notes/git/trees/${tree}`) {
      await json({ tree: files });
    } else if (url.pathname.startsWith('/repos/owner/notes/git/blobs/')) {
      const sha = url.pathname.split('/').at(-1)!;
      const content = `# ${sha}`;
      await json({ encoding: 'base64', content: Buffer.from(content).toString('base64'), size: Buffer.byteLength(content) });
    } else {
      await json({ message: `Unexpected endpoint: ${url.pathname}` }, 404);
    }
  });

  const advanceClock = (milliseconds: number) => page.evaluate(value => {
    const state = window as typeof window & { __autoCheckNowOffset: number };
    state.__autoCheckNowOffset += value;
  }, milliseconds);
  const addRemoteFile = (name: string, nextHead: string) => {
    head = nextHead;
    tree = `tree-${nextHead}`;
    files = [...files, { path: name, type: 'blob', sha: name.replace('.md', ''), size: 10, mode: '100644' }];
  };

  await page.goto('/app');
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'README.md', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toHaveCount(0);

  // An immediate focus return is throttled; after 15 seconds it checks.
  addRemoteFile('focus.md', 'head-2');
  const headRequestsBeforeFocus = headRequests.length;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  expect(headRequests).toHaveLength(headRequestsBeforeFocus);
  await advanceClock(16_000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('button', { name: 'focus.md', exact: true })).toBeVisible();

  // Hidden returns do not check; becoming visible after the throttle does.
  addRemoteFile('visibility.md', 'head-3');
  await page.evaluate(() => {
    const state = window as typeof window & { __autoCheckVisibility: string };
    state.__autoCheckVisibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await advanceClock(16_000);
  const headRequestsWhileHidden = headRequests.length;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  expect(headRequests).toHaveLength(headRequestsWhileHidden);
  await page.evaluate(() => {
    const state = window as typeof window & { __autoCheckVisibility: string };
    state.__autoCheckVisibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByRole('button', { name: 'visibility.md', exact: true })).toBeVisible();

  // The one-minute visible interval uses the same return check.
  addRemoteFile('periodic.md', 'head-4');
  await advanceClock(61_000);
  await page.evaluate(() => {
    const state = window as typeof window & { __autoCheckIntervals: Array<() => void> };
    state.__autoCheckIntervals.forEach(callback => callback());
  });
  await expect(page.getByRole('button', { name: 'periodic.md', exact: true })).toBeVisible();

  // Focus + visibility + online during one in-flight head request still make
  // only that one request.
  addRemoteFile('dedupe.md', 'head-5');
  await advanceClock(16_000);
  gateHead = true;
  const headRequestsBeforeDedupe = headRequests.length;
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
  });
  await expect.poll(() => headRequests.length).toBe(headRequestsBeforeDedupe + 1);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  expect(headRequests).toHaveLength(headRequestsBeforeDedupe + 1);
  gateHead = false;
  releaseHead?.();
  await expect(page.getByRole('button', { name: 'dedupe.md', exact: true })).toBeVisible();
});

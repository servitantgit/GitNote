import { expect, test } from '@playwright/test';
import { mockOAuthHandoff } from './authenticated-workspace';

test.beforeEach(async ({ context }) => {
  // Signed-in startup without a connected repository now auto-opens the
  // GitHub picker, which lists repositories. Keep that request hermetic:
  // the fake tokens in this spec must never reach the real GitHub API,
  // whose 401 would correctly trigger dead-token recovery mid-test.
  // Specs that need repositories register their own route afterwards.
  await context.route('https://api.github.com/user/repos**', route => route.fulfill({
    status: 200, contentType: 'application/json', body: '[]',
  }));
  await context.route('**/auth/handoff', async route => {
    const body = route.request().postDataJSON() as { handle?: string };
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ access_token: body.handle ?? '' }),
    });
  });
});

async function seedGitNotesStorage(page: import('@playwright/test').Page) {
  return page.evaluate(async () => {
    const request = indexedDB.open('gitnote-local');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const storeNames = Array.from(db.objectStoreNames);
    const transaction = db.transaction(storeNames, 'readwrite');
    for (const name of storeNames) {
      transaction.objectStore(name).put(name === 'settings'
        ? {
          id: 'default',
          value: {
            theme: 'dark', density: 'compact', defaultMode: 'source', editorFontSize: 17,
            lineWrapping: false, lineNumbers: false, tabWidth: 2,
            indentationStyle: 'spaces', spellcheck: true, backgroundSearchIndexing: false,
            outlineOpenByDefault: true,
            minimapOpenByDefault: true, restoreTabs: true, rememberSidebarState: true, sidebarOpen: false,
          },
        }
        : { id: 'logout-test-' + name });
    }
    transaction.objectStore('settings').put({
      id: 'obsolete-workspace-setting',
      value: { restoreTabs: true },
      updatedAt: 1,
    });
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    db.close();
    await caches.open('gitnotes-test-cache');
    localStorage.setItem('gitnotes:github-rate-limit-until', '123456789');
    return storeNames;
  });
}

async function readGitNotesPreferences(page: import('@playwright/test').Page) {
  return page.evaluate(async () => {
    const request = indexedDB.open('gitnote-local');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = db.transaction('settings', 'readonly');
    const getRequest = transaction.objectStore('settings').get('default');
    const record = await new Promise<{ value?: Record<string, unknown> } | undefined>((resolve, reject) => {
      getRequest.onsuccess = () => resolve(getRequest.result);
      getRequest.onerror = () => reject(getRequest.error);
    });
    db.close();
    return record?.value ?? null;
  });
}

async function closeAutoRepositoryPicker(page: import('@playwright/test').Page) {
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await page.getByRole('button', { name: 'Закрити репозиторії GitHub' }).click();
}

async function openExplicitLocalDemo(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: 'Відкрити локальний робочий простір' }).click();
  await page.getByRole('button', { name: 'Демонстраційна вкладка.md', exact: true }).click();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');
}

async function openAccountMenu(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: 'Обліковий запис' }).click();
  return page.getByRole('menuitem', { name: 'Вийти й очистити всі дані' });
}

async function readGitNotesStorage(page: import('@playwright/test').Page) {
  return page.evaluate(async () => {
    const request = indexedDB.open('gitnote-local');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const storeNames = Array.from(db.objectStoreNames);
    const transaction = db.transaction(storeNames, 'readonly');
    const counts: Record<string, number> = {};
    await Promise.all(storeNames.map(async name => {
      const countRequest = transaction.objectStore(name).count();
      counts[name] = await new Promise<number>((resolve, reject) => {
        countRequest.onsuccess = () => resolve(countRequest.result);
        countRequest.onerror = () => reject(countRequest.error);
      });
    }));
    db.close();
    return counts;
  });
}

test('logout warns about local-only data, clears account data and preserves device preferences', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  // Mock the whole GitHub API, not only /user: after re-login the repository
  // dialog loads /user/repos, and a real 401 for the fake token would (now
  // correctly) trigger dead-token recovery and bounce the page to sign-in.
  await page.route('https://api.github.com/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/user/repos') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    }
    if (url.pathname !== '/user') {
      return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Not Found' }) });
    }
    const authorization = route.request().headers().authorization ?? '';
    const isDifferentAccount = authorization.includes('different-account-token');
    const id = isDifferentAccount ? 2 : 1;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id,
        login: isDifferentAccount ? 'other-user' : 'test-user',
        name: isDifferentAccount ? 'Other User' : 'Test User',
        avatar_url: `https://avatars.githubusercontent.com/u/${id}?v=4`,
      }),
    });
  });
  await page.evaluate(() => sessionStorage.setItem('gitnotes.github.access-token', 'test-access-token'));
  const githubWrites: string[] = [];
  page.on('request', request => {
    if (request.url().startsWith('https://api.github.com/') && request.method() !== 'GET') githubWrites.push(request.method() + ' ' + request.url());
  });
  await page.goto('/app');
  await openExplicitLocalDemo(page);
  const accountButton = page.getByRole('button', { name: 'Обліковий запис' });
  await expect(accountButton).toBeVisible();
  expect(await page.locator('.top-actions > button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')))).toEqual(['Пошук у робочому просторі']);
  const logoutButton = await openAccountMenu(page);
  const accountMenu = page.getByRole('menu', { name: 'Меню облікового запису' });
  await expect(accountMenu).toContainText('test-user');
  await expect(page.getByRole('menuitem', { name: 'Довідка' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Налаштування' })).toBeVisible();
  await expect(logoutButton).toBeVisible();
  await expect(page.getByTestId('active-repository-label')).not.toContainText('servitantgit');
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');

  const storeNames = await seedGitNotesStorage(page);
  await logoutButton.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Є локальні дані цього браузера, яких немає на GitHub');
  await expect(dialog).not.toContainText('Демонстраційна вкладка');
  await expect(dialog).not.toContainText('Документів із локальними змінами');
  await expect(dialog).toContainText('Вкладень, які зараз зберігаються лише в браузері: 1.');
  await dialog.getByRole('button', { name: 'Скасувати' }).click();
  await expect(page).toHaveURL(/\/app\/?$/);
  const logoutButtonAfterCancel = await openAccountMenu(page);
  await expect(logoutButtonAfterCancel).toBeVisible();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('gitnotes.github.access-token'))).toBe('test-access-token');

  await logoutButtonAfterCancel.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Вийти й очистити всі дані' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('link', { name: 'Увійти через GitHub' }).first()).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('gitnotes.github.access-token'))).toBeNull();

  const counts = await readGitNotesStorage(page);
  for (const name of storeNames.filter(name => name !== 'settings')) expect(counts[name]).toBe(0);
  expect(counts.settings).toBe(1);
  await expect(readGitNotesPreferences(page)).resolves.toMatchObject({
    theme: 'dark',
    editorFontSize: 17,
    tabWidth: 2,
    indentationStyle: 'spaces',
    spellcheck: true,
    backgroundSearchIndexing: false,
    rememberSidebarState: true,
    restoreTabs: false,
  });
  await expect.poll(() => page.evaluate(() => caches.keys())).not.toContain('gitnotes-test-cache');
  expect(await page.evaluate(() => localStorage.getItem('gitnotes:github-rate-limit-until'))).toBe('123456789');
  expect(githubWrites).toEqual([]);

  // A subsequent login with the same account starts from the cleared cache.
  await page.goto('/?oauth=1#gh_handoff=same-account-token');
  await expect(page).toHaveURL('/app');
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await page.getByRole('button', { name: 'Закрити репозиторії GitHub' }).click();
  await page.reload();
  await closeAutoRepositoryPicker(page);
  await expect(page.getByRole('button', { name: 'Обліковий запис' })).toBeVisible();
  // restoreTabs is deliberately false after logout, so the session returns with no document open.
  await expect(page.getByText('Немає відкритого документа')).toBeVisible();
  const sameAccountLogoutButton = await openAccountMenu(page);
  await expect(sameAccountLogoutButton).toBeVisible();
  const cachedNoteIds = await page.evaluate(async () => {
    const request = indexedDB.open('gitnote-local');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = db.transaction('notes', 'readonly');
    const records = await new Promise<Array<{ id: string }>>((resolve, reject) => {
      const getAll = transaction.objectStore('notes').getAll();
      getAll.onsuccess = () => resolve(getAll.result as Array<{ id: string }>);
      getAll.onerror = () => reject(getAll.error);
    });
    db.close();
    return records.map(record => record.id);
  });
  expect(cachedNoteIds).not.toContain('logout-test-notes');

  await sameAccountLogoutButton.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Вийти й очистити всі дані' }).click();
  await expect(page).toHaveURL('/');

  // A different account must not inherit the previous account's local workspace.
  await page.goto('/?oauth=2#gh_handoff=different-account-token');
  await expect(page).toHaveURL('/app');
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await page.getByRole('button', { name: 'Закрити репозиторії GitHub' }).click();
  const differentAccountLogoutButton = await openAccountMenu(page);
  await expect(differentAccountLogoutButton).toBeVisible();
  const differentAccountNoteIds = await page.evaluate(async () => {
    const request = indexedDB.open('gitnote-local');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = db.transaction('notes', 'readonly');
    const records = await new Promise<Array<{ id: string }>>((resolve, reject) => {
      const getAll = transaction.objectStore('notes').getAll();
      getAll.onsuccess = () => resolve(getAll.result as Array<{ id: string }>);
      getAll.onerror = () => reject(getAll.error);
    });
    db.close();
    return records.map(record => record.id);
  });
  expect(differentAccountNoteIds).not.toContain('logout-test-notes');
});

test('logout in one tab ends the session and closes the workspace in other tabs', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await page.route('https://api.github.com/user', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 1, login: 'test-user', name: 'Test User', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' }) }));
  await page.evaluate(() => sessionStorage.setItem('gitnotes.github.access-token', 'first-tab-token'));
  await page.goto('/app');
  await closeAutoRepositoryPicker(page);
  const firstTabLogoutButton = await openAccountMenu(page);
  await expect(firstTabLogoutButton).toBeVisible();

  const second = await context.newPage();
  await second.goto('/');
  await second.route('https://api.github.com/user', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 1, login: 'test-user', name: 'Test User', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' }) }));
  await second.evaluate(() => sessionStorage.setItem('gitnotes.github.access-token', 'second-tab-token'));
  await second.goto('/app');
  await closeAutoRepositoryPicker(second);
  const secondTabLogoutButton = await openAccountMenu(second);
  await expect(secondTabLogoutButton).toBeVisible();

  await firstTabLogoutButton.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Вийти й очистити всі дані' }).click();

  await expect(page).toHaveURL('/');
  await expect(second).toHaveURL('/app');
  await expect(second.getByRole('heading', { name: 'Увійдіть до GitNotes' })).toBeVisible({ timeout: 15_000 });
  await expect(second.getByTestId('workspace-file-tree')).toHaveCount(0);
  await expect.poll(() => second.evaluate(() => sessionStorage.getItem('gitnotes.github.access-token'))).toBeNull();
  await second.close();
});
test('rejects writes that resume after logout starts while allowing the cleanup transaction', async ({ page }) => {
  await page.goto('/');
  await page.route('https://api.github.com/user', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ id: 1, login: 'test-user', name: 'Test User', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' }),
  }));
  await page.evaluate(() => sessionStorage.setItem('gitnotes.github.access-token', 'late-write-test-token'));
  await page.goto('/app');
  await openExplicitLocalDemo(page);

  const result = await page.evaluate(async () => {
    const { database } = await import('/src/infrastructure/storage/database.ts');
    const { clearGitNotesBrowserData } = await import('/src/infrastructure/storage/logout-cleanup.ts');
    const delayedWrite = new Promise(resolve => window.setTimeout(resolve, 30)).then(() => database.notes.put({
      id: 'late-session-write',
      repositoryId: 'github:old-account/notes#main',
      title: 'Late write',
      content: 'Must not survive logout',
      createdAt: 1,
      updatedAt: 1,
    })).then(() => 'written').catch(() => 'blocked');

    database.lockWrites();
    await clearGitNotesBrowserData();
    const writeResult = await delayedWrite;
    return { writeResult, remainingNotes: await database.notes.count() };
  });

  expect(result).toEqual({ writeResult: 'blocked', remainingNotes: 0 });
});

test('rejects a deferred write from another tab even before its logout notification is delivered', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await page.route('https://api.github.com/user', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ id: 1, login: 'test-user', name: 'Test User', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' }),
  }));
  await page.evaluate(() => sessionStorage.setItem('gitnotes.github.access-token', 'generation-fence-first-tab'));
  await page.goto('/app');
  await closeAutoRepositoryPicker(page);
  await expect(page.getByRole('button', { name: 'Обліковий запис' })).toBeVisible();

  const second = await context.newPage();
  await second.addInitScript(() => {
    Object.defineProperty(window, 'BroadcastChannel', { configurable: true, value: undefined });
    const nativeAddEventListener = window.addEventListener.bind(window);
    window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
      if (type === 'storage') return;
      nativeAddEventListener(type, listener, options);
    }) as typeof window.addEventListener;
  });
  await second.route('https://api.github.com/user', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ id: 1, login: 'test-user', name: 'Test User', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' }),
  }));
  await second.goto('/');
  await second.evaluate(() => sessionStorage.setItem('gitnotes.github.access-token', 'generation-fence-second-tab'));
  await second.goto('/app');
  await openExplicitLocalDemo(second);
  await expect(second.getByRole('button', { name: 'Обліковий запис' })).toBeVisible();

  await second.evaluate(async () => {
    const { database, WORKSPACE_SESSION_GENERATION_STORAGE_KEY } = await import('/src/infrastructure/storage/database.ts');
    const originalGeneration = localStorage.getItem(WORKSPACE_SESSION_GENERATION_STORAGE_KEY);
    (window as Window & { __lateSessionWrite?: Promise<string> }).__lateSessionWrite = new Promise<string>(resolve => {
      const attemptWrite = () => {
        if (localStorage.getItem(WORKSPACE_SESSION_GENERATION_STORAGE_KEY) !== originalGeneration) {
          void database.notes.put({
            id: 'cross-tab-late-session-write',
            repositoryId: 'github:old-account/notes#main',
            title: 'Late write from stale tab',
            content: 'Must be rejected after the shared generation changes',
            path: 'late-cross-tab.md',
            syncState: 'local',
            createdAt: 1,
            updatedAt: 1,
          }).then(() => resolve('written'), () => resolve('blocked'));
          return;
        }
        window.setTimeout(attemptWrite, 10);
      };
      attemptWrite();
    });
  });

  const logoutButton = await openAccountMenu(page);
  await logoutButton.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Вийти й очистити всі дані' }).click();
  await expect(page).toHaveURL('/');

  const result = await second.evaluate(async () => {
    const { database, WORKSPACE_SESSION_GENERATION_STORAGE_KEY } = await import('/src/infrastructure/storage/database.ts');
    const writeResult = await (window as Window & { __lateSessionWrite?: Promise<string> }).__lateSessionWrite;
    const remainingNotes = await database.notes.count();
    return {
      writeResult,
      remainingNotes,
      generation: localStorage.getItem(WORKSPACE_SESSION_GENERATION_STORAGE_KEY),
    };
  });
  expect(result).toMatchObject({ writeResult: 'blocked', remainingNotes: 0 });
  await second.close();
});

test('prevents a different GitHub account from mounting the shared workspace in another tab', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await page.route('https://api.github.com/user', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ id: 1, login: 'first-user', name: 'First User', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' }),
  }));
  await page.evaluate(() => sessionStorage.setItem('gitnotes.github.access-token', 'first-account-token'));
  await page.goto('/app');
  await openExplicitLocalDemo(page);

  const second = await context.newPage();
  await second.goto('/');
  await second.route('https://api.github.com/user', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ id: 2, login: 'second-user', name: 'Second User', avatar_url: 'https://avatars.githubusercontent.com/u/2?v=4' }),
  }));
  await second.evaluate(() => sessionStorage.setItem('gitnotes.github.access-token', 'second-account-token'));
  await second.goto('/app');
  await expect(second.getByRole('alert')).toContainText('В іншій вкладці вже активний інший GitHub-акаунт');
  await expect(second.getByLabel('Назва нотатки')).toHaveCount(0);

  const firstLogoutButton = await openAccountMenu(page);
  await firstLogoutButton.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Вийти й очистити всі дані' }).click();
  await expect(page).toHaveURL('/');
  await expect(second).toHaveURL('/app');
  await expect(second.getByRole('heading', { name: 'Увійдіть до GitNotes' })).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => second.evaluate(() => sessionStorage.getItem('gitnotes.github.access-token'))).toBeNull();

  // A fresh OAuth session can claim the workspace after the previous logout cleared its owner.
  await second.goto('/?oauth=1#gh_handoff=second-account-after-logout');
  await expect(second).toHaveURL('/app');
  await expect(second.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await second.close();
});



test('clears a GitHub note edited through the UI before a different account opens its workspace', async ({ page }) => {
  test.setTimeout(120_000);
  const writes: string[] = [];
  await page.route('https://api.github.com/**', async route => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
        'access-control-allow-headers': 'authorization, x-github-api-version, accept, content-type',
      }});
      return;
    }
    const authorization = route.request().headers().authorization ?? '';
    const isAccountB = authorization.includes('account-b-token');
    const owner = isAccountB ? 'owner-b' : 'owner-a';
    const accountId = isAccountB ? 2 : 1;
    const head = isAccountB ? 'head-b' : 'head-a';
    const tree = isAccountB ? 'tree-b' : 'tree-a';
    const readme = isAccountB ? 'README-B.md' : 'README-A.md';
    const blob = isAccountB ? 'blob-b' : 'blob-a';
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (method !== 'GET') writes.push(method + ' ' + url.pathname);
    const fulfillJson = (json: unknown, status = 200) => route.fulfill({
      status, json, headers: { 'access-control-allow-origin': '*' },
    });

    if (url.pathname === '/user') {
      await fulfillJson({
        id: accountId, login: owner, name: owner,
        avatar_url: `https://avatars.githubusercontent.com/u/${accountId}?v=4`,
      });
    } else if (url.pathname === '/user/repos') {
      await fulfillJson([{
        id: accountId * 100, name: 'notes', full_name: owner + '/notes', private: true,
        description: null, default_branch: 'main', pushed_at: null, owner: { login: owner },
      }]);
    } else if (url.pathname === `/repos/${owner}/notes`) {
      await fulfillJson({
        id: accountId * 100, name: 'notes', full_name: owner + '/notes', private: true,
        description: null, default_branch: 'main', pushed_at: null, owner: { login: owner },
      });
    } else if (url.pathname === `/repos/${owner}/notes/branches`) {
      await fulfillJson([{ name: 'main', commit: { sha: head } }]);
    } else if (url.pathname === `/repos/${owner}/notes/git/ref/heads/main`) {
      await fulfillJson({ object: { sha: head } });
    } else if (url.pathname === `/repos/${owner}/notes/git/commits/${head}`) {
      await fulfillJson({ tree: { sha: tree } });
    } else if (url.pathname === `/repos/${owner}/notes/git/trees/${tree}`) {
      await fulfillJson({ tree: [{ path: readme, type: 'blob', sha: blob, size: 13, mode: '100644' }] });
    } else if (url.pathname === `/repos/${owner}/notes/git/blobs/${blob}`) {
      const content = Buffer.from('# ' + readme).toString('base64');
      await fulfillJson({ encoding: 'base64', content, size: 13 });
    } else {
      await fulfillJson({ message: `Unexpected endpoint: ${method} ${url.pathname}` }, 404);
    }
  });

  await page.goto('/');
  await page.evaluate(() => sessionStorage.setItem('gitnotes.github.access-token', 'account-a-token'));
  await page.goto('/app');
  await expect(page.getByRole('button', { name: 'Обліковий запис' })).toBeVisible();
  const accountARepositories = page.getByRole('dialog', { name: 'Репозиторії GitHub' });
  await expect(accountARepositories).toBeVisible();
  await page.getByRole('button', { name: 'Відкрити owner-a/notes', exact: true }).click();
  await page.getByRole('button', { name: 'README-A.md', exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText('# README-A.md');
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('README-A');
  // Opening a remote-only note starts a follow-up remote-baseline validation asynchronously.
  // Wait for that request to settle before editing, or its version-choice dialog can cover Logout.
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('dialog', { name: 'Є локальна та віддалена версії' })).toHaveCount(0);
  await page.getByLabel('Назва нотатки').fill('Account A private draft');
  await page.locator('.cm-content').fill('# Account A private content');

  const readAccountADraft = () => page.evaluate(async () => {
    const request = indexedDB.open('gitnote-local');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const result = await new Promise<{
      id: string; repositoryId: string; path: string; title: string; content: string; nodeName: string | null;
    } | null>((resolve, reject) => {
      const transaction = db.transaction(['notes', 'fileNodes'], 'readonly');
      const notes = transaction.objectStore('notes').getAll();
      const nodes = transaction.objectStore('fileNodes').getAll();
      transaction.oncomplete = () => {
        const note = notes.result.find((item: { title: string }) => item.title === 'Account A private draft');
        const node = note && nodes.result.find((item: { documentId?: string }) => item.documentId === note.id);
        resolve(note && node ? {
          id: note.id, repositoryId: note.repositoryId, path: note.path,
          title: note.title, content: note.content, nodeName: node.name,
        } : null);
      };
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
    return result;
  });
  await expect.poll(readAccountADraft).toMatchObject({
    repositoryId: 'github:owner-a/notes#main',
    title: 'Account A private draft',
    content: '# Account A private content',
  });
  const accountADraft = await readAccountADraft();
  expect(accountADraft?.nodeName).toBeTruthy();
  await expect(page.getByRole('button', { name: accountADraft!.nodeName!, exact: true })).toBeVisible();

  const logoutButton = await openAccountMenu(page);
  await logoutButton.click();
  const logoutDialog = page.getByRole('dialog');
  await expect(logoutDialog).toContainText('ще не збережено на GitHub');
  await expect(logoutDialog).toContainText('owner-a/notes (гілка main):');
  await expect(logoutDialog).toContainText('Account A private draft');
  await logoutDialog.getByRole('button', { name: 'Вийти й очистити всі дані' }).click();
  await expect(page).toHaveURL('/');
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('gitnotes.github.access-token'))).toBeNull();

  await page.goto('/?oauth=2#gh_handoff=account-b-token');
  await expect(page).toHaveURL('/app');
  await expect(page.getByRole('button', { name: 'Обліковий запис' })).toBeVisible();
  const accountBRepositories = page.getByRole('dialog', { name: 'Репозиторії GitHub' });
  await expect(accountBRepositories).toBeVisible();
  await page.getByRole('button', { name: 'Відкрити owner-b/notes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'README-B.md', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: accountADraft!.nodeName!, exact: true })).toHaveCount(0);

  const accountBStorage = await page.evaluate(async () => {
    const request = indexedDB.open('gitnote-local');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const result = await new Promise<{ accountANotes: number; accountANodes: number }>((resolve, reject) => {
      const transaction = db.transaction(['notes', 'fileNodes'], 'readonly');
      const notes = transaction.objectStore('notes').getAll();
      const nodes = transaction.objectStore('fileNodes').getAll();
      transaction.oncomplete = () => resolve({
        accountANotes: notes.result.filter((item: { repositoryId: string }) => item.repositoryId === 'github:owner-a/notes#main').length,
        accountANodes: nodes.result.filter((item: { repositoryId: string }) => item.repositoryId === 'github:owner-a/notes#main').length,
      });
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
    return result;
  });
  expect(accountBStorage).toEqual({ accountANotes: 0, accountANodes: 0 });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Обліковий запис' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'README-B.md', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: accountADraft!.nodeName!, exact: true })).toHaveCount(0);
  expect(writes).toEqual([]);
});


test('GitHub logout returns to the login gate and keeps local files behind explicit choice', async ({ page }) => {
  await page.route('https://api.github.com/user', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ id: 1, login: 'test-user', name: 'Test User', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' }),
  }));
  await page.goto('/');
  await page.evaluate(() => sessionStorage.setItem('gitnotes.github.access-token', 'test-access-token'));
  await page.goto('/app');
  await openExplicitLocalDemo(page);
  await page.getByRole('button', { name: 'Обліковий запис' }).click();
  await page.getByRole('menuitem', { name: 'Вийти з GitHub' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Локальний робочий простір залишиться');
  await dialog.getByRole('button', { name: 'Вийти з GitHub' }).click();
  await expect(page).toHaveURL('/app');
  await expect(page.getByRole('heading', { name: 'Увійдіть до GitNotes' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('workspace-file-tree')).toHaveCount(0);
  await page.getByRole('button', { name: 'Відкрити локальний простір' }).click();
  await expect(page.getByRole('button', { name: 'Активний репозиторій' })).toContainText('Локальний робочий простір');
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('gitnotes.github.access-token'))).toBeNull();
});

import { expect, test } from '@playwright/test';

test('refresh applies non-conflicting GitHub changes and preserves local conflicts', async ({ page }) => {
  const contents: Record<string, string> = {
    'readme-v1': '# Original README',
    'clean-v1': '# Clean v1',
    'deleted-v1': '# Remove me',
    'readme-v2': '# Remote README v2',
    'second-v1': '# Original second',
    'second-v2': '# Remote second v2',
    'clean-v2': '# Clean v2',
    'added-v1': '# Added remotely',
  };
  let head = 'head-1';
  let treeSha = 'tree-1';
  let files = [
    { path: 'README.md', type: 'blob', sha: 'readme-v1', size: Buffer.byteLength(contents['readme-v1']), mode: '100644' },
    { path: 'second.md', type: 'blob', sha: 'second-v1', size: Buffer.byteLength(contents['second-v1']), mode: '100644' },
    { path: 'clean.md', type: 'blob', sha: 'clean-v1', size: Buffer.byteLength(contents['clean-v1']), mode: '100644' },
    { path: 'deleted.md', type: 'blob', sha: 'deleted-v1', size: Buffer.byteLength(contents['deleted-v1']), mode: '100644' },
  ];
  const remoteWrites: string[] = [];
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
    if (method !== 'GET') remoteWrites.push(`${method} ${url.pathname}`);
    const json = (value: unknown, status = 200) => route.fulfill({ status, json: value, headers: { 'access-control-allow-origin': '*' } });
    if (url.pathname === '/user') {
      await json({ id: 12345, login: 'owner', name: 'Test Owner', avatar_url: 'https://avatars.githubusercontent.com/u/12345' });
    } else if (url.pathname === '/user/repos') {
      await json([{ id: 7, name: 'notes', full_name: 'owner/notes', private: true, description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' } }]);
    } else if (url.pathname === '/repos/owner/notes/branches') {
      await json([{ name: 'main', commit: { sha: 'head-1' } }]);
    } else if (url.pathname === '/repos/owner/notes/git/ref/heads/main') {
      await json({ object: { sha: head } });
    } else if (url.pathname === `/repos/owner/notes/git/commits/${head}`) {
      await json({ tree: { sha: treeSha } });
    } else if (url.pathname === `/repos/owner/notes/git/trees/${treeSha}`) {
      await json({ tree: files });
    } else if (url.pathname === '/repos/owner/notes/commits') {
      await json([{
        sha: 'history-commit',
        html_url: 'https://github.com/owner/notes/commit/history-commit',
        commit: { message: 'Initial repository snapshot', author: { name: 'Test Author', date: '2026-11-30T12:00:00Z' } },
        author: { login: 'owner' },
      }]);
    } else if (url.pathname.startsWith('/repos/owner/notes/git/blobs/')) {
      const sha = url.pathname.split('/').at(-1)!;
      const value = contents[sha];
      if (value === undefined) { await json({ message: `Unknown blob ${sha}` }, 404); return; }
      await json({ encoding: 'base64', content: Buffer.from(value, 'utf8').toString('base64'), size: Buffer.byteLength(value) });
    } else {
      await json({ message: `Unexpected endpoint: ${url.pathname}` }, 404);
    }
  });

  await page.goto('/app');
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');
  await page.getByRole('button', { name: 'Активний репозиторій' }).click();
  await expect(page.getByRole('list', { name: 'Доступні репозиторії' })).toContainText('notes');
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'README.md', exact: true })).toBeVisible();
  const initialOpenValidation = page.waitForRequest(request => request.url().endsWith('/git/ref/heads/main'));
  await page.getByRole('button', { name: 'README.md', exact: true }).click();
  await initialOpenValidation;
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const editor = page.locator('.cm-content');
  await expect(editor).toContainText('# Original README');
  await editor.press('Control+A');
  await page.keyboard.insertText('# Local edit retained');
  await expect(editor).toHaveText('# Local edit retained');
  const cleanOpenRequest = page.waitForRequest(request => request.url().endsWith('/git/ref/heads/main'));
  await page.getByRole('button', { name: 'clean.md', exact: true }).click();
  await cleanOpenRequest;
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(editor).toContainText('# Clean v1');
  const deletedOpenRequest = page.waitForRequest(request => request.url().endsWith('/git/ref/heads/main'));
  await page.getByRole('button', { name: 'deleted.md', exact: true }).click();
  await deletedOpenRequest;
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(editor).toContainText('# Remove me');
  const secondOpenRequest = page.waitForRequest(request => request.url().endsWith('/git/ref/heads/main'));
  await page.getByRole('button', { name: 'second.md', exact: true }).click();
  await secondOpenRequest;
  await page.waitForLoadState('networkidle');
  await expect(editor).toContainText('# Original second');
  await editor.press('Control+A');
  await page.keyboard.insertText('# Local second retained');
  await expect(editor).toHaveText('# Local second retained');
  await expect.poll(async () => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gitnote-local');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const notes = await new Promise<Array<{ path: string; content: string; syncState: string }>>((resolve, reject) => {
      const tx = db.transaction('notes', 'readonly');
      const request = tx.objectStore('notes').getAll();
      tx.oncomplete = () => resolve(request.result
        .filter((item: { repositoryId: string; path: string }) => item.repositoryId === 'github:owner/notes#main' && ['README.md', 'second.md'].includes(item.path))
        .map((item: { path: string; content: string; syncState: string }) => ({ path: item.path, content: item.content, syncState: item.syncState }))
        .sort((left, right) => left.path.localeCompare(right.path)));
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return notes;
  })).toEqual([
    { path: 'README.md', content: '# Local edit retained', syncState: 'dirty' },
    { path: 'second.md', content: '# Local second retained', syncState: 'dirty' },
  ]);
  await expect(page.locator('.save-indicator')).toHaveCount(0);
  await expect(page.getByText('Збережено локально', { exact: true })).toHaveCount(0);

  head = 'head-2';
  treeSha = 'tree-2';
  files = [
    { path: 'README.md', type: 'blob', sha: 'readme-v2', size: Buffer.byteLength(contents['readme-v2']), mode: '100644' },
    { path: 'second.md', type: 'blob', sha: 'second-v2', size: Buffer.byteLength(contents['second-v2']), mode: '100644' },
    { path: 'clean.md', type: 'blob', sha: 'clean-v2', size: Buffer.byteLength(contents['clean-v2']), mode: '100644' },
    { path: 'remote-only.md', type: 'blob', sha: 'added-v1', size: Buffer.byteLength(contents['added-v1']), mode: '100644' },
  ];
  await page.getByRole('tab', { name: 'Git' }).click();
  await page.getByRole('button', { name: 'Перевірити GitHub' }).click();
  const panel = page.getByTestId('remote-changes');
  await expect(panel).toContainText('README.md');
  await expect(panel).toContainText('Конфлікт із локальними змінами');
  await expect(panel).toContainText('clean.md');
  await expect(panel).toContainText('deleted.md');
  await expect(panel).toContainText('remote-only.md');
  await page.getByRole('button', { name: 'Оновити без конфліктів' }).click();
  await expect(page.getByTestId('working-tree-panel')).toContainText('Конфліктів: 2');

  const state = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gitnote-local');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const result = await new Promise<{ notes: Array<{ path: string; content: string; baseSha?: string; syncState: string }>; baseline: Array<{ path: string; sha: string }> }>((resolve, reject) => {
      const tx = db.transaction(['notes', 'remoteFiles'], 'readonly');
      const notes = tx.objectStore('notes').getAll();
      const baseline = tx.objectStore('remoteFiles').getAll();
      tx.oncomplete = () => resolve({
        notes: notes.result.filter((item: { repositoryId: string }) => item.repositoryId === 'github:owner/notes#main'),
        baseline: baseline.result.filter((item: { repositoryId: string }) => item.repositoryId === 'github:owner/notes#main'),
      });
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return result;
  });
  expect(state.notes.find(note => note.path === 'README.md')).toMatchObject({
    content: '# Local edit retained', baseSha: 'readme-v1', syncState: 'conflict',
  });
  expect(state.notes.find(note => note.path === 'second.md')).toMatchObject({
    content: '# Local second retained', baseSha: 'second-v1', syncState: 'conflict',
  });
  expect(state.notes.find(note => note.path === 'clean.md')).toMatchObject({
    content: '# Clean v2', baseSha: 'clean-v2', syncState: 'clean',
  });
  expect(state.notes.find(note => note.path === 'remote-only.md')).toMatchObject({
    content: '# Added remotely', baseSha: 'added-v1', syncState: 'clean',
  });
  expect(state.notes.some(note => note.path === 'deleted.md')).toBe(false);
  expect(state.baseline).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: 'README.md', sha: 'readme-v1' }),
    expect.objectContaining({ path: 'clean.md', sha: 'clean-v2' }),
    expect.objectContaining({ path: 'remote-only.md', sha: 'added-v1' }),
  ]));
  expect(state.baseline.some(file => file.path === 'deleted.md')).toBe(false);

  await page.getByRole('button', { name: 'Порівняти версії README.md' }).click();
  const conflictDialog = page.getByRole('dialog', { name: 'Конфлікт файлу README.md' });
  await expect(conflictDialog).toContainText('Ваша версія');
  await expect(conflictDialog).toContainText('Версія на GitHub');
  await expect(conflictDialog).toContainText('# Local edit retained');
  await expect(conflictDialog).toContainText('# Remote README v2');
  await expect(conflictDialog).toContainText('буде замінено і втрачено назавжди');
  await conflictDialog.getByRole('button', { name: 'Скасувати' }).click();
  await page.getByRole('button', { name: 'Залишити локальну версію README.md' }).click();
  await expect(page.getByTestId('remote-changes')).toContainText('second.md');
  await page.getByRole('button', { name: 'Прийняти версію GitHub second.md' }).click();
  const confirmDialog = page.getByRole('dialog');
  await expect(confirmDialog).toContainText('Замінити локальний файл «second.md» версією з GitHub?');
  await confirmDialog.getByRole('button', { name: 'Прийняти GitHub' }).click();
  await expect(page.getByTestId('remote-changes')).toContainText('Віддалені файли відповідають останньому імпортованому знімку.');
  await expect(page.getByRole('button', { name: 'Зберегти всі зміни на GitHub', exact: true })).toBeEnabled();

  const resolvedState = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gitnote-local');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const result = await new Promise<{ notes: Array<{ path: string; content: string; baseSha?: string; syncState: string }>; baseline: Array<{ path: string; sha: string }> }>((resolve, reject) => {
      const tx = db.transaction(['notes', 'remoteFiles'], 'readonly');
      const notes = tx.objectStore('notes').getAll();
      const baseline = tx.objectStore('remoteFiles').getAll();
      tx.oncomplete = () => resolve({
        notes: notes.result.filter((item: { repositoryId: string }) => item.repositoryId === 'github:owner/notes#main'),
        baseline: baseline.result.filter((item: { repositoryId: string }) => item.repositoryId === 'github:owner/notes#main'),
      });
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return result;
  });
  expect(resolvedState.notes.find(note => note.path === 'README.md')).toMatchObject({
    content: '# Local edit retained', baseSha: 'readme-v2', syncState: 'dirty',
  });
  expect(resolvedState.notes.find(note => note.path === 'second.md')).toMatchObject({
    content: '# Remote second v2', baseSha: 'second-v2', syncState: 'clean',
  });
  expect(resolvedState.baseline).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: 'README.md', sha: 'readme-v2' }),
    expect.objectContaining({ path: 'second.md', sha: 'second-v2' }),
    expect.objectContaining({ path: 'clean.md', sha: 'clean-v2' }),
    expect.objectContaining({ path: 'remote-only.md', sha: 'added-v1' }),
  ]));
  await expect(page.getByTestId('remote-changes')).toContainText('0');
  await page.getByRole('tab', { name: 'Історія', exact: true }).click();
  const history = page.getByRole('region', { name: 'Історія комітів' });
  await expect(history).toContainText('owner/notes · main');
  await expect(history).toContainText('Initial repository snapshot');
  await expect(history).toContainText('Test Author');
  await page.getByRole('tab', { name: 'Файли', exact: true }).click();
  await expect(history).toHaveCount(0);
  expect(remoteWrites).toEqual([]);
});

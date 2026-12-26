import { expect, test } from '@playwright/test';

test('search results are isolated to the active local or GitHub workspace', async ({ page }) => {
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
    const fulfillJson = (json: unknown, status = 200) => route.fulfill({
      status, json, headers: { 'access-control-allow-origin': '*' },
    });
    const url = new URL(route.request().url());
    if (url.pathname === '/user') {
      await fulfillJson({ id: 12345, login: 'owner', name: 'Test Owner', avatar_url: 'https://avatars.githubusercontent.com/u/12345' });
    } else if (url.pathname === '/user/repos') {
      await fulfillJson([{
        id: 42, name: 'notes', full_name: 'owner/notes', private: true,
        description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' },
      }]);
    } else if (url.pathname === '/repos/owner/notes') {
      await fulfillJson({ id: 42, name: 'notes', full_name: 'owner/notes', private: true, description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' } });
    } else if (url.pathname === '/repos/owner/notes/branches') {
      await fulfillJson([{ name: 'main', commit: { sha: 'main-head' } }]);
    } else if (url.pathname === '/repos/owner/notes/git/ref/heads/main') {
      await fulfillJson({ object: { sha: 'main-head' } });
    } else if (url.pathname === '/repos/owner/notes/git/commits/main-head') {
      await fulfillJson({ tree: { sha: 'main-tree' } });
    } else if (url.pathname === '/repos/owner/notes/git/trees/main-tree') {
      await fulfillJson({ tree: [{ path: 'remote.md', type: 'blob', sha: 'remote-blob', size: 27, mode: '100644' }] });
    } else if (url.pathname === '/repos/owner/notes/git/blobs/remote-blob') {
      const body = '# shared needle from GitHub';
      const content = Buffer.from(body).toString('base64');
      await fulfillJson({ encoding: 'base64', content, size: Buffer.byteLength(body) });
    } else {
      await fulfillJson({ message: 'Unexpected test endpoint: ' + url.pathname }, 404);
    }
  });

  await page.goto('/app');
  await page.getByRole('button', { name: 'Відкрити локальний робочий простір' }).click();
  await page.getByRole('button', { name: 'Демонстраційна вкладка.md', exact: true }).click();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');
  await page.locator('.cm-content').fill('# shared needle from local workspace');
  await expect.poll(async () => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gitnote-local');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const note = await new Promise<{ content?: string }>((resolve, reject) => {
      const transaction = db.transaction('notes', 'readonly');
      const request = transaction.objectStore('notes').getAll();
      request.onsuccess = () => resolve(request.result.find((item: { repositoryId: string }) => item.repositoryId === 'local-workspace'));
      request.onerror = () => reject(request.error);
    });
    db.close();
    return note?.content ?? '';
  })).toContain('shared needle from local workspace');

  await page.getByRole('button', { name: 'Пошук у робочому просторі' }).click();
  const searchDialog = page.getByRole('dialog', { name: 'Пошук у робочому просторі' });
  await searchDialog.getByLabel('Пошуковий запит').fill('shared needle');
  await searchDialog.getByRole('button', { name: 'Знайти' }).click();
  await expect(searchDialog.getByRole('button', { name: /Демонстраційна вкладка/ })).toBeVisible();
  await expect(searchDialog.getByText('remote.md')).toHaveCount(0);
  await searchDialog.getByRole('button', { name: 'Закрити пошук' }).click();

  await page.getByRole('button', { name: 'Активний репозиторій' }).click();
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await page.getByRole('button', { name: 'remote.md', exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText('shared needle from GitHub');

  await page.getByRole('button', { name: 'Пошук у робочому просторі' }).click();
  const remoteSearch = page.getByRole('dialog', { name: 'Пошук у робочому просторі' });
  await remoteSearch.getByLabel('Пошуковий запит').fill('shared needle');
  await remoteSearch.getByRole('button', { name: 'Знайти' }).click();
  await expect(remoteSearch.getByText('remote.md')).toBeVisible();
  await expect(remoteSearch.getByRole('button', { name: /Демонстраційна вкладка/ })).toHaveCount(0);
  await expect(remoteSearch.getByText('Пошук охоплює документи лише поточного робочого простору.')).toBeVisible();
});

import { expect, test } from '@playwright/test';

test('renders a remote-only repository image from Markdown and caches the original file', async ({ page }) => {
  const markdown = '# Remote image\n\n![Remote asset](../assets/pixel.png)';
  const markdownBytes = Buffer.from(markdown, 'utf8');
  const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/r4sAAAAASUVORK5CYII=';
  const pngBytes = Buffer.from(pngBase64, 'base64');
  const blobRequests: string[] = [];

  await page.addInitScript(() => sessionStorage.setItem('gitnotes.github.access-token', 'test-token'));
  await page.route('https://api.github.com/**', async route => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, OPTIONS',
        'access-control-allow-headers': 'authorization, x-github-api-version, accept, content-type',
      }});
      return;
    }
    const url = new URL(route.request().url());
    const fulfillJson = (json: unknown, status = 200) => route.fulfill({
      status, json, headers: { 'access-control-allow-origin': '*' },
    });
    if (url.pathname === '/user') {
      await fulfillJson({ id: 12345, login: 'owner', name: 'Test Owner', avatar_url: 'https://avatars.githubusercontent.com/u/12345' });
      return;
    } else if (url.pathname.includes('/git/blobs/')) blobRequests.push(url.pathname);
    if (url.pathname === '/user/repos') {
      await fulfillJson([{
        id: 42, name: 'notes', full_name: 'owner/notes', private: true,
        description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' },
      }]);
    } else if (url.pathname === '/repos/owner/notes/branches') {
      await fulfillJson([{ name: 'main', commit: { sha: 'remote-head' } }]);
    } else if (url.pathname === '/repos/owner/notes/git/ref/heads/main') {
      await fulfillJson({ object: { sha: 'remote-head' } });
    } else if (url.pathname === '/repos/owner/notes/git/commits/remote-head') {
      await fulfillJson({ tree: { sha: 'remote-tree' } });
    } else if (url.pathname === '/repos/owner/notes/git/trees/remote-tree') {
      await fulfillJson({ tree: [
        { path: 'docs/README.md', type: 'blob', sha: 'readme-blob', size: markdownBytes.length, mode: '100644' },
        { path: 'assets/pixel.png', type: 'blob', sha: 'pixel-blob', size: pngBytes.length, mode: '100644' },
      ] });
    } else if (url.pathname === '/repos/owner/notes/git/blobs/readme-blob') {
      await fulfillJson({ encoding: 'base64', content: markdownBytes.toString('base64'), size: markdownBytes.length });
    } else if (url.pathname === '/repos/owner/notes/git/blobs/pixel-blob') {
      await fulfillJson({ encoding: 'base64', content: pngBytes.toString('base64'), size: pngBytes.length });
    } else {
      await fulfillJson({ message: `Unexpected endpoint: ${url.pathname}` }, 404);
    }
  });

  await page.goto('/app');
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Доступні репозиторії' })).toContainText('notes');
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  const docsFolder = page.getByRole('button', { name: 'docs', exact: true });
  await expect(docsFolder).toBeVisible();
  await docsFolder.click();
  await expect(page.getByRole('button', { name: 'README.md', exact: true })).toBeVisible();
  // Background search warmup fetches the unopened README once; opening it
  // must reuse that blob instead of downloading it again.
  await expect.poll(() => blobRequests).toEqual(['/repos/owner/notes/git/blobs/readme-blob']);

  await page.getByRole('button', { name: 'README.md', exact: true }).click();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('README');
  await expect.poll(() => blobRequests).toEqual(['/repos/owner/notes/git/blobs/readme-blob']);
  await page.getByRole('tab', { name: 'Preview', exact: true }).click();

  const image = page.getByRole('img', { name: 'Remote asset' });
  await expect(image).toBeVisible();
  await expect.poll(async () => image.getAttribute('src')).toMatch(/^blob:/);
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(1);
  expect(blobRequests).toEqual([
    '/repos/owner/notes/git/blobs/readme-blob',
    '/repos/owner/notes/git/blobs/pixel-blob',
  ]);

  const cached = await page.evaluate(async () => {
    const request = indexedDB.open('gitnote-local');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const result = await new Promise<{ binary: Array<{ path: string; baseSha?: string; syncState: string; size: number }>; baseline: Array<{ path: string; sha: string }>; notes: Array<{ path: string; content: string }> }>((resolve, reject) => {
      const tx = db.transaction(['binaryDocuments', 'remoteFiles', 'notes'], 'readonly');
      const binary = tx.objectStore('binaryDocuments').getAll();
      const baseline = tx.objectStore('remoteFiles').getAll();
      const notes = tx.objectStore('notes').getAll();
      tx.oncomplete = () => resolve({
        binary: binary.result.map((item: { path: string; baseSha?: string; syncState: string; size: number }) => ({
          path: item.path, baseSha: item.baseSha, syncState: item.syncState, size: item.size,
        })),
        baseline: baseline.result.map((item: { path: string; sha: string }) => ({ path: item.path, sha: item.sha })),
        notes: notes.result.map((item: { path: string; content: string }) => ({ path: item.path, content: item.content })),
      });
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return result;
  });
  expect(cached.binary).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: 'assets/pixel.png', baseSha: 'pixel-blob', syncState: 'clean', size: pngBytes.length }),
  ]));
  expect(cached.baseline).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: 'assets/pixel.png', sha: 'pixel-blob' }),
  ]));
  expect(cached.notes).toContainEqual({ path: 'docs/README.md', content: markdown });
});

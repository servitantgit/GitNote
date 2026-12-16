import { expect, test } from '@playwright/test';

test('moves a remote-only binary and rewrites inbound links in an unopened Markdown file', async ({ page }) => {
  const markdown = '# Repository notes\n\n[Download data](assets/data.bin)\n';
  const markdownBytes = Buffer.from(markdown, 'utf8');
  const binaryBytes = Buffer.from([0, 1, 2, 255]);
  const blobRequests: string[] = [];
  let holdMarkdownBlob = true;
  let releaseMarkdownBlob: (() => void) | null = null;

  await page.addInitScript(() => {
    sessionStorage.setItem('gitnotes.github.access-token', 'test-token');
    sessionStorage.setItem('gitnotes.github.repository-picker-pending', 'true');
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
    const fulfillJson = (json: unknown, status = 200) => route.fulfill({
      status, json, headers: { 'access-control-allow-origin': '*' },
    });

    if (url.pathname === '/user') {
      await fulfillJson({ id: 12345, login: 'owner', name: 'Test Owner', avatar_url: 'https://avatars.githubusercontent.com/u/12345' });
    } else if (url.pathname === '/user/repos') {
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
        { path: 'README.md', type: 'blob', sha: 'readme-blob', size: markdownBytes.length, mode: '100644' },
        { path: 'assets/data.bin', type: 'blob', sha: 'binary-blob', size: binaryBytes.length, mode: '100644' },
      ] });
    } else if (url.pathname === '/repos/owner/notes/git/blobs/readme-blob') {
      blobRequests.push(url.pathname);
      if (holdMarkdownBlob) await new Promise<void>(resolve => { releaseMarkdownBlob = resolve; });
      await fulfillJson({ encoding: 'base64', content: markdownBytes.toString('base64'), size: markdownBytes.length });
    } else if (url.pathname === '/repos/owner/notes/git/blobs/binary-blob') {
      blobRequests.push(url.pathname);
      await fulfillJson({ message: 'The remote-only binary body must not be downloaded.' }, 500);
    } else {
      await fulfillJson({ message: `Unexpected endpoint: ${route.request().method()} ${url.pathname}` }, 404);
    }
  });

  await page.goto('/app');
  const repositoryDialog = page.getByRole('dialog', { name: 'Репозиторії GitHub' });
  await expect(repositoryDialog).toBeVisible();
  await expect(page.getByRole('list', { name: 'Доступні репозиторії' })).toContainText('notes');
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await expect(repositoryDialog).toHaveCount(0);

  const assets = page.getByRole('button', { name: 'assets', exact: true });
  await expect(assets).toBeVisible();
  await assets.click();
  const dataFile = page.getByRole('button', { name: 'data.bin', exact: true });
  await expect(dataFile).toBeVisible();
  await page.getByRole('button', { name: 'Дії: data.bin' }).click();
  const menu = page.getByRole('menu', { name: 'Дії для data.bin' });
  await expect(menu).toBeVisible();
  await menu.getByLabel('Перемістити data.bin до папки').selectOption('');
  await menu.getByRole('button', { name: 'Перемістити', exact: true }).click();

  const confirmation = page.getByRole('dialog', { name: 'Оновити посилання в Markdown-файлах?' });
  await expect(confirmation).toBeVisible();
  await expect(confirmation).toContainText('1 ще не відкритих Markdown-файлів');
  await confirmation.getByRole('button', { name: 'Перемістити й оновити посилання' }).click();

  const progress = page.getByRole('dialog', { name: 'Перевірка посилань' });
  await expect(progress).toBeVisible();
  await expect(progress).toContainText('0 / 1');
  await expect.poll(() => blobRequests).toEqual(['/repos/owner/notes/git/blobs/readme-blob']);

  releaseMarkdownBlob?.();
  holdMarkdownBlob = false;
  await expect(progress).toHaveCount(0);

  const movedFile = page.getByRole('button', { name: 'data.bin', exact: true });
  await expect(movedFile).toBeVisible();
  await expect(page.getByRole('button', { name: 'Дії: data.bin' })).toBeVisible();

  const readme = page.getByRole('button', { name: 'README.md', exact: true });
  await readme.click();
  await expect(page.locator('.cm-content')).toContainText('[Download data](data.bin)');
  expect(blobRequests).toEqual(['/repos/owner/notes/git/blobs/readme-blob']);
});

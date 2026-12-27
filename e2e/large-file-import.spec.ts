import { expect, test } from '@playwright/test';
import { truncate, writeFile } from 'node:fs/promises';

const MIB = 1024 * 1024;

test('GitHub import names and skips files over GitHub size limits before writing', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('large-file-seeded')) {
      sessionStorage.setItem('large-file-seeded', '1');
      sessionStorage.setItem('gitnotes.github.access-token', 'test-token');
    }
  });
  await page.route('https://api.github.com/**', async route => {
    const method = route.request().method();
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
      'access-control-allow-headers': 'authorization, x-github-api-version, accept, content-type',
    };
    if (method === 'OPTIONS') { await route.fulfill({ status: 204, headers: cors }); return; }
    const url = new URL(route.request().url());
    const json = (value: unknown, status = 200) => route.fulfill({
      status, json: value, headers: { 'access-control-allow-origin': '*' },
    });
    if (url.pathname === '/user') {
      await json({ id: 12345, login: 'owner', name: 'Owner', avatar_url: 'https://avatars.githubusercontent.com/u/12345' });
    } else if (url.pathname === '/user/repos') {
      await json([{ id: 7, name: 'notes', full_name: 'owner/notes', private: true, description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' } }]);
    } else if (url.pathname === '/repos/owner/notes') {
      await json({ id: 7, name: 'notes', full_name: 'owner/notes', private: true, default_branch: 'main', owner: { login: 'owner' } });
    } else if (url.pathname === '/repos/owner/notes/branches') {
      await json([{ name: 'main', commit: { sha: 'head-1' } }]);
    } else if (url.pathname === '/repos/owner/notes/git/ref/heads/main') {
      await json({ object: { sha: 'head-1' } });
    } else if (url.pathname === '/repos/owner/notes/git/commits/head-1') {
      await json({ tree: { sha: 'tree-1' } });
    } else if (url.pathname === '/repos/owner/notes/git/trees/tree-1') {
      await json({ tree: [{ path: 'README.md', type: 'blob', sha: 'readme-v1', size: 10, mode: '100644' }] });
    } else if (url.pathname === '/repos/owner/notes/commits') {
      await json([]);
    } else if (url.pathname === '/repos/owner/notes/git/blobs/readme-v1') {
      await json({ encoding: 'base64', content: Buffer.from('# Original').toString('base64'), size: 10 });
    } else {
      await json({ message: `Unexpected ${url.pathname}` }, 404);
    }
  });

  await page.goto('/app');
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'README.md', exact: true })).toBeVisible();
  await page.waitForLoadState('networkidle');

  const importPdf = async (name: string, size: number) => {
    // Sparse fixture: Playwright refuses in-memory buffers over 50 MB, and
    // the app must reject/skip these before reading or writing content.
    const path = testInfo.outputPath(name);
    await writeFile(path, '');
    await truncate(path, size);
    const chooserPromise = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Імпортувати документ' }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles(path);
  };

  await importPdf('huge.pdf', 100 * MIB + 1);
  const blockedDialog = page.getByRole('dialog', { name: 'Великі файли для GitHub' });
  await expect(blockedDialog).toBeVisible();
  await expect(blockedDialog).toContainText('huge.pdf');
  await expect(blockedDialog).toContainText('100 MiB');
  await blockedDialog.getByRole('button', { name: 'Пропустити великі файли' }).click();
  await expect(page.getByRole('button', { name: 'huge.pdf', exact: true })).toHaveCount(0);
  await expect(page.getByText(/Пропущено: huge\.pdf — перевищує ліміт GitHub 100 MiB/)).toBeVisible();

  await importPdf('large.pdf', 50 * MIB + 1);
  const warningDialog = page.getByRole('dialog', { name: 'Великі файли для GitHub' });
  await expect(warningDialog).toBeVisible();
  await expect(warningDialog).toContainText('large.pdf');
  await expect(warningDialog).toContainText('50 MiB');
  await warningDialog.getByRole('button', { name: 'Пропустити великі файли' }).click();
  await expect(page.getByRole('button', { name: 'large.pdf', exact: true })).toHaveCount(0);
  await expect(page.getByText(/Пропущено: large\.pdf — пропущено за вибором/)).toBeVisible();
});

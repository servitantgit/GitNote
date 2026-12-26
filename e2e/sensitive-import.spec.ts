import { expect, test } from '@playwright/test';

test('sensitive import into a public GitHub workspace is quarantined and re-warned at commit', async ({ page }) => {
  const commitRequests: string[] = [];
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('sensitive-seeded')) {
      sessionStorage.setItem('sensitive-seeded', '1');
      sessionStorage.setItem('gitnotes.github.access-token', 'test-token');
    }
  });
  await page.route('https://api.github.com/**', async route => {
    const method = route.request().method();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS', 'access-control-allow-headers': 'authorization, x-github-api-version, accept, content-type' };
    if (method === 'OPTIONS') { await route.fulfill({ status: 204, headers: cors }); return; }
    const url = new URL(route.request().url());
    const json = (v: unknown, s = 200) => route.fulfill({ status: s, json: v, headers: { 'access-control-allow-origin': '*' } });
    if (method !== 'GET') commitRequests.push(`${method} ${url.pathname}`);
    if (url.pathname === '/user') await json({ id: 12345, login: 'owner', name: 'Owner', avatar_url: 'https://avatars.githubusercontent.com/u/12345' });
    else if (url.pathname === '/user/repos') await json([{ id: 7, name: 'notes', full_name: 'owner/notes', private: false, description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' } }]);
    else if (url.pathname === '/repos/owner/notes') await json({ id: 7, name: 'notes', full_name: 'owner/notes', private: false, default_branch: 'main', owner: { login: 'owner' } });
    else if (url.pathname === '/repos/owner/notes/branches') await json([{ name: 'main', commit: { sha: 'head-1' } }]);
    else if (url.pathname === '/repos/owner/notes/git/ref/heads/main') await json({ object: { sha: 'head-1' } });
    else if (url.pathname === '/repos/owner/notes/git/commits/head-1') await json({ tree: { sha: 'tree-1' } });
    else if (url.pathname === '/repos/owner/notes/git/trees/tree-1') await json({ tree: [{ path: 'README.md', type: 'blob', sha: 'readme-v1', size: 10, mode: '100644' }] });
    else if (url.pathname === '/repos/owner/notes/commits') await json([]);
    else if (url.pathname === '/repos/owner/notes/git/blobs/readme-v1') await json({ encoding: 'base64', content: Buffer.from('# Original').toString('base64'), size: 10 });
    else await json({ message: `Unexpected ${url.pathname}` }, 404);
  });

  await page.goto('/app');
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'README.md', exact: true })).toBeVisible();
  await page.waitForLoadState('networkidle');

  const importEnv = async () => {
    const chooserPromise = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Імпортувати документ' }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles({ name: '.env', mimeType: 'text/plain', buffer: Buffer.from('SECRET=1') });
  };

  await importEnv();
  const dialog = page.getByRole('dialog', { name: 'Схоже на секрети' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('.env');
  await expect(dialog).toContainText('публічний');
  await dialog.getByRole('button', { name: 'Пропустити ці файли' }).click();
  await expect(page.getByRole('button', { name: '.env', exact: true })).toHaveCount(0);

  await importEnv();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Імпортувати включно з ними' }).click();
  await expect(page.getByRole('button', { name: '.env', exact: true })).toBeVisible();

  await page.getByRole('tab', { name: /Git/ }).click();
  await expect(page.getByTestId('working-tree-panel').getByText('Схоже на секрети', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Зберегти всі зміни на GitHub' }).click();
  const commitDialog = page.getByRole('dialog', { name: 'Схоже на секрети' });
  await expect(commitDialog).toBeVisible();
  await expect(commitDialog).toContainText('.env');
  await expect(commitDialog).toContainText('публічний');
  await commitDialog.getByRole('button', { name: 'Скасувати' }).click();
  expect(commitRequests).toEqual([]);
});

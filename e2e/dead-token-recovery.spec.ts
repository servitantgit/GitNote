import { expect, test } from '@playwright/test';

test('a dead stored token clears the session and returns to the login gate without the error gate', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('dead-token-seeded')) {
      sessionStorage.setItem('dead-token-seeded', '1');
      sessionStorage.setItem('gitnotes.github.access-token', 'dead-token');
    }
  });
  await page.route('https://api.github.com/user', async route => {
    const corsHeaders = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, OPTIONS',
      'access-control-allow-headers': 'authorization, x-github-api-version, accept, content-type',
    };
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: corsHeaders });
      return;
    }
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ message: 'Bad credentials' }),
    });
  });

  await page.goto('/app');

  await expect(page).toHaveURL(/\/app$/, { timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'Увійдіть до GitNotes' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Сесію GitHub завершено.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Увійти через GitHub' })).toBeVisible();
  await expect(page.getByTestId('workspace-file-tree')).toHaveCount(0);
  await expect(page.getByText('Bad credentials')).toHaveCount(0);
  await page.getByRole('button', { name: 'Відкрити локальний простір' }).click();
  await expect(page.getByTestId('workspace-file-tree')).toBeVisible({ timeout: 15_000 });
  const storedToken = await page.evaluate(() => sessionStorage.getItem('gitnotes.github.access-token'));
  expect(storedToken).toBeNull();
});

test('a token dying mid-session returns to the login gate instead of a dead-end error', async ({ page }) => {
  // Laptop session: identity verifies, workspace opens a GitHub note.
  // Then the token dies (phone login/expiry) and the next GitHub call 401s.
  let tokenDead = false;
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('mid-session-seeded')) {
      sessionStorage.setItem('mid-session-seeded', '1');
      sessionStorage.setItem('gitnotes.github.access-token', 'laptop-token');
    }
  });
  await page.route('https://api.github.com/**', async route => {
    const method = route.request().method();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS', 'access-control-allow-headers': 'authorization, x-github-api-version, accept, content-type' };
    if (method === 'OPTIONS') { await route.fulfill({ status: 204, headers: cors }); return; }
    const url = new URL(route.request().url());
    const json = (v: unknown, s = 200) => route.fulfill({ status: s, json: v, headers: { 'access-control-allow-origin': '*' } });
    if (tokenDead && url.pathname !== '/user') { await json({ message: 'Bad credentials' }, 401); return; }
    if (url.pathname === '/user') await json({ id: 12345, login: 'owner', name: 'Owner', avatar_url: 'https://avatars.githubusercontent.com/u/12345' });
    else if (url.pathname === '/user/repos') await json([{ id: 7, name: 'notes', full_name: 'owner/notes', private: true, description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' } }]);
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
  await page.getByRole('button', { name: 'README.md', exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText('# Original');
  await page.waitForLoadState('networkidle');

  tokenDead = true;
  await page.reload({ waitUntil: 'commit' }).catch(() => undefined);

  await expect(page).toHaveURL(/\/app$/, { timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'Увійдіть до GitNotes' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Сесію GitHub завершено.')).toBeVisible();
  await expect(page.getByTestId('workspace-file-tree')).toHaveCount(0);
  await page.getByRole('button', { name: 'Відкрити локальний простір' }).click();
  await expect(page.getByTestId('workspace-file-tree')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'README.md', exact: true })).toHaveCount(0);
  await expect(page.getByText('Bad credentials')).toHaveCount(0);
  const storedToken = await page.evaluate(() => sessionStorage.getItem('gitnotes.github.access-token'));
  expect(storedToken).toBeNull();
});

test('a token dying mid-session flushes the pending edit and explains itself', async ({ page }) => {
  let tokenDead = false;
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('mid-session-flush-seeded')) {
      sessionStorage.setItem('mid-session-flush-seeded', '1');
      sessionStorage.setItem('gitnotes.github.access-token', 'laptop-token');
    }
  });
  await page.route('https://api.github.com/**', async route => {
    const method = route.request().method();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS', 'access-control-allow-headers': 'authorization, x-github-api-version, accept, content-type' };
    if (method === 'OPTIONS') { await route.fulfill({ status: 204, headers: cors }); return; }
    const url = new URL(route.request().url());
    const json = (v: unknown, s = 200) => route.fulfill({ status: s, json: v, headers: { 'access-control-allow-origin': '*' } });
    if (tokenDead && url.pathname !== '/user') { await json({ message: 'Bad credentials' }, 401); return; }
    if (url.pathname === '/user') await json({ id: 12345, login: 'owner', name: 'Owner', avatar_url: 'https://avatars.githubusercontent.com/u/12345' });
    else if (url.pathname === '/user/repos') await json([{ id: 7, name: 'notes', full_name: 'owner/notes', private: true, description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' } }]);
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
  await page.getByRole('button', { name: 'README.md', exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText('# Original');
  await page.waitForLoadState('networkidle');

  // Edit inside the autosave window, then the token dies on the next call.
  await page.locator('.cm-content').fill('# Edited before the token died');
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
  tokenDead = true;
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await expect(page).toHaveURL(/\/app$/, { timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'Увійдіть до GitNotes' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Сесію GitHub завершено.')).toBeVisible();
  await expect(page.getByText(/зміни, ще не збережені на GitHub, залишилися в цьому браузері/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Увійти через GitHub' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Відкрити локальний простір' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'README.md', exact: true })).toHaveCount(0);
  const stored = await page.evaluate(async () => {
    const { database } = await import('/src/infrastructure/storage/database.ts');
    const note = (await database.notes.toArray()).find(item => item.path === 'README.md');
    return note?.content ?? null;
  });
  expect(stored).toBe('# Edited before the token died');
});

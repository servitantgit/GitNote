import { expect, test } from '@playwright/test';
import { mockOAuthHandoff } from './authenticated-workspace';

test('shows the GitNotes landing page and clear entry points', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'Нотатки й документи. Під вашим контролем.' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Увійти через GitHub' })).toHaveAttribute('href', '/auth/login');
  await expect(page.getByRole('navigation', { name: 'Головна навігація' }).getByRole('link', { name: 'Як це працює' })).toHaveAttribute('href', '#workflow');
  await expect(page.getByRole('link', { name: 'Відкрити локальний простір' })).toHaveAttribute('href', '/app');
  await expect(page.getByText(/додатковий локальний простір; його файли залишаються тільки в цьому браузері/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Різні формати' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Пошук по всьому' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Встановлюється як застосунок' })).toBeVisible();
  await expect(page.getByText(/Токен ніколи не потрапляє в URL/)).toBeVisible();

  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    page: document.documentElement.scrollWidth,
  }));
  expect(dimensions.page).toBeLessThanOrEqual(dimensions.viewport);
});

test('mounts the real local workspace only after explicit landing choice and keeps it after same-session reload', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Відкрити локальний простір' }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByTestId('workspace-file-tree')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Активний репозиторій' })).toContainText('Локальний робочий простір');
  await page.reload();
  await expect(page.getByTestId('workspace-file-tree')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Активний репозиторій' })).toContainText('Локальний робочий простір');
});

test('routes GitHub OAuth directly to repository and branch selection, then opens the imported workspace', async ({ page }) => {
  await mockOAuthHandoff(page);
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
    } else if (url.pathname === '/repos/owner/notes/branches') {
      await fulfillJson([{ name: 'main', commit: { sha: 'remote-head' } }]);
    } else if (url.pathname === '/repos/owner/notes/git/ref/heads/main') {
      await fulfillJson({ object: { sha: 'remote-head' } });
    } else if (url.pathname === '/repos/owner/notes/git/commits/remote-head') {
      await fulfillJson({ tree: { sha: 'remote-tree' } });
    } else if (url.pathname === '/repos/owner/notes/git/trees/remote-tree') {
      await fulfillJson({ tree: [{ path: 'README.md', type: 'blob', sha: 'readme-blob', size: 12, mode: '100644' }] });
    } else {
      await fulfillJson({ message: `Unexpected endpoint: ${url.pathname}` }, 404);
    }
  });

  await page.goto('/#gh_handoff=example-access-token');

  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Доступні репозиторії' })).toContainText('notes');
  await expect.poll(() => page.evaluate(() => window.sessionStorage.getItem('gitnotes.github.access-token')))
    .toBe('example-access-token');
  await expect.poll(() => new URL(page.url()).hash).toBe('');

  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Активний репозиторій' })).toContainText('notes');
  await expect(page.getByRole('button', { name: 'README.md', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toHaveCount(0);
});

test('keeps the landing page readable on a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Нотатки й документи. Під вашим контролем.' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Увійти через GitHub' })).toBeVisible();

  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    page: document.documentElement.scrollWidth,
  }));
  expect(dimensions.page).toBeLessThanOrEqual(dimensions.viewport);
});


test('creates a private GitHub repository from the picker and opens it', async ({ page }) => {
  await mockOAuthHandoff(page);
  let createBody: Record<string, unknown> | null = null;
  await page.route('https://api.github.com/**', async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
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
    const url = new URL(request.url());
    const repository = {
      id: 43, name: 'moi-notatky', full_name: 'owner/moi-notatky', private: true,
      description: 'GitNotes workspace', default_branch: 'main', pushed_at: null,
      owner: { login: 'owner' },
    };
    if (url.pathname === '/user') {
      await fulfillJson({ id: 12345, login: 'owner', name: 'Test Owner', avatar_url: 'https://avatars.githubusercontent.com/u/12345' });
    } else if (url.pathname === '/user/repos' && request.method() === 'POST') {
      createBody = request.postDataJSON() as Record<string, unknown>;
      await fulfillJson(repository, 201);
    } else if (url.pathname === '/user/repos') {
      await fulfillJson([]);
    } else if (url.pathname === '/repos/owner/moi-notatky/git/ref/heads/main') {
      await fulfillJson({ object: { sha: 'new-head' } });
    } else if (url.pathname === '/repos/owner/moi-notatky/git/commits/new-head') {
      await fulfillJson({ tree: { sha: 'new-tree' } });
    } else if (url.pathname === '/repos/owner/moi-notatky/git/trees/new-tree') {
      await fulfillJson({ tree: [{ path: 'README.md', type: 'blob', sha: 'readme-blob', size: 12, mode: '100644' }] });
    } else {
      await fulfillJson({ message: `Unexpected endpoint: ${url.pathname}` }, 404);
    }
  });

  await page.goto('/#gh_handoff=example-access-token');
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await page.getByRole('button', { name: 'Створити новий приватний репозиторій' }).click();
  await page.getByLabel('Назва нового репозиторію').fill('moi-notatky');
  await page.getByRole('button', { name: 'Створити й відкрити' }).click();
  await expect(page.getByRole('button', { name: 'Активний репозиторій' })).toContainText('moi-notatky');
  await expect(page.getByRole('button', { name: 'README.md', exact: true })).toBeVisible();
  expect(createBody).toEqual({
    name: 'moi-notatky', private: true, auto_init: true, description: 'GitNotes workspace',
  });
});

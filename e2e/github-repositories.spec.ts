import { expect, test } from '@playwright/test';

test('lists GitHub repositories and imports the selected branch', async ({ page }) => {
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
    if (url.pathname === '/user/repos') {
      await fulfillJson([{
        id: 42, name: 'notes', full_name: 'owner/notes', private: true,
        description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' },
      }]);
      return;
    }
    if (url.pathname === '/repos/owner/notes/branches') {
      await fulfillJson([
        { name: 'main', commit: { sha: 'main-sha' } },
        { name: 'develop', commit: { sha: 'develop-sha' } },
      ]);
      return;
    } else if (url.pathname === '/repos/owner/notes/git/ref/heads/develop') {
      await fulfillJson({ object: { sha: 'develop-head' } });
    } else if (url.pathname === '/repos/owner/notes/git/commits/develop-head') {
      await fulfillJson({ tree: { sha: 'develop-tree' } });
    } else if (url.pathname === '/repos/owner/notes/git/trees/develop-tree') {
      await fulfillJson({ tree: [{ path: 'README.md', type: 'blob', sha: 'readme-blob', size: 16, mode: '100644' }] });
    } else if (url.pathname === '/repos/owner/notes/git/blobs/readme-blob') {
      const content = Buffer.from('# develop branch').toString('base64');
      await fulfillJson({ encoding: 'base64', content, size: 16 });
    } else {
      await fulfillJson({ message: 'Unexpected test endpoint' }, 404);
    }
  });

  await page.goto('/app');
  await page.getByRole('button', { name: 'Репозиторії GitHub', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Репозиторії GitHub' })).toBeVisible();
  await expect(page.getByLabel('Репозиторій', { exact: true })).toContainText('owner/notes');
  await expect(page.getByLabel('Гілка')).toHaveValue('main');
  await page.getByLabel('Гілка').selectOption('develop');
  await page.getByRole('button', { name: 'Підключити й завантажити' }).click();

  await page.getByRole('button', { name: 'Репозиторії GitHub', exact: true }).click();
  const connected = page.getByRole('region', { name: 'Додані репозиторії' });
  await expect(connected).toContainText('owner/notes');
  await expect(connected).toContainText('develop');
  await expect(connected).toContainText('Зміни зберігаються локально. Коміти та перегляд/розв’язання конфліктів доступні в панелі «Зміни Git».');
});

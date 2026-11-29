import { expect, test } from '@playwright/test';

test('lists GitHub repositories and imports the selected branch', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('gitnotes.github.access-token', 'test-token'));
  await page.route('https://api.github.com/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/user/repos') {
      await route.fulfill({ json: [{
        id: 42, name: 'notes', full_name: 'owner/notes', private: true,
        description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' },
      }] });
      return;
    }
    if (url.pathname === '/repos/owner/notes/branches') {
      await route.fulfill({ json: [
        { name: 'main', commit: { sha: 'main-sha' } },
        { name: 'develop', commit: { sha: 'develop-sha' } },
      ] });
      return;
    } else if (url.pathname === '/repos/owner/notes/git/ref/heads/develop') {
      await route.fulfill({ json: { object: { sha: 'develop-head' } } });
    } else if (url.pathname === '/repos/owner/notes/git/commits/develop-head') {
      await route.fulfill({ json: { tree: { sha: 'develop-tree' } } });
    } else if (url.pathname === '/repos/owner/notes/git/trees/develop-tree') {
      await route.fulfill({ json: { tree: [{ path: 'README.md', type: 'blob', sha: 'readme-blob', size: 16, mode: '100644' }] } });
    } else if (url.pathname === '/repos/owner/notes/git/blobs/readme-blob') {
      const content = Buffer.from('# develop branch').toString('base64');
      await route.fulfill({ json: { encoding: 'base64', content, size: 16 } });
    } else {
      await route.fulfill({ status: 404, json: { message: 'Unexpected test endpoint' } });
    }
  });

  await page.goto('/app');
  await page.getByRole('button', { name: 'Репозиторії GitHub' }).click();
  await expect(page.getByRole('heading', { name: 'Репозиторії GitHub' })).toBeVisible();
  await expect(page.getByLabel('Репозиторій', { exact: true })).toContainText('owner/notes');
  await expect(page.getByLabel('Гілка')).toHaveValue('main');
  await page.getByLabel('Гілка').selectOption('develop');
  await page.getByRole('button', { name: 'Підключити й завантажити' }).click();

  await page.getByRole('button', { name: 'Репозиторії GitHub' }).click();
  const connected = page.getByRole('region', { name: 'Додані репозиторії' });
  await expect(connected).toContainText('owner/notes');
  await expect(connected).toContainText('develop');
  await expect(connected).toContainText('Зміни зберігаються локально. Commit, Push і конфлікти ще не реалізовані.');
});

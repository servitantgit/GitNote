import { expect, test } from '@playwright/test';

test('lists GitHub repositories and connects the selected branch tree', async ({ page }) => {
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
      return;
    } else if (url.pathname === '/repos/owner/notes') {
      await fulfillJson({ id: 42, name: 'notes', full_name: 'owner/notes', private: true, description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' }, permissions: { push: true } });
      return;
    } else if (url.pathname === '/user/repos') {
      await fulfillJson([{
        id: 42, name: 'notes', full_name: 'owner/notes', private: true,
        description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' },
        permissions: { push: true },
      }, {
        id: 43, name: 'shared', full_name: 'other/shared', private: false,
        description: null, default_branch: 'develop', pushed_at: null, owner: { login: 'other' },
        permissions: { push: false },
      }]);
      return;
    }
    if (url.pathname === '/repos/owner/notes/branches') {
      await fulfillJson([
        { name: 'main', commit: { sha: 'main-sha' } },
        { name: 'develop', commit: { sha: 'develop-sha' } },
      ]);
      return;
    } else if (url.pathname === '/repos/owner/notes/git/ref/heads/main') {
      await fulfillJson({ object: { sha: 'main-head' } });
    } else if (url.pathname === '/repos/owner/notes/git/commits/main-head') {
      await fulfillJson({ tree: { sha: 'main-tree' } });
    } else if (url.pathname === '/repos/owner/notes/git/trees/main-tree') {
      await fulfillJson({ tree: [{ path: 'main.md', type: 'blob', sha: 'main-blob', size: 13, mode: '100644' }] });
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
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Репозиторії GitHub' })).toBeVisible();
  const repositoryList = page.getByRole('list', { name: 'Доступні репозиторії' });
  await expect(repositoryList).toContainText('owner/notes');
  await expect(repositoryList).toContainText('Приватний');
  await expect(repositoryList).toContainText('main');
  await expect(repositoryList).toContainText('other/shared');
  await expect(repositoryList).toContainText('Публічний');
  await expect(repositoryList).toContainText('develop');
  await expect(repositoryList).toContainText('Лише читання');
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await expect(page.getByTestId('active-repository-label')).toContainText('owner/notes · main · Приватний');
  await expect(page.getByLabel('Приватний репозиторій')).toBeVisible();
  await expect(page.getByRole('button', { name: 'main.md', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Поточна гілка: main' }).click();
  await page.getByRole('menuitemradio', { name: 'develop' }).click();

  await page.getByRole('button', { name: 'Активний репозиторій' }).click();
  await expect(page.getByRole('region', { name: 'Додані репозиторії' })).toHaveCount(0);
  await expect(page.getByTestId('active-repository-label')).toBeVisible();
  const activeRepository = page.getByTestId('active-repository-label');
  await expect(activeRepository).toContainText('notes');
  await page.getByRole('button', { name: 'Відкрити локальний робочий простір' }).click();
  await expect(activeRepository).toContainText('Локальний робочий простір');

  await page.getByRole('button', { name: 'Активний репозиторій' }).click();
  await page.getByRole('button', { name: 'Відкрити локальний робочий простір' }).click();
  await expect(activeRepository).toContainText('Локальний робочий простір');
  await page.getByRole('button', { name: 'Активний репозиторій' }).click();
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await expect(activeRepository).toContainText('notes');
});


test('keeps each connected branch in an independent local workspace', async ({ page }) => {
  const branchData = {
    main: { head: 'main-head', tree: 'main-tree', path: 'main.md', blob: 'main-blob', content: '# Main branch' },
    develop: { head: 'develop-head', tree: 'develop-tree', path: 'develop.md', blob: 'develop-blob', content: '# Develop branch' },
  };
  const writes: string[] = [];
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
      return;
    }
    if (route.request().method() !== 'GET') writes.push(route.request().method() + ' ' + url.pathname);
    if (url.pathname === '/repos/owner/notes') {
      await fulfillJson({ id: 42, name: 'notes', full_name: 'owner/notes', private: true, description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' } });
      return;
    } else if (url.pathname === '/user/repos') {
      await fulfillJson([{
        id: 42, name: 'notes', full_name: 'owner/notes', private: true,
        description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' },
      }]);
    } else if (url.pathname === '/repos/owner/notes/branches') {
      await fulfillJson([{ name: 'main', commit: { sha: 'main-head' } }, { name: 'develop', commit: { sha: 'develop-head' } }]);
    } else {
      const match = url.pathname.match(/^\/repos\/owner\/notes\/git\/(ref\/heads|commits|trees|blobs)\/(.+)$/);
      if (!match) {
        await fulfillJson({ message: 'Unexpected test endpoint: ' + url.pathname }, 404);
        return;
      }
      const [, kind, value] = match;
      const branch = value === 'main' || value === 'develop' ? value : null;
      if (kind === 'ref/heads' && branch) {
        await fulfillJson({ object: { sha: branchData[branch].head } });
      } else if (kind === 'commits') {
        const data = Object.values(branchData).find(item => item.head === value);
        if (!data) { await fulfillJson({ message: 'Unknown commit' }, 404); return; }
        await fulfillJson({ tree: { sha: data.tree } });
      } else if (kind === 'trees') {
        const data = Object.values(branchData).find(item => item.tree === value);
        if (!data) { await fulfillJson({ message: 'Unknown tree' }, 404); return; }
        await fulfillJson({ tree: [{ path: data.path, type: 'blob', sha: data.blob, size: Buffer.byteLength(data.content), mode: '100644' }] });
      } else if (kind === 'blobs') {
        const data = Object.values(branchData).find(item => item.blob === value);
        if (!data) { await fulfillJson({ message: 'Unknown blob' }, 404); return; }
        const content = Buffer.from(data.content).toString('base64');
        await fulfillJson({ encoding: 'base64', content, size: Buffer.byteLength(data.content) });
      } else {
        await fulfillJson({ message: 'Unexpected test endpoint: ' + url.pathname }, 404);
      }
    }
  });

  await page.goto('/app');
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  const activeRepository = page.getByTestId('active-repository-label');
  await expect(activeRepository).toContainText('notes');
  const mainFile = page.getByRole('button', { name: 'main.md', exact: true });
  await expect(mainFile).toBeVisible();
  const initialMainValidation = page.waitForRequest(request => request.url().endsWith('/git/ref/heads/main'));
  await mainFile.click();
  await initialMainValidation;
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.cm-content')).toContainText('Main branch');
  await page.locator('.cm-content').fill('# Main branch local edit');
  await expect.poll(async () => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gitnote-local');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const value = await new Promise<string>((resolve, reject) => {
      const tx = db.transaction('notes', 'readonly');
      const request = tx.objectStore('notes').getAll();
      tx.oncomplete = () => resolve(request.result.find((item: { repositoryId: string }) => item.repositoryId === 'github:owner/notes#main')?.content ?? '');
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return value;
  })).toBe('# Main branch local edit');

  await page.getByRole('button', { name: 'Поточна гілка: main' }).click();
  await page.getByRole('menuitemradio', { name: 'develop' }).click();
  await expect(activeRepository).toContainText('notes');
  await expect(page.getByRole('button', { name: 'develop.md', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'main.md', exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Поточна гілка: develop' }).click();
  await page.getByRole('menuitemradio', { name: 'main' }).click();
  await expect(activeRepository).toContainText('notes');
  await expect(page.getByRole('button', { name: 'main.md', exact: true })).toBeVisible();
  await page.waitForLoadState('networkidle');
  const mainVersionChoice = page.getByRole('dialog', { name: 'Є локальна та віддалена версії' });
  if (await mainVersionChoice.isVisible()) {
    await mainVersionChoice.getByRole('button', { name: 'Відкрити локальну' }).click();
  }
  await expect(page.locator('.cm-content')).toContainText('Main branch local edit');
  await page.getByRole('button', { name: 'Поточна гілка: main' }).click();
  await page.getByRole('menuitemradio', { name: 'develop' }).click();
  await expect(activeRepository).toContainText('notes');
  await expect(page.getByRole('button', { name: 'develop.md', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'develop.md', exact: true }).click();

  await page.getByRole('button', { name: 'Активний репозиторій' }).click();
  await page.getByRole('button', { name: 'Відкрити локальний робочий простір' }).click();
  await page.getByRole('button', { name: 'Демонстраційна вкладка.md', exact: true }).click();

  const activeRepositoryTab = page.locator('.document-tab.active');
  await expect(activeRepositoryTab).toHaveCount(1);
  const activeRepositoryTabBackground = await activeRepositoryTab.evaluate(element => getComputedStyle(element).backgroundColor);

  const inactiveMainTab = page.locator('.document-tab.inactive').filter({
    has: page.getByRole('tab', { name: /^main(?: Є незбережені зміни)?$/ }),
  });
  await expect(inactiveMainTab).toHaveCount(1);
  const inactiveTabButton = inactiveMainTab.getByRole('tab');
  await expect(inactiveTabButton).toHaveAttribute('title', /Репозиторій: owner\/notes.*Неактивний репозиторій/);
  const inactiveBackground = await inactiveMainTab.evaluate(element => getComputedStyle(element).backgroundColor);
  expect(inactiveBackground).not.toBe(activeRepositoryTabBackground);
  expect(writes).toEqual([]);
});


test('Git and commit history open as separate sidebar contexts', async ({ page }) => {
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
    const url = new URL(route.request().url());
    const fulfillJson = (json: unknown, status = 200) => route.fulfill({ status, json, headers: { 'access-control-allow-origin': '*' } });
    if (url.pathname === '/user') {
      await fulfillJson({ id: 12345, login: 'owner', name: 'Test Owner', avatar_url: 'https://avatars.githubusercontent.com/u/12345' });
    } else if (url.pathname === '/user/repos') {
      await fulfillJson([{ id: 42, name: 'notes', full_name: 'owner/notes', private: true, description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' } }]);
    } else if (url.pathname === '/repos/owner/notes/branches') {
      await fulfillJson([{ name: 'main', commit: { sha: 'head-sha' } }]);
    } else if (url.pathname === '/repos/owner/notes/git/ref/heads/main') {
      await fulfillJson({ object: { sha: 'head-sha' } });
    } else if (url.pathname === '/repos/owner/notes/git/commits/head-sha') {
      await fulfillJson({ tree: { sha: 'tree-sha' } });
    } else if (url.pathname === '/repos/owner/notes/git/trees/tree-sha') {
      await fulfillJson({ tree: [] });
    } else if (url.pathname === '/repos/owner/notes/commits') {
      await fulfillJson([{
        sha: '1234567890abcdef',
        html_url: 'https://github.com/owner/notes/commit/1234567890abcdef',
        commit: { message: 'Initial workspace commit', author: { name: 'Test Author', date: '2026-12-13T10:00:00Z' } },
      }]);
    } else if (url.pathname === '/repos/owner/notes/commits/1234567890abcdef') {
      await fulfillJson({
        sha: '1234567890abcdef',
        commit: { message: 'Initial workspace commit', author: { name: 'Test Author', date: '2026-12-13T10:00:00Z' } },
        stats: { total: 2, additions: 3, deletions: 1 },
        files: [
          { filename: 'README.md', status: 'modified', additions: 2, deletions: 1, changes: 3, patch: '@@ -1 +1,2 @@\n-old line\n+new line\n+another line' },
          { filename: 'docs/guide.md', status: 'added', additions: 1, deletions: 0, changes: 1, patch: '@@ -0,0 +1 @@\n+Guide' },
        ],
      });
    } else {
      await fulfillJson({ message: 'Unexpected test endpoint: ' + url.pathname }, 404);
    }
  });

  await page.goto('/app');
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await expect(page.getByTestId('active-repository-label')).toContainText('notes');

  const files = page.getByRole('tab', { name: 'Файли' });
  const git = page.getByRole('tab', { name: 'Git' });
  const history = page.getByRole('tab', { name: 'Історія' });
  await expect(files).toHaveAttribute('aria-selected', 'true');
  await git.click();
  await expect(git).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('working-tree-panel')).toBeVisible();
  await expect(page.locator('.workspace-file-tree')).toHaveCount(0);

  await history.click();
  await expect(history).toHaveAttribute('aria-selected', 'true');
  const historyPanel = page.getByRole('region', { name: 'Історія комітів' });
  await expect(historyPanel).toBeVisible();
  await expect(historyPanel).toContainText('Initial workspace commit');
  await expect(page.getByTestId('working-tree-panel')).toHaveCount(0);
  await historyPanel.getByRole('button', { name: /Initial workspace commit/ }).click();
  const commitDetail = page.getByRole('dialog', { name: 'Зміни коміту 1234567' });
  await expect(commitDetail).toBeVisible();
  await expect(commitDetail).toContainText('README.md');
  await expect(commitDetail).toContainText('docs/guide.md');
  await expect(commitDetail).toContainText('+new line');
  await expect(commitDetail).toContainText('-old line');
  await expect(commitDetail).toContainText('+3');
  await expect(commitDetail.locator('.commit-history-diff-line.removed .commit-history-line-number').first()).toHaveText('1');
  await expect(commitDetail.locator('.commit-history-diff-line.added .commit-history-line-number').nth(1)).toHaveText('1');
  await expect(page).toHaveURL(/\/app$/);
  await commitDetail.getByRole('button', { name: 'Закрити перегляд змін' }).click();
  await expect(commitDetail).toHaveCount(0);
  await expect(historyPanel).toBeVisible();

  await files.click();
  await expect(files).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.workspace-file-tree')).toBeVisible();
  await expect(historyPanel).toHaveCount(0);
});


test('shows MD-Editor-style modified markers only after a remote document is edited', async ({ page }) => {
  const markdown = '# Original README';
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
    } else if (url.pathname === '/repos/owner/notes/branches') {
      await fulfillJson([{ name: 'main', commit: { sha: 'head-sha' } }]);
    } else if (url.pathname === '/repos/owner/notes/git/ref/heads/main') {
      await fulfillJson({ object: { sha: 'head-sha' } });
    } else if (url.pathname === '/repos/owner/notes/git/commits/head-sha') {
      await fulfillJson({ tree: { sha: 'tree-sha' } });
    } else if (url.pathname === '/repos/owner/notes/git/trees/tree-sha') {
      await fulfillJson({ tree: [{
        path: 'README.md', type: 'blob', sha: 'readme-blob',
        size: Buffer.byteLength(markdown), mode: '100644',
      }] });
    } else if (url.pathname === '/repos/owner/notes/git/blobs/readme-blob') {
      await fulfillJson({
        encoding: 'base64', content: Buffer.from(markdown).toString('base64'),
        size: Buffer.byteLength(markdown),
      });
    } else {
      await fulfillJson({ message: 'Unexpected test endpoint: ' + url.pathname }, 404);
    }
  });

  await page.goto('/app');
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await expect(page.getByTestId('active-repository-label')).toContainText('notes');

  const file = page.getByRole('button', { name: 'README.md', exact: true });
  await expect(file).toBeVisible();
  await file.click();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('README');
  await expect(file.locator('.file-tree-change-status')).toHaveCount(0);
  await expect(page.locator('.document-tab .tab-dirty-indicator')).toHaveCount(0);
  await expect(page.locator('.save-indicator')).toHaveCount(0);
  await expect(page.getByText('Збережено локально', { exact: true })).toHaveCount(0);
  await expect(page.locator('.local-only-indicator, .sidebar-footer')).toHaveCount(0);
  await expect(page.getByText('Локально', { exact: true })).toHaveCount(0);

  await page.locator('.cm-content').fill('# Edited locally');
  // Read immediately after the editor event: a delayed Working Tree refresh
  // must not be able to hide a missing subscription to the note dirty state.
  expect(await file.locator('.file-tree-change-status').textContent()).toBe('M');
  await expect(file.locator('.file-tree-name')).toHaveCSS('font-weight', '700');
  await expect(page.locator('.document-tab .tab-dirty-indicator')).toBeVisible();
  await expect(page.locator('.save-indicator')).toHaveCount(0);
});

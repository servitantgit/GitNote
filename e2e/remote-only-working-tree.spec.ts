import { expect, test } from '@playwright/test';

test('moves, renames and deletes remote-only files in one atomic commit while rewriting Markdown links', async ({ page }) => {
  const markdown = '# Repository notes\n\n[Download data](assets/data.bin)\n\n[Other](assets/rename.bin)\n';
  const markdownBytes = Buffer.from(markdown, 'utf8');
  const binaryBytes = Buffer.from([0, 1, 2, 255]);
  const blobRequests: string[] = [];
  const gitWrites: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  let remoteHead = 'remote-head';
  let remoteTree = 'remote-tree';
  let remoteFiles = [
    { path: 'README.md', type: 'blob', sha: 'readme-blob', size: markdownBytes.length, mode: '100644' },
    { path: 'assets/data.bin', type: 'blob', sha: 'binary-blob', size: binaryBytes.length, mode: '100644' },
    { path: 'assets/rename.bin', type: 'blob', sha: 'rename-blob', size: 3, mode: '100644' },
    { path: 'assets/delete.bin', type: 'blob', sha: 'delete-blob', size: 4, mode: '100644' },
  ];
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
    const requestBody = route.request().postDataJSON() as Record<string, unknown> | null;
    if (['POST', 'PATCH'].includes(route.request().method())) gitWrites.push({ method: route.request().method(), path: url.pathname, body: requestBody ?? {} });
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
      await fulfillJson([{ name: 'main', commit: { sha: remoteHead } }]);
    } else if (url.pathname === '/repos/owner/notes/git/ref/heads/main') {
      await fulfillJson({ object: { sha: remoteHead } });
    } else if (url.pathname === `/repos/owner/notes/git/commits/${remoteHead}`) {
      await fulfillJson({ tree: { sha: remoteTree } });
    } else if (url.pathname === `/repos/owner/notes/git/trees/${remoteTree}`) {
      await fulfillJson({ tree: remoteFiles });
    } else if (url.pathname === '/repos/owner/notes/git/blobs/readme-blob') {
      blobRequests.push(url.pathname);
      if (holdMarkdownBlob) await new Promise<void>(resolve => { releaseMarkdownBlob = resolve; });
      await fulfillJson({ encoding: 'base64', content: markdownBytes.toString('base64'), size: markdownBytes.length });
    } else if (url.pathname === '/repos/owner/notes/git/blobs/binary-blob'
      || url.pathname === '/repos/owner/notes/git/blobs/rename-blob'
      || url.pathname === '/repos/owner/notes/git/blobs/delete-blob') {
      blobRequests.push(url.pathname);
      await fulfillJson({ message: 'An unchanged remote-only binary body must not be downloaded.' }, 500);
    } else if (url.pathname === '/repos/owner/notes/git/blobs' && route.request().method() === 'POST') {
      await fulfillJson({ sha: 'rewritten-readme-blob' });
    } else if (url.pathname === '/repos/owner/notes/git/trees' && route.request().method() === 'POST') {
      await fulfillJson({ sha: 'committed-tree' });
    } else if (url.pathname === '/repos/owner/notes/git/commits' && route.request().method() === 'POST') {
      await fulfillJson({ sha: 'committed-head', html_url: 'https://github.com/owner/notes/commit/committed-head' });
    } else if (url.pathname === '/repos/owner/notes/git/refs/heads/main' && route.request().method() === 'PATCH') {
      remoteHead = 'committed-head';
      remoteTree = 'committed-tree';
      remoteFiles = [
        { path: 'README.md', type: 'blob', sha: 'rewritten-readme-blob', size: markdownBytes.length, mode: '100644' },
        { path: 'data.bin', type: 'blob', sha: 'binary-blob', size: binaryBytes.length, mode: '100644' },
        { path: 'assets/renamed.bin', type: 'blob', sha: 'rename-blob', size: 3, mode: '100644' },
      ];
      await fulfillJson({ ref: 'refs/heads/main', object: { sha: remoteHead } });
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
  await menu.getByRole('menuitem', { name: 'Перемістити…' }).click();
  const moveDialog = page.getByRole('dialog', { name: 'Перемістити «data.bin»' });
  await expect(moveDialog).toContainText('Поточне розташування: assets');
  await moveDialog.getByRole('button', { name: 'Корінь робочого простору', exact: true }).click();
  await expect(moveDialog).toContainText('Буде: data.bin');
  await moveDialog.getByRole('button', { name: 'Перемістити', exact: true }).click();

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

  const renameFile = page.getByRole('button', { name: 'rename.bin', exact: true });
  await expect(renameFile).toBeVisible();
  await page.getByRole('button', { name: 'Дії: rename.bin' }).click();
  const renameMenu = page.getByRole('menu', { name: 'Дії для rename.bin' });
  await renameMenu.getByRole('menuitem', { name: 'Перейменувати' }).click();
  const renameDialog = page.getByRole('dialog', { name: 'Перейменувати файл' });
  await expect(renameDialog.getByLabel('Нова назва')).toHaveValue('rename');
  await expect(renameDialog.getByLabel('Розширення .bin не змінюється')).toBeVisible();
  await renameDialog.getByLabel('Нова назва').fill('renamed');
  await expect(renameDialog).toContainText('Буде: renamed.bin');
  await renameDialog.getByRole('button', { name: 'Зберегти' }).click();
  await expect(page.getByRole('button', { name: 'renamed.bin', exact: true })).toBeVisible();

  const deleteFile = page.getByRole('button', { name: 'delete.bin', exact: true });
  await expect(deleteFile).toBeVisible();
  await page.getByRole('button', { name: 'Дії: delete.bin' }).click();
  const deleteMenu = page.getByRole('menu', { name: 'Дії для delete.bin' });
  await deleteMenu.getByRole('menuitem', { name: 'Видалити' }).click();
  const deleteDialog = page.getByRole('dialog', { name: 'Видалити файл?' });
  await deleteDialog.getByRole('button', { name: 'Видалити' }).click();
  await expect(page.getByRole('button', { name: 'delete.bin', exact: true })).toHaveCount(0);

  const readme = page.getByRole('button', { name: 'README.md', exact: true });
  await readme.click();
  const versionDialog = page.getByRole('dialog', { name: 'Є локальна та віддалена версії' });
  await expect(versionDialog).toBeVisible();
  await versionDialog.getByRole('button', { name: 'Відкрити локальну' }).click();
  await expect(page.locator('.cm-content')).toContainText('[Download data](data.bin)');
  await expect(page.locator('.cm-content')).toContainText('[Other](assets/renamed.bin)');
  // Warmup/link-scan/open share one blob fetch by SHA.
  expect(blobRequests).toEqual(['/repos/owner/notes/git/blobs/readme-blob']);

  await expect(page.getByTestId('unpublished-badge')).toContainText('ще не збережен');
  await page.getByTestId('unpublished-badge').click();
  const workingTree = page.getByTestId('working-tree-panel');
  await expect(workingTree).toContainText('Перейменовано');
  await expect(workingTree).toContainText('Видалено');
  await expect(workingTree).toContainText('Змінено');
  await expect(workingTree).toContainText('data.bin');
  await expect(workingTree).toContainText('README.md');
  // Undo notices for the rename/delete hang in the header until the commit.
  await expect(page.locator('.undo-notice')).not.toHaveCount(0);
  await page.getByRole('button', { name: 'Зберегти всі зміни на GitHub', exact: true }).click();
  await page.getByLabel('Повідомлення коміту').fill('Move remote-only binary and update links');
  await page.getByRole('button', { name: 'Створити коміт', exact: true }).click();
  await expect(workingTree).toContainText('Коміт створено: committ');
  await expect(workingTree).toContainText('Усе збережено на GitHub');
  // A successful commit retires the undo notices immediately: GitHub
  // history/revert is the undo from here, not a 60-second header popup.
  await expect(page.locator('.undo-notice')).toHaveCount(0);

  const treeWrite = gitWrites.find(write => write.method === 'POST' && write.path.endsWith('/git/trees'));
  expect(treeWrite).toBeDefined();
  const entries = treeWrite!.body.tree as Array<{ path: string; sha: string | null }>;
  expect(entries).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: 'data.bin', sha: 'binary-blob' }),
    expect.objectContaining({ path: 'assets/data.bin', sha: null }),
    expect.objectContaining({ path: 'assets/renamed.bin', sha: 'rename-blob' }),
    expect.objectContaining({ path: 'assets/rename.bin', sha: null }),
    expect.objectContaining({ path: 'assets/delete.bin', sha: null }),
    expect.objectContaining({ path: 'README.md', sha: 'rewritten-readme-blob' }),
  ]));
  expect(gitWrites.filter(write => write.method === 'POST' && write.path.endsWith('/git/commits'))).toHaveLength(1);
  // Warmup/link-scan/open share one blob fetch by SHA.
  expect(blobRequests).toEqual(['/repos/owner/notes/git/blobs/readme-blob']);

  // Simulate a later remote commit with the same moved path, then refresh the manifest.
  remoteHead = 'external-head';
  remoteTree = 'external-tree';
  remoteFiles = [
    { path: 'README.md', type: 'blob', sha: 'rewritten-readme-blob', size: markdownBytes.length, mode: '100644' },
    { path: 'data.bin', type: 'blob', sha: 'binary-blob', size: binaryBytes.length, mode: '100644' },
    { path: 'assets/renamed.bin', type: 'blob', sha: 'rename-blob', size: 3, mode: '100644' },
  ];
  await page.getByRole('button', { name: 'Перевірити GitHub' }).click();
  await expect(workingTree).toContainText('Гілка має новий коміт');
  await page.getByRole('button', { name: 'Оновити без конфліктів' }).click();
  await expect(workingTree).toContainText('Усе збережено на GitHub');
  // A successful commit retires the undo notices immediately: GitHub
  // history/revert is the undo from here, not a 60-second header popup.
  await expect(page.locator('.undo-notice')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Файли' }).click();
  await expect(page.getByRole('button', { name: 'data.bin', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Дії: data.bin' })).toBeVisible();
  await page.getByRole('button', { name: 'assets', exact: true }).click();
  await expect(page.getByRole('button', { name: 'renamed.bin', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'delete.bin', exact: true })).toHaveCount(0);
  expect(blobRequests).not.toContain('/repos/owner/notes/git/blobs/binary-blob');
  expect(blobRequests).not.toContain('/repos/owner/notes/git/blobs/rename-blob');
  expect(blobRequests).not.toContain('/repos/owner/notes/git/blobs/delete-blob');
  expect(blobRequests.every(path => path === '/repos/owner/notes/git/blobs/readme-blob')).toBe(true);
});

test('moves a 10,000-file remote-only folder using metadata without fetching file bodies', async ({ page }) => {
  test.setTimeout(120_000);
  const remoteFiles = Array.from({ length: 10_000 }, (_, index) => ({
    path: `Large/file-${String(index).padStart(5, '0')}.bin`,
    type: 'blob',
    sha: `large-blob-${index}`,
    size: 1,
    mode: '100644',
  }));
  remoteFiles.push({
    path: 'Archive/anchor.bin',
    type: 'blob',
    sha: 'anchor-blob',
    size: 1,
    mode: '100644',
  });
  const blobRequests: string[] = [];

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
      await fulfillJson([{ name: 'main', commit: { sha: 'large-head' } }]);
    } else if (url.pathname === '/repos/owner/notes/git/ref/heads/main') {
      await fulfillJson({ object: { sha: 'large-head' } });
    } else if (url.pathname === '/repos/owner/notes/git/commits/large-head') {
      await fulfillJson({ tree: { sha: 'large-tree' } });
    } else if (url.pathname === '/repos/owner/notes/git/trees/large-tree') {
      await fulfillJson({ tree: remoteFiles });
    } else if (url.pathname.includes('/git/blobs/')) {
      blobRequests.push(url.pathname);
      await fulfillJson({ message: 'A metadata-only folder move must not fetch file bodies.' }, 500);
    } else {
      await fulfillJson({ message: `Unexpected endpoint: ${route.request().method()} ${url.pathname}` }, 404);
    }
  });

  await page.goto('/app');
  const repositoryDialog = page.getByRole('dialog', { name: 'Репозиторії GitHub' });
  await expect(repositoryDialog).toBeVisible();
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await expect(repositoryDialog).toHaveCount(0);

  await expect(page.getByRole('button', { name: 'Large', exact: true })).toBeVisible({ timeout: 60_000 });
  // Exercise drag/drop for a remote-only folder with 10,000 descendants.
  await page.getByRole('button', { name: 'Large', exact: true }).dragTo(
    page.getByRole('button', { name: 'Archive', exact: true }),
  );

  const movedFolder = page.locator('.file-tree-row.folder-row[title="Archive/Large"]');
  await expect(page.locator('.file-tree-row.folder-row[title="Large"]')).toHaveCount(0, { timeout: 60_000 });
  const archive = page.getByRole('button', { name: 'Archive', exact: true });
  await expect(archive).toBeVisible({ timeout: 60_000 });
  await archive.click();
  await expect(movedFolder).toBeVisible({ timeout: 60_000 });
  expect(blobRequests).toEqual([]);
});

test('aborts a remote-only move when the inbound Markdown link scan fails', async ({ page }) => {
  const markdown = '# Notes\n\n[Download](assets/data.bin)\n';
  const markdownBytes = Buffer.from(markdown, 'utf8');
  const blobRequests: string[] = [];
  const gitWrites: string[] = [];
  let releaseReadmeBlob: (() => void) | null = null;
  const remoteFiles = [
    { path: 'README.md', type: 'blob', sha: 'readme-blob', size: markdownBytes.length, mode: '100644' },
    { path: 'assets/data.bin', type: 'blob', sha: 'binary-blob', size: 4, mode: '100644' },
  ];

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
    if (['POST', 'PATCH'].includes(route.request().method())) gitWrites.push(`${route.request().method()} ${url.pathname}`);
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
      await fulfillJson({ tree: remoteFiles });
    } else if (url.pathname === '/repos/owner/notes/git/blobs/readme-blob') {
      blobRequests.push(url.pathname);
      await new Promise<void>(resolve => { releaseReadmeBlob = resolve; });
      await fulfillJson({ message: 'GitHub blob unavailable' }, 500);
    } else if (url.pathname === '/repos/owner/notes/git/blobs/binary-blob') {
      blobRequests.push(url.pathname);
      await fulfillJson({ message: 'The binary body must not be downloaded.' }, 500);
    } else {
      await fulfillJson({ message: `Unexpected endpoint: ${route.request().method()} ${url.pathname}` }, 404);
    }
  });

  await page.goto('/app');
  const repositoryDialog = page.getByRole('dialog', { name: 'Репозиторії GitHub' });
  await expect(repositoryDialog).toBeVisible();
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await expect(repositoryDialog).toHaveCount(0);

  const assets = page.getByRole('button', { name: 'assets', exact: true });
  await expect(assets).toBeVisible();
  await assets.click();
  await expect(page.getByRole('button', { name: 'data.bin', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Дії: data.bin' }).click();
  const menu = page.getByRole('menu', { name: 'Дії для data.bin' });
  await menu.getByRole('menuitem', { name: 'Перемістити…' }).click();
  const moveDialog = page.getByRole('dialog', { name: 'Перемістити «data.bin»' });
  await expect(moveDialog).toContainText('Поточне розташування: assets');
  await moveDialog.getByRole('button', { name: 'Корінь робочого простору', exact: true }).click();
  await expect(moveDialog).toContainText('Буде: data.bin');
  await moveDialog.getByRole('button', { name: 'Перемістити', exact: true }).click();

  const confirmation = page.getByRole('dialog', { name: 'Оновити посилання в Markdown-файлах?' });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole('button', { name: 'Перемістити й оновити посилання' }).click();
  const progress = page.getByRole('dialog', { name: 'Перевірка посилань' });
  await expect(progress).toBeVisible();
  await expect.poll(() => blobRequests).toEqual(['/repos/owner/notes/git/blobs/readme-blob']);
  releaseReadmeBlob?.();
  await expect(progress).toHaveCount(0);

  await expect(page.getByRole('alert')).toBeVisible();
  const dataFile = page.getByRole('button', { name: 'data.bin', exact: true });
  await expect(dataFile).toBeVisible();
  await expect(dataFile).toHaveAttribute('title', 'assets/data.bin');
  await expect(page.getByRole('button', { name: 'Дії: data.bin' })).toBeVisible();
  expect(blobRequests).toEqual(['/repos/owner/notes/git/blobs/readme-blob']);
  expect(gitWrites).toEqual([]);

  await expect(page.getByTestId('unpublished-badge')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Git' }).click();
  await expect(page.getByTestId('working-tree-panel')).toContainText('Усе збережено на GitHub');
});

test('discards an unpublished remote-only deletion and restores the file', async ({ page }) => {
  const markdownBytes = Buffer.from('# Repository notes\n', 'utf8');
  const blobRequests: string[] = [];
  const remoteFiles = [
    { path: 'README.md', type: 'blob', sha: 'readme-blob', size: markdownBytes.length, mode: '100644' },
    { path: 'assets/delete.bin', type: 'blob', sha: 'delete-blob', size: 4, mode: '100644' },
  ];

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
      await fulfillJson({ tree: remoteFiles });
    } else if (url.pathname.startsWith('/repos/owner/notes/git/blobs/')) {
      blobRequests.push(url.pathname);
      await fulfillJson({ encoding: 'base64', content: markdownBytes.toString('base64'), size: markdownBytes.length });
    } else {
      await fulfillJson({ message: `Unexpected endpoint: ${route.request().method()} ${url.pathname}` }, 404);
    }
  });

  await page.goto('/app');
  const repositoryDialog = page.getByRole('dialog', { name: 'Репозиторії GitHub' });
  await expect(repositoryDialog).toBeVisible();
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await expect(repositoryDialog).toHaveCount(0);

  await page.getByRole('button', { name: 'assets', exact: true }).click();
  await expect(page.getByRole('button', { name: 'delete.bin', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Дії: delete.bin' }).click();
  await page.getByRole('menu', { name: 'Дії для delete.bin' })
    .getByRole('menuitem', { name: 'Видалити' }).click();
  await page.getByRole('dialog', { name: 'Видалити файл?' })
    .getByRole('button', { name: 'Видалити' }).click();
  await expect(page.getByRole('button', { name: 'delete.bin', exact: true })).toHaveCount(0);

  await expect(page.getByTestId('unpublished-badge')).toContainText('ще не збережен');
  await page.getByTestId('unpublished-badge').click();
  const workingTree = page.getByTestId('working-tree-panel');
  await expect(workingTree).toContainText('Видалено');
  await workingTree.getByRole('button', { name: 'Скасувати зміну assets/delete.bin' }).click();
  const confirmation = page.getByRole('dialog', { name: 'Скасувати видалення файлу?' });
  await expect(confirmation).toContainText('повернеться таким, яким він є на GitHub');
  await confirmation.getByRole('button', { name: 'Відновити файл' }).click();

  await expect(workingTree).toContainText('Усе збережено на GitHub');
  // A successful commit retires the undo notices immediately: GitHub
  // history/revert is the undo from here, not a 60-second header popup.
  await expect(page.locator('.undo-notice')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Файли' }).click();
  await page.getByRole('button', { name: 'assets', exact: true }).click();
  await expect(page.getByRole('button', { name: 'delete.bin', exact: true })).toBeVisible();
  expect(blobRequests).not.toContain('/repos/owner/notes/git/blobs/delete-blob');
});

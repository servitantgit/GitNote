import { expect, test } from '@playwright/test';

test('loads a GitHub repository tree and lazily materializes opened files without replacing local files', async ({ page }) => {
  const markdown = '# Remote README\n\nLoaded from GitHub.\n\n[Open linked note](/AI%20corrected/SWAM/SKID%20Weryfikacja%20temperatur.md)\n\n[[AI corrected/SWAM/SKID Weryfikacja temperatur.md|Legacy wiki link]]\n\n[Missing linked note](/AI%20corrected/SWAM/NotFound.md)';
  const markdownBytes = Buffer.from(markdown, 'utf8');
  const linkedMarkdown = '# SKID Weryfikacja temperatur\n\nOpened from an internal Markdown link.';
  const linkedMarkdownBytes = Buffer.from(linkedMarkdown, 'utf8');
  const binaryBytes = Buffer.from([0, 1, 2, 255]);
  let remoteHead = 'remote-head';
  let remoteTree = 'remote-tree';
  let remoteFiles = [
    { path: 'README.md', type: 'blob', sha: 'readme-blob', size: markdownBytes.length, mode: '100644' },
    { path: 'assets/data.bin', type: 'blob', sha: 'binary-blob', size: binaryBytes.length, mode: '100644' },
    { path: 'large.bin', type: 'blob', sha: 'large-blob', size: 60 * 1024 * 1024, mode: '100644' },
  ];
  await page.addInitScript(() => {
    sessionStorage.setItem('gitnotes.github.access-token', 'test-token');
    sessionStorage.setItem('gitnotes.github.repository-picker-pending', 'true');
  });
  const gitWrites: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  const blobRequests: string[] = [];
  let holdBinaryBlob = false;
  let releaseBinaryBlob: (() => void) | null = null;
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
    if (url.pathname.includes('/git/blobs/')) blobRequests.push(url.pathname);
    const requestBody = route.request().postDataJSON() as Record<string, unknown> | null;
    if (['POST', 'PATCH'].includes(route.request().method())) gitWrites.push({ method: route.request().method(), path: url.pathname, body: requestBody ?? {} });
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
      await fulfillJson({ object: { sha: remoteHead } });
    } else if (url.pathname === `/repos/owner/notes/git/commits/${remoteHead}`) {
      await fulfillJson({ tree: { sha: remoteTree } });
    } else if (url.pathname === `/repos/owner/notes/git/trees/${remoteTree}`) {
      await fulfillJson({ tree: remoteFiles });
    } else if (url.pathname === '/repos/owner/notes/git/blobs/readme-blob') {
      await fulfillJson({ encoding: 'base64', content: markdownBytes.toString('base64'), size: markdownBytes.length });
    } else if (url.pathname === '/repos/owner/notes/git/blobs/linked-note-blob') {
      await fulfillJson({ encoding: 'base64', content: linkedMarkdownBytes.toString('base64'), size: linkedMarkdownBytes.length });
    } else if (url.pathname === '/repos/owner/notes/git/blobs/binary-blob') {
      if (holdBinaryBlob) await new Promise<void>(resolve => { releaseBinaryBlob = resolve; });
      await fulfillJson({ encoding: 'base64', content: binaryBytes.toString('base64'), size: binaryBytes.length });
    } else if (url.pathname === '/repos/owner/notes/git/trees' && route.request().method() === 'POST') {
      await fulfillJson({ sha: 'commit-tree' });
    } else if (url.pathname === '/repos/owner/notes/git/commits' && route.request().method() === 'POST') {
      await fulfillJson({ sha: 'commit-sha', html_url: 'https://github.com/owner/notes/commit/commit-sha' });
    } else if (url.pathname === '/repos/owner/notes/git/refs/heads/main' && route.request().method() === 'PATCH') {
      await fulfillJson({ ref: 'refs/heads/main', object: { sha: 'commit-sha' } });
    } else {
      await fulfillJson({ message: `Unexpected endpoint: ${url.pathname}` }, 404);
    }
  });

  await page.goto('/app');
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Доступні репозиторії' })).toContainText('notes');
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();

  const repositoryPicker = page.getByRole('button', { name: 'Активний репозиторій' });
  await expect(repositoryPicker).toContainText('notes');
  // The active repository label updates before the async connection workflow finishes.
  // Wait for the dialog to close, which happens only after the workspace snapshot is persisted.
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toHaveCount(0);
  await page.evaluate(() => sessionStorage.setItem('gitnotes.github.repository-picker-pending', 'true'));
  await page.reload();
  await expect(repositoryPicker).toContainText('notes');
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Репозиторії GitHub', exact: true })).toHaveCount(0);
  const readme = page.getByRole('button', { name: 'README.md', exact: true });
  await expect(readme).toBeVisible();
  await expect(page.getByRole('button', { name: 'Дії: README.md' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Дії: assets' })).toBeVisible();
  await page.getByRole('button', { name: 'Дії: README.md' }).click();
  await expect(page.getByRole('menu', { name: 'Дії для README.md' })).toContainText('Перейменувати');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Дії: assets' }).click();
  const assetsMenu = page.getByRole('menu', { name: 'Дії для assets' });
  await expect(assetsMenu.getByRole('menuitem', { name: 'Перемістити…' })).toBeVisible();
  await expect(assetsMenu.locator('select')).toHaveCount(0);
  await expect(assetsMenu.getByRole('menuitem', { name: 'Закрити' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // Search warmup may fetch the README body, but must not materialize notes/binaries.
  await expect.poll(() => blobRequests).toEqual(['/repos/owner/notes/git/blobs/readme-blob']);
  const initialRemoteState = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gitnote-local');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const result = await new Promise<{ manifests: Array<{ repositoryId: string; branch: string; files: Array<{ path: string }> }>; nodes: Array<{ repositoryId: string; path: string; kind: string; documentId?: string }>; notes: Array<{ repositoryId: string }>; binaries: Array<{ repositoryId: string }> }>((resolve, reject) => {
      const transaction = db.transaction(['remoteManifests', 'fileNodes', 'notes', 'binaryDocuments'], 'readonly');
      const manifests = transaction.objectStore('remoteManifests').getAll();
      const nodes = transaction.objectStore('fileNodes').getAll();
      const notes = transaction.objectStore('notes').getAll();
      const binaries = transaction.objectStore('binaryDocuments').getAll();
      transaction.oncomplete = () => resolve({ manifests: manifests.result, nodes: nodes.result, notes: notes.result, binaries: binaries.result });
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
    return result;
  });
  const repositoryId = 'github:owner/notes#main';
  expect(initialRemoteState.manifests).toEqual(expect.arrayContaining([
    expect.objectContaining({ repositoryId, branch: 'main', files: expect.arrayContaining([
      expect.objectContaining({ path: 'README.md', sha: 'readme-blob' }),
      expect.objectContaining({ path: 'assets/data.bin', sha: 'binary-blob' }),
      expect.objectContaining({ path: 'large.bin', sha: 'large-blob', size: 60 * 1024 * 1024 }),
    ]) }),
  ]));
  expect(initialRemoteState.nodes.filter(node => node.repositoryId === repositoryId && node.kind === 'file')
    .every(node => !node.documentId)).toBe(true);
  expect(initialRemoteState.notes.some(note => note.repositoryId === repositoryId)).toBe(false);
  expect(initialRemoteState.binaries.some(file => file.repositoryId === repositoryId)).toBe(false);

  const largeFile = page.getByRole('button', { name: 'large.bin', exact: true });
  await largeFile.click();
  const largeFileWarning = page.getByRole('dialog', { name: 'Великий файл' });
  await expect(largeFileWarning).toContainText('60.0 MiB');
  expect(blobRequests).toEqual(['/repos/owner/notes/git/blobs/readme-blob']);
  await largeFileWarning.getByRole('button', { name: 'Скасувати' }).click();
  await expect(largeFileWarning).toHaveCount(0);

  holdBinaryBlob = true;
  await page.getByRole('button', { name: 'assets', exact: true }).click();
  const dataBin = page.getByRole('button', { name: 'data.bin', exact: true });
  await dataBin.click();
  await expect(dataBin).toHaveAttribute('aria-busy', 'true');
  await expect(dataBin).toBeDisabled();
  // README body is already cached by warmup: opening it must not refetch.
  await readme.click();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('README');
  await expect.poll(() => blobRequests).toEqual([
    '/repos/owner/notes/git/blobs/readme-blob',
    '/repos/owner/notes/git/blobs/binary-blob',
  ]);
  releaseBinaryBlob?.();
  holdBinaryBlob = false;
  await expect(dataBin).toBeEnabled();
  await dataBin.click();
  await expect(page.getByRole('tab', { name: 'data.bin', exact: true })).toHaveAttribute('aria-selected', 'true');
  await readme.click();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('README');
  expect(blobRequests).toHaveLength(2);
  await page.getByRole('tab', { name: 'Preview', exact: true }).click();
  // Simulate a file added to GitHub after this branch was first imported locally.
  remoteFiles = [
    ...remoteFiles,
    { path: 'AI corrected/SWAM/SKID Weryfikacja temperatur.md', type: 'blob', sha: 'linked-note-blob', size: linkedMarkdownBytes.length, mode: '100644' },
  ];
  await page.getByRole('link', { name: 'Open linked note', exact: true }).click();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('SKID Weryfikacja temperatur');
  await expect(page).toHaveURL(/\/app$/);
  await page.getByRole('button', { name: 'README.md', exact: true }).click();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('README');
  await page.getByRole('tab', { name: 'Preview', exact: true }).click();
  await page.getByRole('link', { name: 'Legacy wiki link', exact: true }).click();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('SKID Weryfikacja temperatur');
  expect(blobRequests).toHaveLength(3);
  await page.getByRole('button', { name: 'README.md', exact: true }).click();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('README');
  await page.getByRole('tab', { name: 'Preview', exact: true }).click();
  await page.getByRole('link', { name: 'Missing linked note', exact: true }).click();
  const linkDiagnostic = page.getByRole('alert');
  await expect(linkDiagnostic).toContainText('repository: owner/notes');
  await expect(linkDiagnostic).toContainText('branch: main');
  await expect(linkDiagnostic).toContainText('sourceNote: README.md');
  await expect(linkDiagnostic).toContainText('resolvedPath: AI corrected/SWAM/NotFound.md');
  await expect(linkDiagnostic).toContainText('remoteFile: not found');
  await expect(linkDiagnostic.getByRole('button', { name: 'Копіювати діагностику' })).toBeVisible();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('README');
  await page.getByRole('tab', { name: 'Source', exact: true }).click();
  await expect(page.locator('.cm-content')).toBeVisible();

  const stored = await page.evaluate(async () => {
    const request = indexedDB.open('gitnote-local');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const result = await new Promise<{ notes: Array<{ repositoryId: string; path: string; baseSha?: string; baseMode?: string; syncState: string; content: string }>; binaries: Array<{ repositoryId: string; path: string; baseSha?: string; baseMode?: string; syncState: string; size: number; bytes: number[] }>; remoteFiles: Array<{ repositoryId: string; path: string; sha: string; mode: string; kind: string; documentId: string }> }>((resolve, reject) => {
      const transaction = db.transaction(['notes', 'binaryDocuments', 'remoteFiles'], 'readonly');
      const notes = transaction.objectStore('notes').getAll();
      const binaries = transaction.objectStore('binaryDocuments').getAll();
      const remoteFiles = transaction.objectStore('remoteFiles').getAll();
      transaction.oncomplete = async () => {
        const binaryRecords = await Promise.all(binaries.result.map(async (file: { repositoryId: string; path: string; baseSha?: string; baseMode?: string; syncState: string; size: number; content: Blob }) => ({
          repositoryId: file.repositoryId, path: file.path, baseSha: file.baseSha, baseMode: file.baseMode, syncState: file.syncState,
          size: file.size, bytes: [...new Uint8Array(await file.content.arrayBuffer())],
        })));
        resolve({ notes: notes.result, binaries: binaryRecords, remoteFiles: remoteFiles.result });
      };
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
    return result;
  });
  expect(stored.notes.some(note => note.repositoryId === 'github:owner/notes#main' && note.path === 'README.md'
    && note.baseSha === 'readme-blob' && note.baseMode === '100644' && note.syncState === 'clean' && note.content === markdown)).toBe(true);
  expect(stored.binaries.some(file => file.repositoryId === 'github:owner/notes#main' && file.path === 'assets/data.bin'
    && file.baseSha === 'binary-blob' && file.baseMode === '100644' && file.syncState === 'clean' && file.size === 4)).toBe(true);
  expect(stored.binaries.find(file => file.repositoryId === 'github:owner/notes#main' && file.path === 'assets/data.bin')?.bytes).toEqual([0, 1, 2, 255]);
  expect(stored.remoteFiles).toEqual(expect.arrayContaining([
    expect.objectContaining({ repositoryId: 'github:owner/notes#main', path: 'README.md', sha: 'readme-blob', mode: '100644', kind: 'note' }),
    expect.objectContaining({ repositoryId: 'github:owner/notes#main', path: 'AI corrected/SWAM/SKID Weryfikacja temperatur.md', sha: 'linked-note-blob', mode: '100644', kind: 'note' }),
    expect.objectContaining({ repositoryId: 'github:owner/notes#main', path: 'assets/data.bin', sha: 'binary-blob', mode: '100644', kind: 'binary' }),
  ]));
  const localNote = stored.notes.find(note => note.repositoryId === 'local-workspace' && note.title === 'Демонстраційна вкладка');
  expect(localNote).toBeDefined();
  await page.locator('.cm-content').fill('# Local edit retained');
  await expect.poll(async () => page.evaluate(async () => {
    const request = indexedDB.open('gitnote-local');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const result = await new Promise<{ content: string; syncState: string }>((resolve, reject) => {
      const transaction = db.transaction('notes', 'readonly');
      const get = transaction.objectStore('notes').getAll();
      transaction.oncomplete = () => {
        const note = get.result.find((item: { repositoryId: string; path: string }) => item.repositoryId === 'github:owner/notes#main' && item.path === 'README.md');
        resolve({ content: note.content, syncState: note.syncState });
      };
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
    return result;
  })).toEqual({ content: '# Local edit retained', syncState: 'dirty' });
  await page.getByRole('tab', { name: 'Git' }).click();
  await expect(page.getByTestId('working-tree-panel')).toContainText('Змінено');
  await expect(page.getByTestId('working-tree-panel')).toContainText('README.md');
  await page.getByRole('button', { name: 'Попередній перегляд коміту' }).click();
  const firstPreview = page.getByRole('dialog', { name: 'Попередній перегляд коміту' });
  await expect(firstPreview).toContainText('Оновити');
  await expect(firstPreview).toContainText('README.md');
  await expect(firstPreview).toContainText('GitHub і віддалений репозиторій не змінюються');
  await firstPreview.getByRole('button', { name: 'Закрити', exact: true }).click();

  remoteHead = 'remote-head-2';
  remoteTree = 'remote-tree-2';
  remoteFiles = [
    { path: 'README.md', type: 'blob', sha: 'readme-blob-remote', size: markdownBytes.length + 8, mode: '100644' },
    { path: 'assets/data.bin', type: 'blob', sha: 'binary-blob', size: binaryBytes.length, mode: '100644' },
    { path: 'remote-only.md', type: 'blob', sha: 'remote-only-blob', size: 12, mode: '100644' },
    { path: 'AI corrected/SWAM/SKID Weryfikacja temperatur.md', type: 'blob', sha: 'linked-note-blob', size: linkedMarkdownBytes.length, mode: '100644' },
    { path: 'large.bin', type: 'blob', sha: 'large-blob', size: 60 * 1024 * 1024, mode: '100644' },
  ];
  const writesBeforeRemoteCheck = gitWrites.length;
  await page.getByRole('button', { name: 'Перевірити GitHub' }).click();
  const remoteChanges = page.getByTestId('remote-changes');
  await expect(remoteChanges).toContainText('Змінено на GitHub');
  await expect(remoteChanges).toContainText('README.md');
  await expect(remoteChanges).toContainText('Конфлікт із локальними змінами');
  await expect(remoteChanges).toContainText('Додано на GitHub');
  await expect(remoteChanges).toContainText('remote-only.md');
  expect(gitWrites).toHaveLength(writesBeforeRemoteCheck);
  remoteHead = 'remote-head';
  remoteTree = 'remote-tree';
  remoteFiles = [
    { path: 'README.md', type: 'blob', sha: 'readme-blob', size: markdownBytes.length, mode: '100644' },
    { path: 'assets/data.bin', type: 'blob', sha: 'binary-blob', size: binaryBytes.length, mode: '100644' },
    { path: 'AI corrected/SWAM/SKID Weryfikacja temperatur.md', type: 'blob', sha: 'linked-note-blob', size: linkedMarkdownBytes.length, mode: '100644' },
    { path: 'large.bin', type: 'blob', sha: 'large-blob', size: 60 * 1024 * 1024, mode: '100644' },
  ];

  await page.getByRole('tab', { name: 'Файли' }).click();
  await repositoryPicker.click();
  await page.getByRole('button', { name: 'Відкрити локальний робочий простір' }).click();
  await expect(repositoryPicker).toContainText('Локальний робочий простір');
  await expect(page.getByRole('button', { name: localNote!.path.split('/').at(-1)!, exact: true })).toBeVisible();
  await repositoryPicker.click();
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'README.md', exact: true })).toBeVisible();
  const readmeActions = page.getByRole('button', { name: 'Дії: README.md' });
  await expect(readmeActions).toBeEnabled();
  await readmeActions.click();
  await page.getByRole('menuitem', { name: 'Перейменувати' }).click();
  const readmeRenameDialog = page.getByRole('dialog', { name: 'Перейменувати файл' });
  await expect(readmeRenameDialog.getByLabel('Нова назва')).toHaveValue('README');
  await expect(readmeRenameDialog.getByLabel('Розширення .md не змінюється')).toBeVisible();
  await readmeRenameDialog.getByLabel('Нова назва').fill('README-renamed');
  await expect(readmeRenameDialog).toContainText('Буде: README-renamed.md');
  await readmeRenameDialog.getByRole('button', { name: 'Зберегти' }).click();
  await expect(page.getByRole('button', { name: 'README-renamed.md', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Git' }).click();
  await expect(page.getByTestId('working-tree-panel')).toContainText('Переміщено та змінено');
  await expect(page.getByTestId('working-tree-panel')).toContainText('README-renamed.md');
  await page.getByRole('button', { name: 'Попередній перегляд коміту' }).click();
  const renamePreview = page.getByRole('dialog', { name: 'Попередній перегляд коміту' });
  await expect(renamePreview).toContainText('Перемістити');
  await expect(renamePreview).toContainText('README.md');
  await expect(renamePreview).toContainText('README-renamed.md');
  await expect(renamePreview).toContainText('Новий вміст буде записано за новим шляхом');
  await renamePreview.getByRole('button', { name: 'Закрити', exact: true }).click();

  const renamedState = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gitnote-local');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const result = await new Promise<{ notePaths: string[]; baselinePaths: string[] }>((resolve, reject) => {
      const transaction = db.transaction(['notes', 'remoteFiles'], 'readonly');
      const notes = transaction.objectStore('notes').getAll();
      const baseline = transaction.objectStore('remoteFiles').getAll();
      transaction.oncomplete = () => resolve({
        notePaths: notes.result.filter((item: { repositoryId: string }) => item.repositoryId === 'github:owner/notes#main').map((item: { path: string }) => item.path),
        baselinePaths: baseline.result.filter((item: { repositoryId: string }) => item.repositoryId === 'github:owner/notes#main').map((item: { path: string }) => item.path),
      });
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
    return result;
  });
  expect(renamedState.notePaths).toContain('README-renamed.md');
  expect(renamedState.baselinePaths).toContain('README.md');

  await page.getByRole('tab', { name: 'Файли' }).click();
  await page.getByRole('button', { name: 'Дії: README-renamed.md' }).click();
  await page.getByRole('menuitem', { name: 'Видалити' }).click();
  await page.getByRole('button', { name: 'Видалити', exact: true }).click();
  await expect(page.getByRole('button', { name: 'README-renamed.md', exact: true })).toHaveCount(0);
  const deletedState = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gitnote-local');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const result = await new Promise<{ remoteNotePaths: string[]; baselinePaths: string[] }>((resolve, reject) => {
      const transaction = db.transaction(['notes', 'remoteFiles'], 'readonly');
      const notes = transaction.objectStore('notes').getAll();
      const baseline = transaction.objectStore('remoteFiles').getAll();
      transaction.oncomplete = () => resolve({
        remoteNotePaths: notes.result
          .filter((item: { repositoryId: string }) => item.repositoryId === 'github:owner/notes#main')
          .map((item: { path: string }) => item.path),
        baselinePaths: baseline.result.filter((item: { repositoryId: string }) => item.repositoryId === 'github:owner/notes#main').map((item: { path: string }) => item.path),
      });
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
    return result;
  });
  expect(deletedState.remoteNotePaths).toEqual(['AI corrected/SWAM/SKID Weryfikacja temperatur.md']);
  expect(deletedState.baselinePaths).toContain('README.md');
  await page.getByRole('tab', { name: 'Git' }).click();
  await expect(page.getByTestId('working-tree-panel')).toContainText('Видалено');
  await expect(page.getByTestId('working-tree-panel')).toContainText('README.md');
  await page.getByRole('button', { name: 'Попередній перегляд коміту' }).click();
  const deletePreview = page.getByRole('dialog', { name: 'Попередній перегляд коміту' });
  await expect(deletePreview).toContainText('Видалити');
  await expect(deletePreview).toContainText('README.md');
  await deletePreview.getByRole('button', { name: 'Закрити', exact: true }).click();

  await page.getByRole('button', { name: 'Зберегти всі зміни на GitHub', exact: true }).click();
  await page.getByLabel('Повідомлення коміту').fill('Remove deleted README');
  await page.getByRole('button', { name: 'Створити коміт', exact: true }).click();
  await expect(page.getByTestId('working-tree-panel')).toContainText('Коміт створено: commit-');
  await expect(page.getByTestId('working-tree-panel')).toContainText('Усе збережено на GitHub');
  expect(gitWrites.some(write => write.method === 'POST' && write.path.endsWith('/git/trees')
    && Array.isArray(write.body.tree)
    && (write.body.tree as Array<{ path: string; sha: string | null }>).some(entry => entry.path === 'README.md' && entry.sha === null))).toBe(true);
  expect(gitWrites.some(write => write.method === 'POST' && write.path.endsWith('/git/trees')
    && Array.isArray(write.body.tree)
    && (write.body.tree as Array<{ path: string; sha: string | null }>).some(entry => entry.path === 'large.bin' && entry.sha === null))).toBe(false);
  expect(gitWrites.filter(write => write.method === 'POST' && write.path.endsWith('/git/commits'))).toHaveLength(1);
  expect(gitWrites.some(write => write.method === 'PATCH' && write.path.endsWith('/git/refs/heads/main')
    && write.body.sha === 'commit-sha' && write.body.force === false)).toBe(true);
  const committedBaseline = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gitnote-local');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const paths = await new Promise<string[]>((resolve, reject) => {
      const transaction = db.transaction('remoteFiles', 'readonly');
      const request = transaction.objectStore('remoteFiles').getAll();
      transaction.oncomplete = () => resolve(request.result.filter((item: { repositoryId: string }) => item.repositoryId === 'github:owner/notes#main').map((item: { path: string }) => item.path));
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
    return paths;
  });
  expect(committedBaseline).not.toContain('README.md');
});

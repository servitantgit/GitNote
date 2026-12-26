import { expect, test } from '@playwright/test';

test('refreshes an open GitHub note from the branch and offers local or remote content when both changed', async ({ page }) => {
  const versions = new Map<string, Buffer>([
    ['readme-blob-1', Buffer.from('# Initial version\n\n[Linked note](</AI corrected/SWAM/SKID Weryfikacja temperatur.md>)', 'utf8')],
    ['readme-blob-2', Buffer.from('# Remote version two\n\n[Linked note](</Work Notes/SWAM/SKID Weryfikacja temperatur.md>)', 'utf8')],
    ['readme-blob-3', Buffer.from('# Remote version three\n\n[Linked note](</Work Notes/SWAM/SKID Weryfikacja temperatur.md>)', 'utf8')],
  ]);
  let remoteHead = 'remote-head-1';
  let remoteFiles = [
    { path: 'README.md', type: 'blob', sha: 'readme-blob-1', size: versions.get('readme-blob-1')!.length, mode: '100644' },
  ];
  const writes: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  let savedBlobSha = '';
  const savedCommits: string[] = [];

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
    const method = route.request().method();
    const body = route.request().postDataJSON() as Record<string, unknown> | null;
    if (['POST', 'PATCH'].includes(method)) writes.push({ method, path: url.pathname, body: body ?? {} });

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
      await fulfillJson({ tree: { sha: `tree-${remoteHead}` } });
    } else if (url.pathname === `/repos/owner/notes/git/trees/tree-${remoteHead}`) {
      await fulfillJson({ tree: remoteFiles });
    } else if (url.pathname.startsWith('/repos/owner/notes/git/blobs/')) {
      const sha = url.pathname.split('/').at(-1)!;
      const bytes = versions.get(sha);
      if (!bytes) {
        await fulfillJson({ message: `Unknown blob ${sha}` }, 404);
      } else {
        await fulfillJson({ encoding: 'base64', content: bytes.toString('base64'), size: bytes.length });
      }
    } else if (url.pathname === '/repos/owner/notes/commits' && method === 'GET') {
      await fulfillJson(savedCommits.map(sha => ({
        sha,
        html_url: `https://github.com/owner/notes/commit/${sha}`,
        commit: { message: 'Update Work Notes/README.md', author: { name: 'Test Author', date: '2026-12-14T04:00:00Z' } },
        author: { login: 'owner' },
      })));
    } else if (url.pathname === '/repos/owner/notes/git/blobs' && method === 'POST') {
      savedBlobSha = `saved-local-blob-${savedCommits.length + 1}`;
      await fulfillJson({ sha: savedBlobSha });
    } else if (url.pathname === '/repos/owner/notes/git/trees' && method === 'POST') {
      await fulfillJson({ sha: `saved-tree-${savedCommits.length + 1}` });
    } else if (url.pathname === '/repos/owner/notes/git/commits' && method === 'POST') {
      const sha = `saved-commit-${savedCommits.length + 1}`;
      savedCommits.unshift(sha);
      await fulfillJson({ sha, html_url: `https://github.com/owner/notes/commit/${sha}` });
    } else if (url.pathname === '/repos/owner/notes/git/refs/heads/main' && method === 'PATCH') {
      remoteHead = String(body?.sha ?? '');
      remoteFiles = remoteFiles.map(file => file.path === 'Work Notes/README.md' ? { ...file, sha: savedBlobSha } : file);
      await fulfillJson({ ref: 'refs/heads/main', object: { sha: remoteHead } });
    } else {
      await fulfillJson({ message: `Unexpected endpoint: ${method} ${url.pathname}` }, 404);
    }
  });

  await page.goto('/app');
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Доступні репозиторії' })).toContainText('notes');
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'README.md', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'README.md', exact: true }).click();
  await page.getByRole('tab', { name: 'Source', exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText('Initial version');

  // A browser reload restores the local tab, then validates its content against GitHub.
  remoteHead = 'remote-head-2';
  remoteFiles = [
    { path: 'Work Notes/README.md', type: 'blob', sha: 'readme-blob-2', size: versions.get('readme-blob-2')!.length, mode: '100644' },
  ];
  await page.reload();
  const workNotesButton = page.getByRole('button', { name: 'Work Notes', exact: true });
  await expect(workNotesButton).toBeVisible();
  await expect(workNotesButton).toHaveAttribute('aria-expanded', 'true');
  const readmeButton = page.getByRole('button', { name: 'README.md', exact: true });
  await expect(readmeButton).toBeVisible();
  await page.getByRole('tab', { name: 'Source', exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText('Remote version two');
  await expect(page.locator('.cm-content')).toContainText('Work Notes/SWAM/SKID Weryfikacja temperatur.md');

  // A persisted local draft must be offered even when GitHub has not changed.
  await page.locator('.cm-content').fill('# Local draft\n\nKeep this local version.');
  await page.waitForTimeout(500);
  await page.reload();
  const restoredDraftChoice = page.getByRole('dialog', { name: 'Є локальна та віддалена версії' });
  await expect(restoredDraftChoice).toBeVisible();
  await restoredDraftChoice.getByRole('button', { name: 'Відкрити локальну' }).click();
  await expect(page.locator('.cm-content')).toContainText('Local draft');

  // A newer remote blob also requires an explicit choice.
  remoteHead = 'remote-head-3';
  remoteFiles = [
    { path: 'Work Notes/README.md', type: 'blob', sha: 'readme-blob-3', size: versions.get('readme-blob-3')!.length, mode: '100644' },
  ];
  await page.getByRole('button', { name: 'README.md', exact: true }).click();
  const choice = page.getByRole('dialog', { name: 'Є локальна та віддалена версії' });
  await expect(choice).toBeVisible();
  await choice.getByRole('button', { name: 'Відкрити локальну' }).click();
  await expect(page.locator('.cm-content')).toContainText('Local draft');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  const discard = page.getByRole('button', { name: 'Discard локальні зміни' });
  await expect(save).toBeEnabled();
  await expect(discard).toBeEnabled();
  await discard.click();
  const discardDialog = page.getByRole('dialog', { name: 'Відкинути локальні зміни?' });
  await expect(discardDialog).toBeVisible();
  await discardDialog.getByRole('button', { name: 'Відкинути', exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText('Remote version three');
  const refreshedManifestHead = await page.evaluate(async () => {
    const request = indexedDB.open('gitnote-local');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const head = await new Promise<string | null>((resolve, reject) => {
      const transaction = db.transaction('remoteManifests', 'readonly');
      const get = transaction.objectStore('remoteManifests').getAll();
      transaction.oncomplete = () => resolve(get.result.find((item: { repositoryId: string; branch: string }) =>
        item.repositoryId === 'github:owner/notes#main' && item.branch === 'main')?.headSha ?? null);
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
    return head;
  });
  expect(refreshedManifestHead).toBe('remote-head-3');
  await expect(save).toBeDisabled();
  await expect(discard).toBeDisabled();
  expect(writes).toHaveLength(0);

  await page.locator('.cm-content').fill('# Local draft saved after discard test');
  await page.waitForTimeout(500);
  await expect(save).toBeEnabled();
  await page.getByRole('tab', { name: 'Історія' }).click();
  const history = page.getByRole('region', { name: 'Історія комітів' });
  await expect(history).toBeVisible();
  await save.click();
  await expect(history.locator('.commit-history-list li')).toHaveCount(1);
  await expect(history).toContainText('Update Work Notes/README.md');
  await expect(save).toBeDisabled();
  const firstSaveManifestState = await page.evaluate(async () => {
    const request = indexedDB.open('gitnote-local');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const state = await new Promise<{ baselineSha: string | null; manifestSha: string | null; manifestHead: string | null; baselineCount: number }>((resolve, reject) => {
      const transaction = db.transaction(['remoteFiles', 'remoteManifests'], 'readonly');
      const baselines = transaction.objectStore('remoteFiles').getAll();
      const manifests = transaction.objectStore('remoteManifests').getAll();
      transaction.oncomplete = () => {
        const repositoryId = 'github:owner/notes#main';
        const matchingBaselines = baselines.result.filter((item: { repositoryId: string; path: string }) =>
          item.repositoryId === repositoryId && item.path === 'Work Notes/README.md');
        const baseline = matchingBaselines[0];
        const manifest = manifests.result.find((item: { repositoryId: string; branch: string }) =>
          item.repositoryId === repositoryId && item.branch === 'main');
        const file = manifest?.files.find((item: { path: string }) => item.path === 'Work Notes/README.md');
        resolve({ baselineSha: baseline?.sha ?? null, manifestSha: file?.sha ?? null, manifestHead: manifest?.headSha ?? null, baselineCount: matchingBaselines.length });
      };
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
    return state;
  });
  expect(firstSaveManifestState.baselineSha).toBe('saved-local-blob-1');
  expect(firstSaveManifestState.manifestSha).toBe(firstSaveManifestState.baselineSha);
  expect(firstSaveManifestState.manifestHead).toBe('saved-commit-1');
  expect(firstSaveManifestState.baselineCount).toBe(1);

  // A second Save must use the newly committed branch HEAD, not a cached ref.
  await page.locator('.cm-content').fill('# Second local save');
  await page.waitForTimeout(500);
  await expect(save).toBeEnabled();
  await save.click();
  await expect(history.locator('.commit-history-list li')).toHaveCount(2);
  expect(savedCommits).toHaveLength(2);
  await expect(save).toBeDisabled();

  expect(savedCommits).toHaveLength(2);
  expect(writes.filter(write => write.method === 'POST' && write.path.endsWith('/git/blobs'))).toHaveLength(2);
  expect(writes.filter(write => write.method === 'POST' && write.path.endsWith('/git/commits'))).toHaveLength(2);
  expect(writes.filter(write => write.method === 'PATCH' && write.path.endsWith('/git/refs/heads/main'))).toHaveLength(2);
  expect(writes.filter(write => write.method === 'PATCH' && write.path.endsWith('/git/refs/heads/main')
    && write.body.force === false)).toHaveLength(2);
});

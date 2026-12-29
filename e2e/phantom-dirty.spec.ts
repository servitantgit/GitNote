import { createHash } from 'node:crypto';
import { expect, test } from '@playwright/test';

function gitBlobSha(content: string): string {
  const bytes = Buffer.from(content, 'utf8');
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

test('typing a character and deleting it leaves no phantom change', async ({ page }) => {
  const original = '# Original README';
  const sha = gitBlobSha(original);
  const files = [
    { path: 'README.md', type: 'blob', sha, size: Buffer.byteLength(original), mode: '100644' },
  ];
  await page.addInitScript(() => sessionStorage.setItem('gitnotes.github.access-token', 'test-token'));
  await page.route('https://api.github.com/**', async route => {
    const method = route.request().method();
    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
        'access-control-allow-headers': 'authorization, x-github-api-version, accept, content-type',
      }});
      return;
    }
    const url = new URL(route.request().url());
    const json = (value: unknown, status = 200) => route.fulfill({ status, json: value, headers: { 'access-control-allow-origin': '*' } });
    if (url.pathname === '/user') {
      await json({ id: 12345, login: 'owner', name: 'Test Owner', avatar_url: 'https://avatars.githubusercontent.com/u/12345' });
    } else if (url.pathname === '/user/repos') {
      await json([{ id: 7, name: 'notes', full_name: 'owner/notes', private: true, description: null, default_branch: 'main', pushed_at: null, owner: { login: 'owner' } }]);
    } else if (url.pathname === '/repos/owner/notes/branches') {
      await json([{ name: 'main', commit: { sha: 'head-1' } }]);
    } else if (url.pathname === '/repos/owner/notes/git/ref/heads/main') {
      await json({ object: { sha: 'head-1' } });
    } else if (url.pathname === '/repos/owner/notes/git/commits/head-1') {
      await json({ tree: { sha: 'tree-1' } });
    } else if (url.pathname === '/repos/owner/notes/git/trees/tree-1') {
      await json({ tree: files });
    } else if (url.pathname === '/repos/owner/notes/commits') {
      await json([]);
    } else if (url.pathname === `/repos/owner/notes/git/blobs/${sha}`) {
      await json({ encoding: 'base64', content: Buffer.from(original, 'utf8').toString('base64'), size: Buffer.byteLength(original) });
    } else {
      await json({ message: `Unexpected endpoint: ${url.pathname}` }, 404);
    }
  });

  const storedNote = () => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gitnote-local');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const note = await new Promise<{ content: string; syncState: string } | undefined>((resolve, reject) => {
      const tx = db.transaction('notes', 'readonly');
      const request = tx.objectStore('notes').getAll();
      tx.oncomplete = () => resolve(request.result.find(
        (item: { path: string }) => item.path === 'README.md',
      ));
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return note ? { content: note.content, syncState: note.syncState } : null;
  });

  await page.goto('/app');
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  const file = page.getByRole('button', { name: 'README.md', exact: true });
  await expect(file).toBeVisible();
  await file.click();
  const editor = page.locator('.cm-content');
  await expect(editor).toContainText(original);
  const saveButton = page.locator('.document-header:not(.binary-document-header) .document-save-button').first();
  await expect(saveButton).toBeDisabled();
  await expect(file.locator('.file-tree-change-status')).toBeHidden();

  // Type one character and let autosave persist the intermediate edit.
  await editor.click();
  await editor.press('End');
  await page.keyboard.insertText('x');
  await expect(editor).toHaveText(`${original}x`);
  await expect(file.locator('.file-tree-change-status')).toHaveText('M');
  await expect(saveButton).toBeEnabled();
  await expect.poll(storedNote).toEqual({ content: `${original}x`, syncState: 'dirty' });

  // Delete it: the file is byte-identical to the baseline again, so the
  // header, tree marker and stored state must all return to clean.
  await editor.press('Backspace');
  await expect(editor).toHaveText(original);
  await expect(saveButton).toBeDisabled();
  await expect(file.locator('.file-tree-change-status')).toBeHidden();
  await expect(page.locator('.document-tab .tab-dirty-indicator')).toBeHidden();
  await expect(page.getByTestId('save-status')).toHaveText('Збережено');
  await expect.poll(storedNote).toEqual({ content: original, syncState: 'clean' });

  // Reload: no phantom modified state comes back from storage.
  await page.reload();
  await expect(editor).toContainText(original);
  await expect(saveButton).toBeDisabled();
  await expect(file.locator('.file-tree-change-status')).toBeHidden();

  // A different edit after returning to baseline is a real change again.
  await editor.click();
  await editor.press('End');
  await page.keyboard.insertText('y');
  await expect(file.locator('.file-tree-change-status')).toHaveText('M');
  await expect(saveButton).toBeEnabled();
  await expect.poll(storedNote).toEqual({ content: `${original}y`, syncState: 'dirty' });
});

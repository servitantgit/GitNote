import { expect, test } from '@playwright/test';
import { authenticateTestUser } from './authenticated-workspace';
test.beforeEach(async ({ page }) => {
  await authenticateTestUser(page);
});


test.beforeEach(async ({ page }) => {
  await page.goto('/app');
  await expect.poll(async () => {
    if (await page.getByRole('alert').count()) return 'error';
    if (await page.getByLabel('Назва нотатки').count()) return 'ready';
    return 'loading';
  }).toBe('ready');
});

test('adds, restores, downloads and removes note-owned attachments', async ({ page }) => {
  await page.getByRole('button', { name: 'Вкладені файли' }).click();
  const dialog = page.getByRole('dialog', { name: 'Вкладені файли' });
  await expect(dialog.getByText('До цієї нотатки ще не додано файлів')).toBeVisible();
  await dialog.getByLabel('Файли для вкладення').setInputFiles({ name: 'reference.txt', mimeType: 'text/plain', buffer: Buffer.from('attachment payload') });
  const item = dialog.getByTestId('attachment-item');
  await expect(item.getByText('reference.txt')).toBeVisible();
  await expect(item.getByText(/18 Б/)).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: 'Вкладені файли' }).click();
  const restored = page.getByRole('dialog', { name: 'Вкладені файли' });
  const restoredItem = restored.getByTestId('attachment-item');
  await expect(restoredItem.getByText('reference.txt')).toBeVisible();
  const download = page.waitForEvent('download');
  await restoredItem.getByRole('button', { name: 'Завантажити reference.txt' }).click();
  expect((await download).suggestedFilename()).toBe('reference.txt');

  page.once('dialog', dialogEvent => dialogEvent.accept());
  await restoredItem.getByRole('button', { name: 'Видалити вкладення reference.txt' }).click();
  await expect(restored.getByText('До цієї нотатки ще не додано файлів')).toBeVisible();
});

test('deleting a note removes its owned attachments', async ({ page }) => {
  await page.getByRole('button', { name: 'Вкладені файли' }).click();
  const dialog = page.getByRole('dialog', { name: 'Вкладені файли' });
  await dialog.getByLabel('Файли для вкладення').setInputFiles({ name: 'owned.bin', mimeType: 'application/octet-stream', buffer: Buffer.from([1, 2, 3, 4]) });
  await expect(dialog.getByTestId('attachment-item')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Закрити', exact: true }).click();
  await page.getByRole('button', { name: 'Видалити нотатку' }).click();
  const deleteDialog = page.getByRole('dialog', { name: 'Видалити нотатку?' });
  await deleteDialog.getByRole('button', { name: 'Видалити' }).click();
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();
  const count = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gitnote-local');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const result = await new Promise<number>((resolve, reject) => {
      const request = db.transaction('noteAttachments', 'readonly').objectStore('noteAttachments').count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close(); return result;
  });
  expect(count).toBe(0);
});


test('inserts note-owned images from the toolbar and renders them after reload', async ({ page }) => {
  await page.getByRole('tab', { name: 'Source' }).click();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lS8AAAAASUVORK5CYII=', 'base64');
  await page.getByLabel('Вибрати зображення').setInputFiles({
    name: 'tiny.png', mimeType: 'image/png', buffer: png,
  });
  const source = page.locator('.cm-content');
  await expect(source).toContainText('![tiny.png](attachment:');
  await page.waitForTimeout(700);

  await page.getByRole('tab', { name: 'Preview' }).click();
  const image = page.locator('.markdown-preview img');
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute('src', /^blob:/);

  await page.reload();
  await page.getByRole('tab', { name: 'Preview' }).click();
  const restoredImage = page.locator('.markdown-preview img');
  await expect(restoredImage).toBeVisible();
  await expect(restoredImage).toHaveAttribute('src', /^blob:/);
});

test('pastes and drops image files into the active Markdown note', async ({ page }) => {
  await page.getByRole('tab', { name: 'Source' }).click();
  const source = page.locator('.cm-content');
  const dragOverPrevented = await source.evaluate(element => {
    const clipboard = new DataTransfer();
    clipboard.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'clipboard.png', { type: 'image/png' }));
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }));

    const dropped = new DataTransfer();
    dropped.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'dropped.png', { type: 'image/png' }));
    const dragOver = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dropped });
    element.dispatchEvent(dragOver);
    element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dropped, clientX: 10, clientY: 10 }));
    return dragOver.defaultPrevented;
  });
  expect(dragOverPrevented).toBe(true);
  await expect(source).toContainText('![clipboard.png](attachment:');
  await expect(source).toContainText('![dropped.png](attachment:');
});


test('imports shared-folder images and resolves relative Markdown references without copying them to note attachments', async ({ page }) => {
  await page.getByRole('button', { name: 'Створити папку' }).click();
  const createFolderDialog = page.getByRole('dialog', { name: 'Створити папку' });
  await createFolderDialog.getByLabel('Назва папки').fill('Images');
  await createFolderDialog.getByRole('button', { name: 'Створити' }).click();
  const imagesFolder = page.locator('.file-tree-row.folder-row').filter({ hasText: 'Images' });
  await expect(imagesFolder).toBeVisible();
  await imagesFolder.click();

  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lS8AAAAASUVORK5CYII=', 'base64');
  await page.getByLabel('Файл для імпорту').setInputFiles({ name: 'shared-photo.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('.image-document-viewer img')).toBeVisible();

  const notesFolder = page.locator('.file-tree-row.folder-row').filter({ hasText: 'Notes' });
  await notesFolder.click();
  const createTrigger = page.locator('.create-menu > button[aria-label="Створити"]');
  await createTrigger.click();
  await page.getByRole('menuitem', { name: 'Створити нотатку' }).click();
  const createDialog = page.getByRole('dialog', { name: 'Створити нотатку' });
  await createDialog.getByLabel('Назва файлу').fill('Shared notes');
  await createDialog.getByRole('button', { name: 'Створити' }).click();
  const source = page.locator('.cm-content');
  await expect(source).toBeVisible();
  await source.fill('![shared photo](../Images/shared-photo.png)');
  await page.getByRole('tab', { name: 'Preview' }).click();
  const image = page.locator('.markdown-preview img');
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute('src', /^blob:/);

  const storageCounts = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gitnote-local');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const counts = await new Promise<{ binaries: number; attachments: number }>((resolve, reject) => {
      const transaction = db.transaction(['binaryDocuments', 'noteAttachments'], 'readonly');
      const binaryRequest = transaction.objectStore('binaryDocuments').count();
      const attachmentRequest = transaction.objectStore('noteAttachments').count();
      transaction.oncomplete = () => resolve({ binaries: binaryRequest.result, attachments: attachmentRequest.result });
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
    return counts;
  });
  expect(storageCounts.binaries).toBe(1);
  expect(storageCounts.attachments).toBe(0);
});


test('resizes rendered Markdown images and exposes image context actions', async ({ page }) => {
  await page.getByRole('tab', { name: 'Source' }).click();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lS8AAAAASUVORK5CYII=', 'base64');
  await page.getByLabel('Вибрати зображення').setInputFiles({
    name: 'resizable.png', mimeType: 'image/png', buffer: png,
  });
  const source = page.locator('.cm-content');
  await expect(source).toContainText('![resizable.png](attachment:');
  await page.getByRole('tab', { name: 'Preview' }).click();
  const image = page.locator('.markdown-preview .markdown-image-wrap img');
  await expect(image).toBeVisible();
  const handle = page.locator('.markdown-image-resize-handle');
  const handleBox = await handle.boundingBox();
  expect(handleBox).not.toBeNull();
  await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + handleBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox!.x + handleBox!.width / 2 + 96, handleBox!.y + handleBox!.height / 2);
  await page.mouse.up();
  await expect(source).toContainText('[gitnote-width:');
  await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).style.width)).not.toBe('');

  await image.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Дії із зображенням' });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Скинути розмір' }).click();
  await expect(source).not.toContainText('[gitnote-width:');

  await handle.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Прибрати з нотатки' }).click();
  await expect(source).not.toContainText('![resizable.png](attachment:');
  const attachmentCount = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gitnote-local');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const count = await new Promise<number>((resolve, reject) => {
      const request = db.transaction('noteAttachments', 'readonly').objectStore('noteAttachments').count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return count;
  });
  expect(attachmentCount).toBe(1);
});


test('loads HTTPS Markdown images without a referrer and blocks unsafe image protocols', async ({ page }) => {
  let requestHeaders: Record<string, string> | undefined;
  await page.route('https://images.example.test/photo.png', async route => {
    requestHeaders = route.request().headers();
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lS8AAAAASUVORK5CYII=', 'base64'),
    });
  });
  await page.getByRole('tab', { name: 'Source' }).click();
  await page.locator('.cm-content').fill([
    '![remote](https://images.example.test/photo.png)',
    '![unsafe](javascript:alert(1))',
  ].join('\n'));
  await page.getByRole('tab', { name: 'Preview' }).click();

  const remoteImage = page.locator('.markdown-preview img[src^="https://images.example.test/"]');
  await expect(remoteImage).toBeVisible();
  await expect(remoteImage).toHaveAttribute('referrerpolicy', 'no-referrer');
  await expect(page.locator('.markdown-image-blocked')).toContainText('Зовнішнє зображення заблоковано');
  await expect.poll(() => requestHeaders).toBeDefined();
  expect(requestHeaders).not.toHaveProperty('referer');
});

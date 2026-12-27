test.beforeEach(async ({ page }) => {
});

test('hides .gitkeep files from the workspace tree without deleting them', async ({ page }) => {
  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');

  await page.evaluate(async () => {
    const request = indexedDB.open('gitnote-local');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('fileNodes', 'readwrite');
      transaction.objectStore('fileNodes').put({
        id: 'test-gitkeep-marker',
        repositoryId: 'local-workspace',
        path: '.gitkeep',
        parentPath: '',
        name: '.gitkeep',
        kind: 'file',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
  });

  await page.reload();
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');
  await expect(page.getByRole('button', { name: '.gitkeep', exact: true })).toHaveCount(0);

  const markerStillStored = await page.evaluate(async () => {
    const request = indexedDB.open('gitnote-local');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const marker = await new Promise<unknown>((resolve, reject) => {
      const transaction = db.transaction('fileNodes', 'readonly');
      const get = transaction.objectStore('fileNodes').get('test-gitkeep-marker');
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => reject(get.error);
    });
    db.close();
    return Boolean(marker);
  });
  expect(markerStillStored).toBe(true);
});

import { expect, test } from '@playwright/test';
import { openLocalWorkspace } from './local-workspace';

test('shows the destination and creates folders and notes with the requested names', async ({ page }) => {
  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');

  await page.getByLabel('Створити папку').click();
  const rootDialog = page.getByRole('dialog', { name: 'Створити папку' });
  await expect(rootDialog.getByText('Розташування: Корінь робочого простору')).toBeVisible();
  await rootDialog.getByLabel('Назва папки').fill('Projects');
  await rootDialog.getByRole('button', { name: 'Створити' }).click();

  const projects = page.getByRole('button', { name: 'Projects', exact: true });
  await expect(projects).toBeVisible();
  await projects.click();

  await page.getByLabel('Створити папку').click();
  const childDialog = page.getByRole('dialog', { name: 'Створити папку' });
  await expect(childDialog.getByText('Розташування: Projects')).toBeVisible();
  await childDialog.getByLabel('Назва папки').fill('Specs');
  await childDialog.getByRole('button', { name: 'Створити' }).click();
  const specs = page.getByRole('button', { name: 'Specs', exact: true });
  await expect(specs).toBeVisible();
  await specs.click();

  const trigger = page.locator('.create-menu > button[aria-label="Створити"]');
  await trigger.click();
  await page.getByRole('menuitem', { name: 'Створити нотатку' }).click();
  const noteDialog = page.getByRole('dialog', { name: 'Створити нотатку' });
  await expect(noteDialog.getByText('Розташування: Projects/Specs')).toBeVisible();
  await noteDialog.getByLabel('Назва нотатки').fill('Architecture notes');
  await expect(noteDialog).toContainText('Буде створено: Projects/Specs/Architecture notes.md');
  await noteDialog.getByRole('button', { name: 'Створити' }).click();

  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Architecture notes');
  await expect(page.getByRole('button', { name: 'Architecture notes.md', exact: true })).toBeVisible();
  const storedPath = await page.evaluate(async () => {
    const { database } = await import('/src/infrastructure/storage/database.ts');
    return (await database.notes.toArray()).find(note => note.title === 'Architecture notes')?.path ?? null;
  });
  expect(storedPath).toBe('Projects/Specs/Architecture notes.md');
});

test('renames, moves by drag and drop, and recursively deletes workspace tree entries', async ({ page }) => {
  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');

  await page.getByLabel('Створити папку').click();
  const createFolderDialog = page.getByRole('dialog', { name: 'Створити папку' });
  const folderNameInput = createFolderDialog.getByLabel('Назва папки');
  const closeDialog = createFolderDialog.getByRole('button', { name: 'Закрити діалог' });
  const createFolder = createFolderDialog.getByRole('button', { name: 'Створити' });
  await expect(folderNameInput).toBeFocused();
  await expect(createFolder).toBeDisabled();
  await folderNameInput.fill('Tree A');
  await expect(createFolder).toBeEnabled();
  await folderNameInput.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(closeDialog).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(createFolder).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(closeDialog).toBeFocused();
  await createFolderDialog.getByRole('button', { name: 'Створити' }).click();
  const treeA = page.getByRole('button', { name: 'Tree A', exact: true });
  await expect(treeA).toBeVisible();
  const treeAEntry = page.locator('.file-tree-entry').filter({ has: treeA });
  await expect(treeAEntry.locator('.file-tree-more')).toHaveAttribute('aria-label', 'Дії: Tree A');
  await expect(treeAEntry.locator('.file-tree-more')).toHaveCSS('opacity', '1');

  await page.getByLabel('Створити папку').click();
  const createSecondFolderDialog = page.getByRole('dialog', { name: 'Створити папку' });
  await createSecondFolderDialog.getByLabel('Назва папки').fill('Tree B');
  await createSecondFolderDialog.getByRole('button', { name: 'Створити' }).click();
  const treeB = page.getByRole('button', { name: 'Tree B', exact: true });
  await expect(treeB).toBeVisible();

  await treeA.click();
  await page.getByLabel('Файл для імпорту').setInputFiles({
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf5sAAAAASUVORK5CYII=', 'base64'),
  });
  const sample = page.getByRole('button', { name: 'sample.png', exact: true });
  await expect(sample).toBeVisible();
  await sample.click();
  await expect(sample).toHaveAttribute('aria-current', 'page');
  await expect(sample).toHaveClass(/active-file/);
  const sampleTab = page.getByRole('tab', { name: 'sample.png', exact: true });
  await expect(sampleTab).toHaveAttribute('aria-selected', 'true');
  await treeA.click();
  await expect(sample).toBeHidden();
  await page.getByRole('tab', { name: 'Демонстраційна вкладка', exact: true }).click();
  await sampleTab.click();
  await expect(sample).toBeVisible();
  const activeFileBackground = await sample.evaluate(element => getComputedStyle(element).backgroundColor);
  const selectedFolderBackground = await treeA.evaluate(element => getComputedStyle(element).backgroundColor);
  expect(activeFileBackground).not.toBe(selectedFolderBackground);
  await expect(sample).toHaveAttribute('aria-current', 'page');
  const sampleEntry = page.locator('.file-tree-entry').filter({ has: sample });
  await expect(sampleEntry.locator('.file-tree-more')).toHaveCSS('opacity', '1');

  await sampleEntry.locator('.file-tree-more').click();
  const sampleMenu = page.getByRole('menu', { name: 'Дії для sample.png' });
  await expect(sampleMenu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sampleMenu).toHaveCount(0);

  await sampleEntry.locator('.file-tree-more').click();
  await page.locator('.document-tabs').click();
  await expect(sampleMenu).toHaveCount(0);

  await sampleEntry.locator('.file-tree-more').click();
  await page.getByRole('menuitem', { name: 'Перейменувати' }).click();
  const renameDialog = page.getByRole('dialog', { name: 'Перейменувати файл' });
  await expect(renameDialog.getByLabel('Нова назва')).toHaveValue('sample');
  await expect(renameDialog.getByLabel('Розширення .png не змінюється')).toBeVisible();
  await renameDialog.getByLabel('Нова назва').fill('renamed');
  await expect(renameDialog).toContainText('Буде: renamed.png');
  await renameDialog.getByRole('button', { name: 'Зберегти' }).click();
  const renamed = page.getByRole('button', { name: 'renamed.png', exact: true });
  await expect(renamed).toBeVisible();

  await page.locator('.file-tree-entry').filter({ has: page.getByRole('button', { name: 'renamed.png', exact: true }) }).locator('.file-tree-more').click();
  const renamedMenu = page.getByRole('menu', { name: 'Дії для renamed.png' });
  await expect(renamedMenu.locator('select')).toHaveCount(0);
  await renamedMenu.getByRole('menuitem', { name: 'Перемістити…' }).click();
  const moveDialog = page.getByRole('dialog', { name: 'Перемістити «renamed.png»' });
  await expect(moveDialog).toContainText('Поточне розташування: Tree A');
  await moveDialog.getByLabel('Пошук папки призначення').fill('Tree B');
  await moveDialog.getByRole('button', { name: 'Tree B', exact: true }).click();
  await expect(moveDialog).toContainText('Буде: Tree B/renamed.png');
  await moveDialog.getByRole('button', { name: 'Перемістити', exact: true }).click();
  await expect(treeB).toHaveAttribute('aria-expanded', 'true');
  const moved = page.getByRole('button', { name: 'renamed.png', exact: true });
  await expect(moved).toBeVisible();

  await moved.dragTo(treeA);
  await expect.poll(async () => page.evaluate(async () => {
    const request = indexedDB.open('gitnote-local');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const nodes = await new Promise<Array<{ path: string }>>((resolve, reject) => {
      const transaction = db.transaction('fileNodes', 'readonly');
      const get = transaction.objectStore('fileNodes').getAll();
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => reject(get.error);
    });
    db.close();
    return nodes.some(node => node.path === 'Tree A/renamed.png');
  })).toBe(true);

  await treeA.locator('..').locator('.file-tree-more').click();
  await page.getByRole('menuitem', { name: 'Видалити' }).click();
  const deleteDialog = page.getByRole('dialog', { name: 'Видалити папку та весь її вміст?' });
  await expect(deleteDialog).toBeVisible();
  await expect(deleteDialog.getByRole('button', { name: 'Скасувати' })).toBeFocused();
  await deleteDialog.getByRole('button', { name: 'Скасувати' }).click();
  await expect(treeA).toBeVisible();

  await treeA.locator('..').locator('.file-tree-more').click();
  await page.getByRole('menuitem', { name: 'Видалити' }).click();
  const confirmDeleteDialog = page.getByRole('dialog', { name: 'Видалити папку та весь її вміст?' });
  await confirmDeleteDialog.getByRole('button', { name: 'Видалити' }).click();
  await expect(treeA).toHaveCount(0);
  await expect(page.getByTestId('save-status')).toHaveText('Збережено');
  const undoNotice = page.locator('.undo-notice').first();
  await expect(undoNotice).toContainText('Видалено');
  await undoNotice.getByRole('button', { name: 'Скасувати' }).click();
  await expect(treeA).toBeVisible();

  await treeA.locator('..').locator('.file-tree-more').click();
  await page.getByRole('menuitem', { name: 'Видалити' }).click();
  const finalDeleteDialog = page.getByRole('dialog', { name: 'Видалити папку та весь її вміст?' });
  await finalDeleteDialog.getByRole('button', { name: 'Видалити' }).click();
  await expect(treeA).toHaveCount(0);

  const remaining = await page.evaluate(async () => {
    const request = indexedDB.open('gitnote-local');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = db.transaction(['fileNodes', 'binaryDocuments'], 'readonly');
    const nodesRequest = transaction.objectStore('fileNodes').getAll();
    const binariesRequest = transaction.objectStore('binaryDocuments').getAll();
    const result = await new Promise<{ paths: string[]; binaryCount: number }>((resolve, reject) => {
      transaction.oncomplete = () => resolve({
        paths: nodesRequest.result.map((node: { path: string }) => node.path),
        binaryCount: binariesRequest.result.length,
      });
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
    return result;
  });
  expect(remaining.paths.some(path => path === 'Tree A' || path.startsWith('Tree A/'))).toBe(false);
  expect(remaining.binaryCount).toBe(0);
});


test('mobile file selection closes the navigation drawer for notes and binary documents', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();

  const sidebar = page.locator('.sidebar');
  const welcomeNote = sidebar.locator('.workspace-file-tree .file-tree-row.file-row').first();
  await expect(welcomeNote).toBeVisible();
  await welcomeNote.click();
  await expect(sidebar).toHaveCount(0);
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();

  await page.getByRole('button', { name: 'Перемкнути навігацію', exact: true }).click();
  await expect(sidebar).toBeVisible();
  await page.getByLabel('Файл для імпорту').setInputFiles({
    name: 'mobile-sample.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf5sAAAAASUVORK5CYII=', 'base64'),
  });
  const imageFile = sidebar.getByRole('button', { name: 'mobile-sample.png', exact: true });
  await expect(imageFile).toBeVisible();
  await imageFile.click();
  await expect(sidebar).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'mobile-sample.png', exact: true })).toHaveAttribute('aria-selected', 'true');
});

test('desktop file selection keeps the navigation sidebar open', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();

  const sidebar = page.locator('.sidebar');
  const welcomeNote = sidebar.locator('.workspace-file-tree .file-tree-row.file-row').first();
  await expect(welcomeNote).toBeVisible();
  await welcomeNote.click();
  await expect(sidebar).toBeVisible();
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();
});


test('move destination dialog is a bottom sheet on mobile and Escape restores focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();

  await page.getByLabel('Створити папку').click();
  const createFolderDialog = page.getByRole('dialog', { name: 'Створити папку' });
  await createFolderDialog.getByLabel('Назва папки').fill('Archive');
  await createFolderDialog.getByRole('button', { name: 'Створити' }).click();
  await expect(page.getByRole('button', { name: 'Archive', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Робочий простір', exact: true }).click();
  await page.getByLabel('Файл для імпорту').setInputFiles({
    name: 'mobile-move.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf5sAAAAASUVORK5CYII=', 'base64'),
  });
  const trigger = page.getByRole('button', { name: 'Дії: mobile-move.png' });
  await expect(trigger).toBeVisible();
  await trigger.click();
  await page.getByRole('menuitem', { name: 'Перемістити…' }).click();

  const dialog = page.getByRole('dialog', { name: 'Перемістити «mobile-move.png»' });
  await expect(dialog).toBeVisible();
  const bounds = await dialog.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBe(0);
  expect(bounds!.width).toBe(390);
  expect(bounds!.y + bounds!.height).toBe(844);

  const search = dialog.getByLabel('Пошук папки призначення');
  await expect(search).toBeFocused();
  await search.fill('Arch');
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('button', { name: 'Archive', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toContainText('Буде: Archive/mobile-move.png');

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await trigger.click();
  await page.getByRole('menuitem', { name: 'Перемістити…' }).click();
  const reopened = page.getByRole('dialog', { name: 'Перемістити «mobile-move.png»' });
  await reopened.getByRole('button', { name: 'Archive', exact: true }).click();
  await reopened.getByRole('button', { name: 'Перемістити', exact: true }).click();
  await expect(page.getByRole('button', { name: 'mobile-move.png', exact: true })).toBeVisible();
});


test('safe rename locks extensions and requires advanced mode to change file type', async ({ page }) => {
  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');

  await page.getByLabel('Файл для імпорту').setInputFiles({
    name: 'data.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('name,value\nalpha,1\n'),
  });
  const csv = page.getByRole('button', { name: 'data.csv', exact: true });
  await expect(csv).toBeVisible();
  await page.getByRole('button', { name: 'Дії: data.csv' }).click();
  await page.getByRole('menuitem', { name: 'Перейменувати' }).click();
  const csvDialog = page.getByRole('dialog', { name: 'Перейменувати файл' });
  await expect(csvDialog.getByLabel('Нова назва')).toHaveValue('data');
  await expect(csvDialog.getByLabel('Розширення .csv не змінюється')).toBeVisible();
  await csvDialog.getByLabel('Нова назва').fill('report');
  await expect(csvDialog).toContainText('Буде: report.csv');
  await csvDialog.getByRole('button', { name: 'Змінити розширення' }).click();
  await csvDialog.getByLabel('Розширення').fill('tsv');
  await expect(csvDialog.getByRole('alert')).toContainText('Тип файла зміниться');
  await expect(csvDialog).toContainText('Буде: report.tsv');
  await csvDialog.getByRole('button', { name: 'Зберегти' }).click();
  await expect(page.getByRole('button', { name: 'report.tsv', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'report.tsv', exact: true })).toBeVisible();

  await page.getByLabel('Файл для імпорту').setInputFiles({
    name: '.gitignore',
    mimeType: 'text/plain',
    buffer: Buffer.from('dist/\n'),
  });
  const gitignore = page.getByRole('button', { name: '.gitignore', exact: true });
  await expect(gitignore).toBeVisible();
  await page.getByRole('button', { name: 'Дії: .gitignore' }).click();
  await page.getByRole('menuitem', { name: 'Перейменувати' }).click();
  const gitignoreDialog = page.getByRole('dialog', { name: 'Перейменувати файл' });
  await expect(gitignoreDialog.getByLabel('Нова назва')).toHaveValue('.gitignore');
  await expect(gitignoreDialog.getByLabel('Нова назва')).toBeDisabled();
  await gitignoreDialog.getByRole('button', { name: 'Змінити розширення' }).click();
  await gitignoreDialog.getByLabel('Повна назва файла').fill('.dockerignore');
  await expect(gitignoreDialog.getByRole('alert')).toContainText('може перестати відкриватися');
  await gitignoreDialog.getByRole('button', { name: 'Зберегти' }).click();
  await expect(page.getByRole('button', { name: '.dockerignore', exact: true })).toBeVisible();
});

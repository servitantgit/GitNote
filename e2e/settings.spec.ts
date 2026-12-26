import { expect, test, type Page } from '@playwright/test';
import { openLocalWorkspace } from './local-workspace';
async function openSettings(page: Page) {
  const accountButton = page.getByRole('button', { name: 'Обліковий запис' });
  if (await accountButton.getAttribute('aria-expanded') !== 'true') await accountButton.click();
  await page.getByRole('menuitem', { name: 'Налаштування' }).click();
}

test.beforeEach(async ({ page }) => {
  await openLocalWorkspace(page);
  await expect.poll(async () => {
    if (await page.getByRole('alert').count()) return 'error';
    if (await page.getByLabel('Назва нотатки').count()) return 'ready';
    return 'loading';
  }).toBe('ready');
});

test('traps keyboard focus inside Settings and restores focus to its opener', async ({ page }) => {
  await page.getByRole('button', { name: 'Обліковий запис' }).click();
  const trigger = page.getByRole('menuitem', { name: 'Налаштування' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Налаштування' });
  const close = dialog.getByRole('button', { name: 'Закрити налаштування' });

  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: 'Скинути налаштування' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(page.getByRole('button', { name: 'Обліковий запис' })).toHaveAttribute('aria-expanded', 'true');
});

test('persists appearance and editor preferences across reload', async ({ page }) => {
  await page.getByRole('button', { name: 'Обліковий запис' }).click();
  await page.getByRole('menuitem', { name: 'Налаштування' }).click();
  const dialog = page.getByRole('dialog', { name: 'Налаштування' });
  await dialog.getByLabel('Тема інтерфейсу').selectOption('dark');
  await dialog.getByLabel('Розмір шрифту редактора').selectOption('16');
  await dialog.getByLabel('Режим Markdown за замовчуванням').selectOption('live');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect.poll(async () => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gitnote-local');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const record = await new Promise<{ value?: { theme?: string; editorFontSize?: number; defaultMode?: string } } | undefined>((resolve, reject) => {
      const request = db.transaction('settings', 'readonly').objectStore('settings').get('default');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return record?.value ?? null;
  })).toMatchObject({ theme: 'dark', editorFontSize: 16, defaultMode: 'live' });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('.mode-switch [data-mode="live"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.editor-frame')).toHaveCSS('--editor-font-size', '16px');
  await expect(page.locator('.cm-editor')).toHaveCSS('background-color', 'rgb(32, 38, 48)');
  await expect(page.locator('.cm-editor')).toHaveCSS('color', 'rgb(231, 235, 241)');
  await expect(page.locator('.markdown-preview')).toHaveCSS('background-color', 'rgb(32, 38, 48)');
  await page.locator('.mode-switch [data-mode="source"]').click();
  await expect(page.locator('.cm-editor')).toHaveCSS('background-color', 'rgb(32, 38, 48)');
});


test('persists the Black OLED theme and applies it to Markdown surfaces', async ({ page }) => {
  await openSettings(page);
  const dialog = page.getByRole('dialog', { name: 'Налаштування' });
  await dialog.getByLabel('Тема інтерфейсу').selectOption('black');

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'black');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await expect(page.locator('.sidebar')).toHaveCSS('background-color', 'rgb(9, 11, 14)');
  await expect(page.locator('.cm-editor')).toHaveCSS('background-color', 'rgb(9, 11, 14)');
  await expect(page.locator('.markdown-preview')).toHaveCSS('background-color', 'rgb(9, 11, 14)');

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'black');
  await expect(page.locator('.cm-editor')).toHaveCSS('background-color', 'rgb(9, 11, 14)');
  await expect(page.locator('.markdown-preview')).toHaveCSS('background-color', 'rgb(9, 11, 14)');
});

test('persists editor layout toggles and does not restore tabs when disabled', async ({ page }) => {
  await openSettings(page);
  const dialog = page.getByRole('dialog', { name: 'Налаштування' });
  await dialog.getByLabel('Показувати номери рядків').uncheck();
  await dialog.getByLabel('Автоматично відкривати зміст').check();
  await dialog.getByLabel('Відновлювати відкриті вкладки після запуску').uncheck();
  await expect.poll(async () => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gitnote-local');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const record = await new Promise<{ value?: { restoreTabs?: boolean } } | undefined>((resolve, reject) => {
      const request = db.transaction('settings', 'readonly').objectStore('settings').get('default');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return record?.value?.restoreTabs;
  })).toBe(false);
  await dialog.getByRole('button', { name: 'Закрити налаштування' }).click();
  await expect(page.locator('.editor-outline')).toBeVisible();
  await page.reload();
  await expect(page.locator('.document-tabs [role="tab"]')).toHaveCount(0);
  await expect(page.locator('.empty-workspace')).toBeVisible();
  await openSettings(page);
  await expect(page.getByRole('dialog', { name: 'Налаштування' }).getByLabel('Показувати номери рядків')).not.toBeChecked();
});


test('keeps Office toolbar buttons readable in dark and Black themes', async ({ page }) => {
  const setTheme = async (theme: 'dark' | 'black') => {
    await openSettings(page);
    const dialog = page.getByRole('dialog', { name: 'Налаштування' });
    await dialog.getByLabel('Тема інтерфейсу').selectOption(theme);
    await dialog.getByRole('button', { name: 'Закрити налаштування' }).click();
  };

  const formats = [
    'Документ Word (.docx)',
    'Таблицю Excel (.xlsx)',
    'Презентацію PowerPoint (.pptx)',
  ];

  for (const format of formats) {
    await setTheme('dark');
    await page.getByRole('button', { name: 'Створити', exact: true }).click();
    await page.getByRole('menuitem', { name: format, exact: true }).click();
    const extension = format.match(/\.(docx|xlsx|pptx)/)?.[1];
    if (!extension) throw new Error(`Missing Office extension for ${format}`);
    const officeNames = {
      docx: ['Створити документ Word', 'Назва документа Word'],
      xlsx: ['Створити таблицю Excel', 'Назва таблиці Excel'],
      pptx: ['Створити презентацію PowerPoint', 'Назва презентації PowerPoint'],
    } as const;
    const createDialog = page.getByRole('dialog', { name: officeNames[extension][0] });
    await createDialog.getByLabel(officeNames[extension][1]).fill(`Theme test.${extension}`);
    await createDialog.getByRole('button', { name: 'Створити' }).click();

    const viewer = page.locator('.office-document-viewer:visible');
    await expect(viewer).toBeVisible();
    await expect(viewer.locator('.de-bar')).toHaveCSS('background-color', 'rgb(32, 38, 48)');
    await expect(viewer.locator('.de-ebar')).toHaveCSS('color', 'rgb(231, 235, 241)');
    await expect(viewer.locator('.de-tb').first()).toHaveCSS('color', 'rgb(231, 235, 241)');

    await setTheme('black');
    await expect(viewer.locator('.de-bar')).toHaveCSS('background-color', 'rgb(9, 11, 14)');
    await expect(viewer.locator('.de-ebar')).toHaveCSS('color', 'rgb(241, 243, 245)');
    await expect(viewer.locator('.de-tb').first()).toHaveCSS('color', 'rgb(241, 243, 245)');
  }
});


test('persists shared editor and search settings and applies Tab and spellcheck to Markdown', async ({ page }) => {
  await openSettings(page);
  const dialog = page.getByRole('dialog', { name: 'Налаштування' });
  await dialog.getByLabel('Відступ клавішею Tab').selectOption('spaces');
  await dialog.getByLabel('Ширина табуляції').selectOption('2');
  await dialog.getByLabel('Перевіряти правопис').check();
  await dialog.getByLabel('Індексувати невідкриті файли GitHub у фоні').uncheck();
  await dialog.getByRole('button', { name: 'Закрити налаштування' }).click();

  const editor = page.locator('.cm-content');
  await expect(editor).toHaveAttribute('spellcheck', 'true');
  await editor.fill('one\ntwo');
  await editor.click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Tab');
  await expect(page.locator('.cm-line').first()).toHaveText('  one');
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('.cm-line').first()).toHaveText('one');

  await page.reload();
  await expect(page.locator('.cm-content')).toHaveAttribute('spellcheck', 'true');
  await openSettings(page);
  const restored = page.getByRole('dialog', { name: 'Налаштування' });
  await expect(restored.getByLabel('Відступ клавішею Tab')).toHaveValue('spaces');
  await expect(restored.getByLabel('Ширина табуляції')).toHaveValue('2');
  await expect(restored.getByLabel('Перевіряти правопис')).toBeChecked();
  await expect(restored.getByLabel('Індексувати невідкриті файли GitHub у фоні')).not.toBeChecked();
});

test('applies shared editor settings to plain text and reset keeps the document', async ({ page }) => {
  await openSettings(page);
  const dialog = page.getByRole('dialog', { name: 'Налаштування' });
  await dialog.getByLabel('Розмір шрифту редактора').selectOption('17');
  await dialog.getByLabel('Переносити довгі рядки').uncheck();
  await dialog.getByLabel('Відступ клавішею Tab').selectOption('spaces');
  await dialog.getByLabel('Ширина табуляції').selectOption('2');
  await dialog.getByLabel('Перевіряти правопис').check();
  await dialog.getByRole('button', { name: 'Закрити налаштування' }).click();

  await page.getByLabel('Файл для імпорту').setInputFiles({
    name: 'settings.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('first line that is deliberately long\nsecond line'),
  });
  const editor = page.getByTestId('text-document-editor');
  await expect(editor).toBeVisible();
  await expect(editor).toHaveCSS('font-size', '17px');
  await expect(editor).toHaveCSS('white-space', 'pre');
  await expect(editor).toHaveAttribute('spellcheck', 'true');
  await expect(page.getByTestId('text-document-line-numbers')).toContainText('1');
  await expect(page.getByTestId('text-document-line-numbers')).toContainText('2');
  await editor.click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Tab');
  await expect(editor).toHaveValue('  first line that is deliberately long\nsecond line');
  await page.locator('.binary-document-header .document-save-button').click();
  await expect.poll(async () => page.evaluate(async () => {
    const { database } = await import('/src/infrastructure/storage/database.ts');
    const document = (await database.binaryDocuments.toArray()).find(item => item.title === 'settings.txt');
    return document ? document.content.text() : '';
  })).toBe('  first line that is deliberately long\nsecond line');

  await openSettings(page);
  const resetDialog = page.getByRole('dialog', { name: 'Налаштування' });
  await resetDialog.getByRole('button', { name: 'Скинути налаштування' }).click();
  await expect(resetDialog).toContainText('Документи, робочий простір і пошуковий кеш не видаляються');
  await resetDialog.getByRole('button', { name: 'Так, скинути' }).click();
  await expect(resetDialog.getByLabel('Розмір шрифту редактора')).toHaveValue('13');
  await expect(resetDialog.getByLabel('Відступ клавішею Tab')).toHaveValue('tabs');
  await expect(resetDialog.getByLabel('Ширина табуляції')).toHaveValue('4');
  await expect(resetDialog.getByLabel('Перевіряти правопис')).not.toBeChecked();
  await expect(resetDialog.getByLabel('Індексувати невідкриті файли GitHub у фоні')).toBeChecked();
  await resetDialog.getByRole('button', { name: 'Закрити налаштування' }).click();

  await expect(editor).toHaveValue('  first line that is deliberately long\nsecond line');
  await expect(editor).toHaveCSS('font-size', '13px');
  await expect(editor).toHaveCSS('white-space', 'pre-wrap');
  await expect(editor).toHaveAttribute('spellcheck', 'false');
  await page.reload();
  await expect(page.getByTestId('text-document-editor')).toHaveValue('  first line that is deliberately long\nsecond line');
});

test('background indexing off does not fetch unopened GitHub files until explicit search', async ({ page }) => {
  await openSettings(page);
  const dialog = page.getByRole('dialog', { name: 'Налаштування' });
  await dialog.getByLabel('Індексувати невідкриті файли GitHub у фоні').uncheck();
  await dialog.getByRole('button', { name: 'Закрити налаштування' }).click();

  const markdown = '# Remote README\n\nLoaded from GitHub needle.';
  const markdownBytes = Buffer.from(markdown, 'utf8');
  const blobRequests: string[] = [];
  await page.route('https://api.github.com/**', async route => {
    const url = new URL(route.request().url());
    const fulfillJson = (json: unknown) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(json),
    });
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, OPTIONS',
        'access-control-allow-headers': 'authorization, x-github-api-version, accept, content-type',
      } });
    } else if (url.pathname === '/user') {
      await fulfillJson({ id: 900001, login: 'playwright-test-user', name: 'Playwright Test User', avatar_url: 'https://avatars.githubusercontent.com/u/900001' });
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
      await fulfillJson({ tree: [
        { path: 'README.md', type: 'blob', sha: 'readme-blob', size: markdownBytes.length, mode: '100644' },
      ] });
    } else if (url.pathname === '/repos/owner/notes/git/blobs/readme-blob') {
      blobRequests.push(url.pathname);
      await fulfillJson({ encoding: 'base64', content: markdownBytes.toString('base64'), size: markdownBytes.length });
    } else {
      await route.fulfill({ status: 404, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ message: 'Not Found' }) });
    }
  });
  await page.evaluate(() => { sessionStorage.setItem('gitnotes.github.access-token', 'playwright-test-token'); sessionStorage.setItem('gitnotes.github.repository-picker-pending', 'true'); });
  await page.reload();
  await expect(page.getByRole('dialog', { name: 'Репозиторії GitHub' })).toBeVisible();
  await page.getByRole('button', { name: 'Відкрити owner/notes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'README.md', exact: true })).toBeVisible();
  await page.waitForTimeout(1200);
  expect(blobRequests).toEqual([]);

  await page.getByRole('button', { name: 'Пошук у робочому просторі' }).click();
  await page.getByLabel('Пошуковий запит').fill('Loaded from GitHub needle');
  await expect(page.getByRole('dialog', { name: 'Пошук у робочому просторі' })).toContainText('README.md');
  expect(blobRequests).toEqual(['/repos/owner/notes/git/blobs/readme-blob']);
});

test('downloads a ZIP backup of the local workspace from Settings', async ({ page }) => {
  await openSettings(page);
  const dialog = page.getByRole('dialog', { name: 'Налаштування' });
  await expect(dialog.getByText(/GitHub-робочі простори, налаштування й токени до архіву не входять/)).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Завантажити резервну копію (.zip)' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^gitnotes-local-backup-\d{4}-\d{2}-\d{2}-\d{4}\.zip$/);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const bytes = Buffer.concat(chunks);
  expect(bytes.subarray(0, 2).toString()).toBe('PK');
  expect(bytes.toString('utf8')).toContain('backup-manifest.json');
  await expect(dialog.getByRole('status')).toContainText('Архів завантажено');
});

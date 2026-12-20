import { expect, test, type Page } from '@playwright/test';
import { authenticateTestUser } from './authenticated-workspace';
test.beforeEach(async ({ page }) => {
  await authenticateTestUser(page);
});


async function openSettings(page: Page) {
  const accountButton = page.getByRole('button', { name: 'Обліковий запис' });
  if (await accountButton.getAttribute('aria-expanded') !== 'true') await accountButton.click();
  await page.getByRole('menuitem', { name: 'Налаштування' }).click();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/app');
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
  await expect(dialog.getByLabel('Запам’ятовувати стан бічної панелі')).toBeFocused();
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
    const createDialog = page.getByRole('dialog', { name: 'Створити файл' });
    const extension = format.match(/\.(docx|xlsx|pptx)/)?.[1];
    if (!extension) throw new Error(`Missing Office extension for ${format}`);
    await createDialog.getByLabel(`Назва файлу (.${extension})`).fill(`Theme test.${extension}`);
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

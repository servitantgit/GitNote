import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openLocalWorkspace } from './local-workspace';

test.beforeEach(async ({ page }) => {
  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toBeVisible();
});

test('Ctrl+S saves the active local note instead of opening browser Save Page', async ({ page }) => {
  await page.getByRole('tab', { name: 'Source' }).click();
  const source = page.locator('.cm-content');
  await source.fill('Saved by the shortcut, not by autosave timing.');
  await source.press('Control+s');

  await expect.poll(async () => page.evaluate(async () => {
    const { database } = await import('/src/infrastructure/storage/database.ts');
    return (await database.notes.toArray()).some(note =>
      note.content.includes('Saved by the shortcut'));
  })).toBe(true);
  await page.reload();
  await expect(page.locator('.cm-content')).toContainText('Saved by the shortcut');
});

test('search reports skipped PDF content and clears stale results at one character', async ({ page }) => {
  await page.getByRole('tab', { name: 'Source' }).click();
  await page.locator('.cm-content').fill('A unique searchable phrase for D-mini.');
  await page.waitForTimeout(800);

  await page.getByLabel('Файл для імпорту').setInputFiles({
    name: 'manual.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n% D-mini search fixture\n'),
  });
  await expect(page.getByRole('tab', { name: 'manual.pdf', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Пошук у робочому просторі' }).click();
  const dialog = page.getByRole('dialog', { name: 'Пошук у робочому просторі' });
  const input = dialog.getByLabel('Пошуковий запит');
  await input.fill('unique searchable');
  await expect(dialog.locator('.workspace-search-results button')).toHaveCount(1);
  await expect(dialog.getByText(/Вміст перевірено не для всіх файлів/)).toBeVisible();
  await expect(dialog.getByText(/PDF-файли:/)).toBeVisible();
  await expect(dialog.getByText(/Documents\/manual\.pdf/)).toBeVisible();

  await input.fill('u');
  await expect(dialog.locator('.workspace-search-results button')).toHaveCount(0);
  await expect(dialog.getByText(/Для живого пошуку введіть щонайменше 2 символи/)).toBeVisible();
});

test('note download warns that referenced attachments stay behind', async ({ page }) => {
  const title = page.getByLabel('Назва нотатки');
  await title.fill('Receipt note');
  await title.press('Enter');
  await expect(page.getByRole('tab', { name: 'Receipt note', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Source' }).click();
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lS8AAAAASUVORK5CYII=',
    'base64',
  );
  await page.getByLabel('Вибрати зображення').setInputFiles({
    name: 'receipt.png',
    mimeType: 'image/png',
    buffer: png,
  });
  await expect(page.locator('.cm-content')).toContainText('![receipt.png](attachment:');
  await page.waitForTimeout(800);

  let downloadSeen = false;
  page.on('download', () => { downloadSeen = true; });
  await page.getByRole('button', { name: 'Завантажити файл' }).click();
  const warning = page.getByRole('dialog', { name: 'Вкладення не потраплять у файл' });
  await expect(warning).toContainText('1 вкладення');
  await expect(warning).toContainText('receipt.png');
  await expect(warning).toContainText('Завантажити резервну копію (.zip)');
  await warning.getByRole('button', { name: 'Скасувати' }).click();
  await page.waitForTimeout(300);
  expect(downloadSeen).toBe(false);
  await expect(page.locator('.cm-content')).toContainText('![receipt.png](attachment:');

  await page.getByRole('button', { name: 'Завантажити файл' }).click();
  const confirmedWarning = page.getByRole('dialog', { name: 'Вкладення не потраплять у файл' });
  const downloadPromise = page.waitForEvent('download');
  await confirmedWarning.getByRole('button', { name: 'Завантажити лише нотатку' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('Receipt note.md');
  const path = await download.path();
  expect(path).toBeTruthy();
  expect(await readFile(path!, 'utf8')).toContain('![receipt.png](attachment:');
});

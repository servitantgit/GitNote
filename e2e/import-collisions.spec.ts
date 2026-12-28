import { expect, test } from '@playwright/test';
import { openLocalWorkspace } from './local-workspace';

test('picker import collision asks before writing and keep-both reports the final path', async ({ page }) => {
  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');
  const input = page.getByLabel('Файл для імпорту');
  const file = {
    name: 'звіт.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('перша версія'),
  };
  await input.setInputFiles(file);
  await expect(page.getByTestId('workspace-file-tree')
    .getByRole('button', { name: 'звіт.txt', exact: true })).toBeVisible();

  await input.setInputFiles({ ...file, buffer: Buffer.from('друга версія') });
  const dialog = page.getByRole('dialog', { name: 'Файли вже існують' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Documents/звіт.txt');
  await expect(dialog).toContainText('Нічого ще не записано');
  await dialog.getByRole('button', { name: 'Залишити обидва' }).click();

  await expect(page.getByTestId('workspace-file-tree')
    .getByRole('button', { name: 'звіт (2).txt', exact: true })).toBeVisible();
  await expect(page.locator('.storage-notice')).toContainText(
    'Залишено обидва: Documents/звіт.txt → Documents/звіт (2).txt',
  );
});

test('Markdown picker import replaces an existing note in place', async ({ page }) => {
  await openLocalWorkspace(page);
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Демонстраційна вкладка');
  const input = page.getByLabel('Файл для імпорту');
  await input.setInputFiles({
    name: 'Imported.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# First version'),
  });
  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Imported');
  await expect(page.locator('body')).toContainText('First version');

  await input.setInputFiles({
    name: 'Imported.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Replaced version'),
  });
  const dialog = page.getByRole('dialog', { name: 'Файли вже існують' });
  await expect(dialog).toContainText('на цьому шляху нотатка');
  await dialog.getByRole('button', { name: 'Замінити наявні' }).click();

  await expect(page.getByLabel('Назва нотатки')).toHaveValue('Imported');
  await expect(page.locator('body')).toContainText('Replaced version');
  await expect(page.getByTestId('workspace-file-tree')
    .getByRole('button', { name: 'Imported (2).md', exact: true })).toHaveCount(0);
  await expect(page.locator('.storage-notice')).toContainText(
    'Замінено: Documents/Imported.md',
  );
});

test('invalid UTF-8 Markdown is named and skipped without creating a note', async ({ page }) => {
  await openLocalWorkspace(page);
  await page.getByLabel('Файл для імпорту').setInputFiles({
    name: 'Broken.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from([0xff, 0xfe, 0x41]),
  });
  await expect(page.locator('.storage-notice')).toContainText(
    'Пропущено: Documents/Broken.md — не є коректним UTF-8',
  );
  await expect(page.getByTestId('workspace-file-tree')
    .getByRole('button', { name: 'Broken.md', exact: true })).toHaveCount(0);
});
